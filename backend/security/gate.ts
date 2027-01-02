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
        build?: unknown }>;
}

// Workflows already use a validated immutable override. Enforce the same policy
// before their first hook and before publishing any local tags.
export async function approveWorkflow(stack: string, model: Pick<Model, "services">, ids: ReadonlyMap<string, string>, prior: PostUpdateSnapshot[], manager = security) {
    if (!manager.enabled) {
        return;
    }
    try {
        await manager.authorize([ ...ids ].map(([ service, id ]) => {
            const image = model.services[service]?.image;
            if (typeof image !== "string" || !DIGEST.test(id)) {
                throw new Error("Unresolved workflow image");
            }
            return { stack,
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

export async function protectedCompose(stack: string, compose: ComposeRun, docker: DockerRun,
    services?: string[], prior: PostUpdateSnapshot[] = [], manager: SecurityManager = security, allowMissingPull = false): Promise<ComposeRun> {
    if (!manager.enabled) {
        return compose;
    }
    const model = async (): Promise<Model> => JSON.parse(await compose([ "config", "--format", "json" ], 30_000));
    const initial = await model();
    const names = services ?? Object.keys(initial.services);
    const images = new Map<string, string>();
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
        candidates.push({ stack,
            image,
            id,
            platform: definition.platform,
            previous: old?.oldImageId });
        images.set(service, id);
    }
    await manager.authorize(candidates);
    const pins = Object.fromEntries([ ...images ].map(([ name, image ]) => [ name, { image,
        pull_policy: "never",
        labels: { "io.dockge.security.source": initial.services[name].image ?? initial.name + "-" + name } }]));
    return async (args, timeout, other) => {
        if (args[0] !== "up") {
            return compose(args, timeout, other);
        }
        if (other || args.some(a => a.startsWith("--pull=")) || (args.includes("--pull") && args[args.indexOf("--pull") + 1] !== "never")
            || !isDeepStrictEqual(initial, await model())) {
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
}
