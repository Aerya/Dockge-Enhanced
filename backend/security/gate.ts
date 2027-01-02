import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ComposeRun, DockerRun } from "../service-rollout";
import { UpdateWorkflowDeferredError } from "../update-workflow";
import type { PostUpdateSnapshot } from "../post-update-snapshot";
import { security, type SecurityManager } from "./manager";
import { DIGEST } from "./tools";

interface Model {
    name: string;
    services: Record<string, { image?: unknown;
        pull_policy?: unknown;
        platform?: unknown;
        depends_on?: Record<string, { required?: boolean } | undefined> | string[];
        build?: unknown }>;
}

// Workflows already use a validated immutable override. Enforce the same policy
// before their first hook and before publishing any local tags.
export async function approveWorkflow(stack: string, model: Pick<Model, "services"> & { name?: string }, ids: ReadonlyMap<string, string>, prior: PostUpdateSnapshot[], manager = security) {
    try {
        if (!manager.enabled) {
            return;
        }
        await manager.authorize([ ...ids ].map(([ service, id ]) => {
            const image = model.services[service]?.image;
            if (typeof image !== "string" || !DIGEST.test(id)) {
                throw new Error("Unresolved workflow image");
            }
            return { stack: model.name || stack,
                image,
                id,
                platform: model.services[service]?.platform,
                previous: prior.find(item => item.service === service)?.oldImageId };
        }));
    } catch {
        // No application changes yet. Restore the workflow journal so the
        // administrator can review the reports and retry without recovery.
        const deferred = new UpdateWorkflowDeferredError();
        deferred.message = "Update deferred. Review the image security report in Dockge before retrying.";
        throw deferred;
    }
}

// Only Dockge-generated up arguments are accepted. Targeted calls cannot
// implicitly start dependencies or refer to services skipped by the scan.
function validateUp(args: string[], allowed: Map<string, string>, restricted: boolean) {
    const flags = [ "-d", "--no-deps", "--no-start", "--no-build", "--force-recreate", "--remove-orphans", "--no-recreate" ];
    let named = false;
    for (let i = 1; i < args.length; i++) {
        const arg = args[i];
        if (flags.includes(arg)) {
            continue;
        }
        if (arg === "--pull" && args[i + 1] === "never") {
            i++;
            continue;
        }
        if (arg === "--scale") {
            const scale = /^([^=]+)=\d+$/.exec(args[++i] ?? "");
            if (scale && allowed.has(scale[1])) {
                continue;
            }
        }
        if (arg.startsWith("-") || !allowed.has(arg)) {
            throw new Error("Unreviewed Compose argument or service");
        }
        named = true;
    }
    if (restricted && (!named || !args.includes("--no-deps"))) {
        throw new Error("Targeted updates require explicit services without dependencies");
    }
}

// Docker Compose normalizes implicit service dependencies (including links
// and shared namespaces) in the resolved depends_on graph.
function startServices(model: Model, service: string) {
    const selected = new Set([ service ]);
    for (const name of selected) {
        if (!Object.hasOwn(model.services, name)) {
            throw new Error("Unresolved Compose dependency");
        }
        const deps = model.services[name].depends_on;
        for (const dep of Array.isArray(deps) ? deps : Object.keys(deps ?? {})) {
            if (deps && !Array.isArray(deps) && deps[dep]?.required === false && !Object.hasOwn(model.services, dep)) {
                continue;
            }
            selected.add(dep);
        }
    }
    return [ ...selected ];
}

// A rollback snapshot requires healthy, running replicas. A comparison can
// also use the single image shared by stopped containers of this service.
async function previousImage(compose: ComposeRun, docker: DockerRun, service: string) {
    const ids = (await compose([ "ps", "--all", "-q", service ], 15_000)).trim().split(/\s+/).filter(Boolean);
    if (!ids.length) {
        return;
    }
    if (ids.length > 256 || ids.some(id => !/^[a-f0-9]{12,64}$/.test(id))) {
        throw new Error("Cannot identify existing service");
    }
    const before = (await docker([ "container", "inspect", "--format", "{{.Image}}", ...ids ], 30_000)).trim().split(/\s+/);
    if (before.length !== ids.length || before.some(id => !DIGEST.test(id)) || new Set(before).size !== 1) {
        throw new Error("No unambiguous previous service image");
    }
    return before[0];
}

export type ReviewedCompose = ComposeRun & { reviewed?: ReadonlyMap<string, string> };

export async function protectedCompose(stack: string, compose: ComposeRun, docker: DockerRun,
    services?: string[], prior: PostUpdateSnapshot[] = [], manager: SecurityManager = security, allowMissingPull = false, start?: string): Promise<ReviewedCompose> {
    if (!manager.enabled) {
        return compose;
    }
    const model = async (): Promise<Model> => JSON.parse(await compose([ "config", "--format", "json" ], 30_000));
    const initial = await model();
    const names = start ? startServices(initial, start) : services ?? Object.keys(initial.services);
    const images = new Map<string, string>();
    const reviewed = new Map<string, string>();
    const candidates = [];
    for (const service of names) {
        const image = initial.services[service]?.image ?? (initial.name ? initial.name + "-" + service : undefined);
        if (typeof image !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]*$/.test(image)) {
            throw new Error("Cannot secure unresolved image");
        }
        const definition = initial.services[service];
        const resolve = async () => (await docker([ "image", "inspect", "--format", "{{.Id}}", image ], 30_000)).trim();
        let id: string;
        if (allowMissingPull && definition.pull_policy === "always" && !definition.build) {
            await compose([ "pull", service ], 600_000);
        }
        try {
            id = await resolve();
        } catch {
            if (!allowMissingPull || definition.build || !definition.image || definition.pull_policy === "never") {
                throw new Error("Cannot secure unavailable local image. Build or pull the image explicitly.");
            }
            await compose([ "pull", service ], 600_000);
            id = await resolve();
        }
        const old = prior.find(s => s.service === service);
        if (!DIGEST.test(id) || old && (old.image !== image || old.targetImageId && old.targetImageId !== id)) {
            throw new Error("Image changed before security check");
        }
        candidates.push({ stack: initial.name || stack,
            image,
            id,
            platform: definition.platform,
            previous: old?.oldImageId ?? await previousImage(compose, docker, service) });
        // Already immutable references (including the managed ingress relay)
        // must retain their canonical name for later rollout validation.
        reviewed.set(service, id);
        images.set(service, /@sha256:[a-f0-9]{64}$/.test(image) ? image : id);
    }
    await manager.authorize(candidates);
    const pins = Object.fromEntries([ ...images ].map(([ name, image ]) => [ name, { image,
        pull_policy: "never",
        labels: { "io.dockge.security.source": initial.services[name].image ?? initial.name + "-" + name } }]));
    const run: ReviewedCompose = async (args, timeout, other) => {
        if (args[0] !== "up") {
            return compose(args, timeout, other);
        }
        validateUp(args, images, !!services);
        if (other || start && !isDeepStrictEqual(args, [ "up", "-d", start ]) || !isDeepStrictEqual(initial, await model())) {
            throw new Error("Compose changed during security check");
        }
        const dir = await mkdtemp(join(tmpdir(), "dockge-security-"));
        const file = join(dir, "pin.json");
        try {
            await writeFile(file, JSON.stringify({ services: pins }), { mode: 0o600 });
            const flags = [ ...(args.includes("--no-build") ? [] : [ "--no-build" ]), ...(args.includes("--pull") ? [] : [ "--pull", "never" ]) ];
            return await compose([ "up", ...flags, ...args.slice(1) ], timeout, file);
        } finally {
            await rm(dir, { recursive: true,
                force: true });
        }
    };
    run.reviewed = reviewed;
    return run;
}
