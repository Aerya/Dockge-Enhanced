/** Opt-in, coordinated stack updates. Commands run in service containers, never on the host. */
import { recreateTimeoutMs } from "./recreate-timeout";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ComposeRun, DockerRun } from "./service-rollout";
import { tryReserveApplicationData } from "./application-data-operation";
import { resolveNetworkNamespaceRecreateTargets } from "./compose-network-namespace";

export const UPDATE_WORKFLOW_KEY = "x-dockge-update";
export const WORKFLOW_MANUAL_ONLY = "This stack has an update workflow; use the stack Update button";
type Service = Record<string, unknown>;
export interface WorkflowModel { name: string;
    services: Record<string, Service>;
    [UPDATE_WORKFLOW_KEY]?: unknown }
export interface UpdateHook { service: string;
    command: string[];
    user?: string;
    workingDir?: string;
    timeoutSeconds: number }
export interface UpdateWorkflow {
    automatic: boolean;
    preflight: UpdateHook[];
    services: string[];
    stop: string[];
    before: UpdateHook[];
    readiness: Record<string, UpdateHook>;
    after: UpdateHook[];
    failure: UpdateHook[];
}
function object(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value);
}
function fields(value: Record<string, unknown>, allowed: string[]) {
    if (Object.keys(value).some(key => !allowed.includes(key))) {
        throw new Error("Update workflow: unknown configuration field");
    }
}
function names(value: unknown, allowEmpty = false): string[] {
    if (!Array.isArray(value) || value.length > 8 || (!allowEmpty && !value.length) ||
        value.some(name => typeof name !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name)) || new Set(value).size !== value.length) {
        throw new Error("Update workflow: expected distinct service names (maximum eight)");
    }
    return value as string[];
}
function hook(value: unknown): UpdateHook {
    if (!object(value)) {
        throw new Error("Update workflow: invalid hook");
    }
    fields(value, [ "service", "command", "user", "workingDir", "timeoutSeconds" ]);
    names([ value.service ]);
    if (!Array.isArray(value.command) || !value.command.length || value.command.length > 64 ||
        value.command.some(arg => typeof arg !== "string" || arg.includes("\0") || arg.length > 16_384) || !value.command[0]) {
        throw new Error("Update workflow: command must be an argv array");
    }
    for (const key of [ "user", "workingDir" ]) {
        if (value[key] !== undefined && (typeof value[key] !== "string" || !value[key] || /[\0\r\n]/.test(value[key] as string))) {
            throw new Error("Update workflow: invalid hook user or workingDir");
        }
    }
    const timeoutSeconds = value.timeoutSeconds ?? 60;
    if (!Number.isInteger(timeoutSeconds) || Number(timeoutSeconds) < 1 || Number(timeoutSeconds) > 600) {
        throw new Error("Update workflow: timeoutSeconds must be 1–600");
    }
    return { ...value,
        timeoutSeconds } as unknown as UpdateHook;
}
function hooks(value: unknown): UpdateHook[] {
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value) || value.length > 16) {
        throw new Error("Update workflow: expected at most sixteen hooks per phase");
    }
    return value.map(hook);
}

/** Validate before pulling or touching any service. Absence preserves historical behaviour. */
export function parseUpdateWorkflow(model: WorkflowModel): UpdateWorkflow | null {
    if (!Object.hasOwn(model, UPDATE_WORKFLOW_KEY)) {
        return null;
    }
    const value = model[UPDATE_WORKFLOW_KEY];
    if (!object(value) || value.version !== 1 || !object(model.services)) {
        throw new Error("Update workflow: expected version 1 and a resolved Compose model");
    }
    fields(value, [ "version", "automatic", "preflight", "services", "stop", "before", "readiness", "after", "failure" ]);
    if (value.automatic !== undefined && typeof value.automatic !== "boolean") {
        throw new Error("Update workflow: automatic must be a boolean");
    }
    const services = names(value.services);
    const stop = names(value.stop ?? [], true);
    if (stop.some(service => !services.includes(service))) {
        throw new Error("Update workflow: stopped services must belong to the update group");
    }
    if (!object(value.readiness) || Object.keys(value.readiness).length !== services.length ||
        services.some(service => !Object.hasOwn(value.readiness as object, service))) {
        throw new Error("Update workflow: every updated service needs a readiness command");
    }
    const readiness = Object.fromEntries(Object.entries(value.readiness).map(([ service, command ]) => {
        const parsed = hook(command);
        if (parsed.service !== service) {
            throw new Error("Update workflow: readiness must execute in its own service");
        }
        return [ service, parsed ];
    }));
    const workflow = { automatic: value.automatic === true,
        preflight: hooks(value.preflight),
        services,
        stop,
        readiness,
        before: hooks(value.before),
        after: hooks(value.after),
        failure: hooks(value.failure) };
    const referenced = new Set([ ...services, ...workflow.preflight.map(h => h.service), ...workflow.before.map(h => h.service), ...workflow.after.map(h => h.service), ...workflow.failure.map(h => h.service) ]);
    for (const name of referenced) {
        const service = model.services[name];
        const deploy = service?.deploy as { replicas?: unknown } | undefined;
        if (!service || typeof service.image !== "string" || service.build || Number(service.scale ?? deploy?.replicas ?? 1) !== 1 ||
            /(?:^|\/)dockge(?:-enhanced)?(?:-updater)?(?=[:@]|$)/i.test(service.image)) {
            throw new Error("Update workflow: referenced services must be single-replica image services, excluding Dockge");
        }
    }
    const namespaceTargets = resolveNetworkNamespaceRecreateTargets(model, services);
    if (namespaceTargets.some(service => !services.includes(service))) {
        throw new Error("Update workflow: include all namespace dependants in the update group");
    }
    return workflow;
}

export function assertNoUpdateWorkflow(model: object): void {
    if (Object.hasOwn(model, UPDATE_WORKFLOW_KEY)) {
        throw new Error(WORKFLOW_MANUAL_ONLY);
    }
}

export function workflowJournalPath(dataDir: string, directory: string): string {
    const key = createHash("sha256").update(path.resolve(directory)).digest("hex");
    return path.join(dataDir, "update-workflows", key + ".json");
}

interface Container { Id: string;
    Image: string;
    State: { Running: boolean;
        Paused?: boolean;
        Health?: { Status: string } };
    Config: { Labels: Record<string, string> } }
export class UpdateWorkflowDeferredError extends Error {
    constructor() {
        super("Update workflow deferred before application changes; retry when the external operation finishes");
    }
}

interface WorkflowOptions {
    compose: ComposeRun;
    docker: DockerRun;
    model: WorkflowModel;
    workflow: UpdateWorkflow;
    journal: string;
    /** Only these services may pull new images; other workflow services retain their running image IDs. */
    pullServices?: readonly string[];
    /** Approved immutable manifest references for automatic pulls, keyed by service. */
    pullImages?: ReadonlyMap<string, string>;
    beforePull?: () => Promise<void>;
    validate?: () => Promise<void>;
    beforePublish?: (operation: string) => Promise<void>;
    onPulled?: (images: ReadonlyMap<string, string>) => Promise<void>;
    progress?: (phase: string) => Promise<void>;
}

/** Docker's containerd store can identify an index and its platform image differently. */
async function indexContainsTarget(docker: DockerRun, indexId: string, targetId: string): Promise<boolean> {
    try {
        const index = JSON.parse(await docker([ "image", "inspect", "--format", "{{json .}}", indexId ], 15_000));
        if (index.Id !== indexId || index.Descriptor?.digest !== indexId ||
            ![ "application/vnd.oci.image.index.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json" ].includes(index.Descriptor?.mediaType)) {
            return false;
        }
        const target = JSON.parse(await docker([ "image", "inspect", "--format", "{{json .}}", targetId ], 15_000));
        const platform = [ target.Os, target.Architecture, ...(target.Variant ? [ target.Variant ] : []) ];
        if (target.Id !== targetId || platform.some(part => typeof part !== "string" || !/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(part))) {
            return false;
        }
        // Ask the daemon for this exact index's local platform image, never a
        // mutable tag or a registry lookup. Unsupported daemons fail closed.
        const resolved = (await docker([ "image", "inspect", "--platform", platform.join("/"), "--format", "{{.Id}}", indexId ], 15_000)).trim();
        return resolved === targetId;
    } catch {
        return false;
    }
}

/** Caller owns the stack mutation lock and Docker image-update reservation throughout. */
export async function runUpdateWorkflow(options: WorkflowOptions): Promise<void> {
    const admission = tryReserveApplicationData("update");
    if (!admission) {
        throw new UpdateWorkflowDeferredError();
    }
    try {
        await executeUpdateWorkflow(options);
    } finally {
        admission.release();
    }
}

async function executeUpdateWorkflow(options: WorkflowOptions): Promise<void> {
    const { compose, docker, model, workflow, journal } = options;
    if (typeof model.name !== "string" || !/^[a-z0-9][a-z0-9_-]*$/.test(model.name)) {
        throw new Error("Update workflow: invalid Compose project");
    }
    let previousJournal: string | undefined;
    try {
        previousJournal = await readFile(journal, "utf8");
        const previous = JSON.parse(previousJournal);
        if (previous.state !== "completed") {
            throw new Error("Previous update workflow failed or was interrupted; inspect the journal and recover the application before removing that journal to retry");
        }
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw error;
        }
    }
    const operation = randomUUID();
    const overridePath = journal + ".override.json";
    let phase = "prepare";
    const persist = async (state: "running" | "completed" | "failed") => {
        await mkdir(path.dirname(journal), { recursive: true,
            mode: 0o700 });
        const temporary = journal + ".tmp";
        await writeFile(temporary, JSON.stringify({ version: 1,
            operation,
            project: model.name,
            phase,
            state,
            updatedAt: new Date().toISOString() }), { mode: 0o600 });
        await rename(temporary, journal);
    };
    const step = async (name: string) => {
        phase = name;
        await persist("running");
        await options.progress?.(name);
    };
    const container = async (service: string): Promise<Container> => {
        const ids = (await compose([ "ps", "--all", "-q", service ], 15_000)).trim().split(/\s+/).filter(Boolean);
        if (ids.length !== 1 || !/^[a-f0-9]{12,64}$/.test(ids[0])) {
            throw new Error("Update workflow: expected exactly one service container");
        }
        const rows = JSON.parse(await docker([ "inspect", ids[0] ], 15_000)) as Container[];
        const row = rows[0];
        if (rows.length !== 1 || typeof row?.Id !== "string" || !/^[a-f0-9]{64}$/.test(row.Id) || !row.Id.startsWith(ids[0]) || !row.State?.Running || row.State.Paused ||
            row.Config?.Labels?.["com.docker.compose.project"] !== model.name || row.Config.Labels["com.docker.compose.service"] !== service) {
            throw new Error("Update workflow: expected a running container owned by this project and service");
        }
        return row;
    };
    const execute = async (h: UpdateHook, seconds = h.timeoutSeconds) => {
        const current = await container(h.service);
        // Killing only `docker exec` leaves its server-side command running. Enforce
        // the deadline IN the container, with a slightly longer client deadline.
        await docker([ "exec", "--env", "DOCKGE_UPDATE_ID=" + operation,
            ...(h.user ? [ "--user", h.user ] : []), ...(h.workingDir ? [ "--workdir", h.workingDir ] : []),
            current.Id, "timeout", "-s", "KILL", String(seconds), ...h.command ], (seconds + 5) * 1000);
    };
    const preflight = async () => {
        for (const h of workflow.preflight) {
            try {
                await execute(h);
            } catch (error) {
                const result = error as { code?: unknown;
                    exitCode?: unknown };
                const code = result?.code ?? result?.exitCode;
                if (code === 75) {
                    throw new UpdateWorkflowDeferredError();
                }
                // eslint-disable-next-line preserve-caught-error -- Transport errors can contain secrets; do not attach a cause.
                throw new Error("Update workflow preflight failed (hook output hidden)");
            }
        }
    };
    // Preflight checks are read-only. Run before worker checks: a backup may have stopped a worker.
    await preflight();
    const selected = options.pullServices ?? workflow.services;
    if (!selected.length || new Set(selected).size !== selected.length || selected.some(service => !workflow.services.includes(service))) {
        throw new Error("Update workflow: invalid image update selection");
    }
    const imageKey = (service: string) => {
        const ref = String(model.services[service].image);
        if (!options.pullImages || ref.includes("@") || ref.startsWith("sha256:")) {
            return ref;
        }
        const tagged = /:[^/:]+$/.test(ref) ? ref : ref + ":latest";
        const short = tagged.replace(/^(?:index\.)?docker\.io\//, "");
        return short.includes("/") ? short : "library/" + short;
    };
    const selectedImages = new Set(selected.map(imageKey));
    if (workflow.services.some(service => selectedImages.has(imageKey(service)) && !selected.includes(service))) {
        throw new Error("Update workflow: services sharing an image must be selected together");
    }
    if (options.pullImages && (options.pullImages.size !== selected.length || selected.some(service =>
        !/^[^\s]+@sha256:[a-f0-9]{64}$/.test(options.pullImages!.get(service) ?? "")) ||
        selected.some(service => selected.some(other => imageKey(service) === imageKey(other) &&
            options.pullImages!.get(service) !== options.pullImages!.get(other))))) {
        throw new Error("Update workflow: invalid immutable pull selection");
    }
    const runningImages = new Map<string, string>();
    const allHooks = [ ...workflow.before, ...Object.values(workflow.readiness), ...workflow.after, ...workflow.failure ];
    // Never wake stopped workers, and require container-side timeout before any hook.
    for (const service of new Set([ ...workflow.services, ...allHooks.map(h => h.service) ])) {
        const current = await container(service);
        if (!/^sha256:[a-f0-9]{64}$/.test(current.Image)) {
            throw new Error("Update workflow: cannot identify the running image");
        }
        runningImages.set(service, current.Image);
        await docker([ "exec", current.Id, "timeout", "-s", "KILL", "5", "true" ], 10_000);
    }
    let beforeStarted = false;
    await options.validate?.();
    await options.beforePull?.();
    await options.validate?.();
    await step("pull");
    try {
        if (options.pullImages) {
            await writeFile(overridePath, JSON.stringify({ services: Object.fromEntries(selected.map(service =>
                [ service, { image: options.pullImages!.get(service),
                    pull_policy: "always" }])) }), { mode: 0o600 });
        }
        await compose([ "pull", ...selected ], 15 * 60_000, options.pullImages ? overridePath : undefined);
        const expected = new Map<string, string>();
        const byImage = new Map<string, string>();
        for (const service of workflow.services) {
            const image = String(model.services[service].image);
            if (!selected.includes(service)) {
                expected.set(service, runningImages.get(service)!);
                continue;
            }
            if (!byImage.has(image)) {
                const id = (await docker([ "image", "inspect", "--format", "{{.Id}}", options.pullImages?.get(service) ?? image ], 15_000)).trim();
                if (!/^sha256:[a-f0-9]{64}$/.test(id)) {
                    throw new Error("Update workflow: cannot resolve target image");
                }
                byImage.set(image, id);
            }
            expected.set(service, byImage.get(image)!);
        }
        const assertUnchanged = async () => {
            if (JSON.stringify(JSON.parse(await compose([ "config", "--format", "json" ], 30_000))) !== JSON.stringify(model)) {
                throw new Error("Compose changed during update");
            }
        };
        await assertUnchanged();
        const override = JSON.stringify({ services: Object.fromEntries([ ...expected ].map(([ service, image ]) => [ service, { image,
            pull_policy: "never" }])) });
        await writeFile(overridePath, override, { mode: 0o600 });
        await options.onPulled?.(expected);
        await options.validate?.();
        const pending = new Map<string, string>();
        if (options.pullImages) {
            // Tags are daemon-wide. Never replace a third image selected by another
            // stack. Check the whole group before changing any local references.
            for (const [ reference, id ] of byImage) {
                if (reference.includes("@") || reference.startsWith("sha256:")) {
                    continue;
                }
                const tag = /:[^/:]+$/.test(reference) ? reference : reference + ":latest";
                const current = (await docker([ "image", "ls", "--no-trunc", "--quiet", tag ], 15_000)).trim();
                if (current === id) {
                    continue;
                }
                if (current && !selected.some(service => model.services[service].image === reference && runningImages.get(service) === current)) {
                    // Compose pins the approved ID. Keep the index for other platforms.
                    if (await indexContainsTarget(docker, current, id)) {
                        continue;
                    }
                    throw new UpdateWorkflowDeferredError();
                }
                pending.set(tag, id);
            }
        }
        const checkAdmission = async () => {
            await preflight();
            await options.validate?.();
            await assertUnchanged();
            try {
                for (const service of workflow.services) {
                    await container(service);
                }
            } catch {
                throw new UpdateWorkflowDeferredError();
            }
        };
        await checkAdmission();
        if (options.beforePublish) {
            await options.beforePublish(operation);
            // Retention can wait on Docker. Do not rely on stale policy or worker state.
            await checkAdmission();
        }
        // No deferral checks may follow publication. Keep the old tags intact
        // when preflight, policy or worker checks defer this attempt.
        for (const [ tag, id ] of pending) {
            await docker([ "image", "tag", id, tag ], 15_000);
        }
        await step("before");
        beforeStarted = true;
        for (const h of workflow.before) {
            await execute(h);
        }
        if (workflow.stop.length) {
            await step("stop-workers");
            await compose([ "stop", "--timeout", "60", ...workflow.stop ], 120_000);
        }
        for (const service of workflow.services) {
            await assertUnchanged();
            await step("recreate:" + service);
            await compose([ "up", "-d", "--no-deps", "--force-recreate", "--pull", "never", service ], recreateTimeoutMs(), overridePath);
            await step("readiness:" + service);
            const h = workflow.readiness[service];
            const deadline = Date.now() + h.timeoutSeconds * 1000;
            for (;;) {
                try {
                    await execute(h, Math.max(1, Math.min(10, Math.ceil((deadline - Date.now()) / 1000))));
                    const current = await container(service);
                    if (current.Image !== expected.get(service) || (current.State.Health && current.State.Health.Status !== "healthy")) {
                        throw new Error("Wrong image or unhealthy service");
                    }
                    break;
                } catch {
                    if (Date.now() >= deadline) {
                        throw new Error("Readiness deadline exceeded");
                    }
                    await new Promise(resolve => setTimeout(resolve, 1000));
                }
            }
        }
        const verifyTargets = async () => {
            for (const [ service, image ] of expected) {
                const current = await container(service);
                if (current.Image !== image || (current.State.Health && current.State.Health.Status !== "healthy")) {
                    throw new Error("Updated service is not running the expected image");
                }
            }
        };
        await verifyTargets();
        await step("after");
        for (const h of workflow.after) {
            await execute(h);
        }
        await verifyTargets();
        await step("verified");
        await persist("completed");
    } catch (error) {
        if (!beforeStarted && error instanceof UpdateWorkflowDeferredError) {
            if (previousJournal === undefined) {
                await unlink(journal);
            } else {
                await writeFile(journal + ".tmp", previousJournal, { mode: 0o600 });
                await rename(journal + ".tmp", journal);
            }
            throw error;
        }
        const failedPhase = phase;
        // Success hooks never run as a finally handler. Failure hooks are explicit
        // admin policy and may report/recover, but do not make the update successful.
        if (beforeStarted) {
            for (const h of workflow.failure) {
                try {
                    await execute(h);
                } catch { /* Preserve the primary failure and attempt remaining hooks. */ }
            }
        }
        phase = failedPhase;
        await persist("failed");
        // Transport errors may contain argv, environment or hook output: do not relay them.
        // eslint-disable-next-line preserve-caught-error -- Transport errors can contain secrets; do not attach a cause.
        throw new Error("Update workflow failed during " + failedPhase + "; inspect application state before retrying (hook output hidden)");
    } finally {
        // Fixed per-stack filename also bounds leftovers after a backend crash.
        await unlink(overridePath).catch(() => undefined);
    }
}
