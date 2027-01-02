import { composePrefixWithOverride } from "./compose-invocation";
import { runCanary } from "./rollout-canary";
/**
 * Conservative rolling replacement inspired by Wowu/docker-rollout (MIT):
 * https://github.com/Wowu/docker-rollout
 * No shell hooks or downloaded executable; the existing Docker transport is reused.
 */
import { execFile } from "./buffered-process";
import { promisify } from "node:util";
import { rolloutEnabled, rolloutProblems, ROLLOUT_DRAIN_FILE, ROLLOUT_HEALTH_PREFIX } from "../common/service-rollout";
import { RolloutRelay, RelayDrainPending } from "./rollout-relay";
import { getRolloutRecovery, type RolloutRecord } from "./rollout-recovery";
import { markRolloutDraining } from "./stack-mutation";
import { LABEL_RELAY, LABEL_RELAY_OWNER, LABEL_RELAY_PORT, RELAY_IMAGE, relayConfig } from "../common/rollout-relay";

export type DockerRun = (args: string[], timeout: number) => Promise<string>;
export type ComposeRun = (args: string[], timeout: number, override?: string) => Promise<string>;
interface Container {
    Id: string;
    Name?: string;
    Image: string;
    State: { Running: boolean;
        Paused?: boolean;
        Health?: { Status: string } };
    Config: { Image: string;
        Labels: Record<string, string>;
        Env?: string[];
        Healthcheck?: { Test?: string[] } };
    Mounts?: { RW: boolean }[];
    HostConfig?: { PortBindings?: Record<string, unknown>;
        NetworkMode?: string };
    NetworkSettings?: { Networks: Record<string, unknown> };
}
interface Model { name: string;
    services: Record<string, Record<string, unknown>> }
interface Target { name: string;
    old: Container[];
    image: string;
    relay?: RolloutRelay;
    relayService?: string;
    relayOrigin?: string }
const MARKER = "dockge.rollout.operation";
const ids = (output: string) => output.trim().split(/\s+/).filter(Boolean);
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const exec = promisify(execFile);

export function rolloutTransport(prefix: string[], cwd: string): { compose: ComposeRun;
    docker: DockerRun } {
    const docker: DockerRun = async (args, timeout) => {
        const { stdout } = await exec("docker", args, { cwd,
            timeout,
            encoding: "utf8",
            maxBuffer: 20 * 1024 * 1024 });
        return stdout;
    };
    return { docker,
        compose: async (args, timeout, override) => {
            const base = override ? await composePrefixWithOverride(prefix, cwd, override, docker) : prefix;
            return docker([ ...base, ...args ], timeout);
        } };
}

export interface RolloutPlan {
    services: string[];
    managedServices: string[];
    execute(allowed?: () => boolean | Promise<boolean>, reviewed?: ReadonlyMap<string, string>): Promise<{ pending: string[] }>;
}

/**
 * Caller must own the shared image-update reservation throughout preparation,
 * pull and execution. Recovery finishes only the already authorised transaction.
 */
export async function prepareRollout(
    compose: ComposeRun,
    docker: DockerRun,
    targets: string[],
    options: { wait?: (ms: number) => Promise<void>;
        attempts?: number;
        stateDir?: string;
        projectPath?: string } = {},
): Promise<RolloutPlan | null> {
    const model = JSON.parse(await compose([ "config", "--format", "json" ], 30_000)) as Model;
    if (!model.services || typeof model.services !== "object") {
        throw new Error("Rollout: invalid resolved Compose");
    }
    const selected = targets.filter(name => model.services[name] && rolloutEnabled(model.services[name]));
    if (!selected.length) {
        return null;
    }
    if (typeof model.name !== "string" || !/^[a-z0-9][a-z0-9_-]*$/.test(model.name)) {
        throw new Error("Rollout: invalid Compose project name");
    }
    const canonical = (value: Model) => {
        const copy = structuredClone(value);
        for (const service of Object.values(copy.services)) {
            const labels = service.labels as Record<string, unknown> | undefined;
            if (labels) {
                delete labels[MARKER];
            }
        }
        return JSON.stringify(copy);
    };
    const inspect = async (list: string[]): Promise<Container[]> => list.length
        ? JSON.parse(await docker([ "inspect", ...list ], 15_000)) as Container[] : [];
    const plans: Target[] = [];
    for (const name of selected) {
        const service = model.services[name];
        const relayService = (service.labels as Record<string, string> | undefined)?.[LABEL_RELAY];
        const errors = rolloutProblems(service);
        // Namespace consumers must not remain attached to the replaced container.
        if (Object.values(model.services).some(other =>
            [ other.network_mode, other.pid, other.ipc ].includes("service:" + name))) {
            errors.push("namespace-dependants");
        }
        const deploy = service.deploy as { replicas?: number } | undefined;
        const count = Number(service.scale ?? deploy?.replicas ?? 1);
        const canary = (service.labels as Record<string, string> | undefined)?.["dockge.rollout.canary"];
        if (canary && (count > 8 || !options.stateDir || !options.projectPath)) {
            errors.push("canary-requires-recovery-and-at-most-eight-replicas");
        }
        if (!Number.isInteger(count) || count < 1 || count > 16) {
            errors.push("replicas");
        }
        if (errors.length) {
            throw new Error("Rollout " + name + ": unmet prerequisites: " + errors.join(", "));
        }
        const old = await inspect(ids(await compose([ "ps", "-aq", name ], 15_000)));
        if (old.length !== count || old.some(container => !container.State.Running || container.State.Paused ||
            container.State.Health?.Status !== "healthy" || container.Config.Labels["com.docker.compose.service"] !== name ||
            (!relayService && !container.Config.Healthcheck?.Test?.[1]?.startsWith(ROLLOUT_HEALTH_PREFIX)) ||
            container.Mounts?.some(mount => mount.RW) || Object.keys(container.HostConfig?.PortBindings ?? {}).length)) {
            throw new Error("Rollout " + name + ": expected healthy replicas without writable mounts or published ports; resolve leftover/stopped containers first");
        }
        if (new Set(old.map(container => container.Image)).size !== 1) {
            throw new Error("Rollout: mixed image versions; reconcile the previous operation first");
        }
        if (relayService) {
            if (old.some(container => Object.keys(container.Config.Labels).some(key => key.startsWith("plugNPiN.") || /^caddy(?:[._]|$)/.test(key)) ||
                container.Config.Labels["traefik.enable"] === "true" || container.Config.Env?.some(value => /^VIRTUAL_HOST=.+/.test(value)))) {
                throw new Error("Rollout: deploy publication-label changes first; old replicas must not own proxy/DNS entries");
            }
            const relayDefinition = model.services[relayService];
            const relayLabels = relayDefinition?.labels as Record<string, string> | undefined;
            const port = Number(relayLabels?.[LABEL_RELAY_PORT]);
            const origin = model.name + "-" + name + "-rollout-origin";
            const networks = service.networks as Record<string, { aliases?: string[] }> | undefined;
            if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(relayService) ||
                relayDefinition?.image !== RELAY_IMAGE || relayLabels?.[LABEL_RELAY_OWNER] !== name ||
                !Number.isInteger(port) || port < 1 || port > 65535 || rolloutEnabled(relayDefinition) ||
                !Object.values(networks ?? {}).some(network => network?.aliases?.includes(origin))) {
                throw new Error("Rollout: invalid managed relay definition");
            }
            relayConfig([ origin ], port);
            const relays = await inspect(ids(await compose([ "ps", "-aq", relayService ], 15_000)));
            if (relays.length !== 1 || !relays[0].State.Running || relays[0].State.Paused ||
                relays[0].Config.Image !== RELAY_IMAGE ||
                relays[0].Config.Labels[LABEL_RELAY_OWNER] !== name ||
                relays[0].Config.Labels[LABEL_RELAY_PORT] !== String(port) ||
                relays[0].Config.Labels["com.docker.compose.project"] !== model.name ||
                relays[0].Config.Labels["com.docker.compose.service"] !== relayService ||
                !old.every(previous => Object.keys(previous.NetworkSettings?.Networks ?? {}).some(network => network in (relays[0].NetworkSettings?.Networks ?? {})))) {
                throw new Error("Rollout: deploy the managed relay first on a shared network");
            }
            const relay = new RolloutRelay(docker, relays[0].Id, port);
            await relay.assertReady();
            plans.push({ name,
                old,
                image: String(service.image),
                relay,
                relayService,
                relayOrigin: origin });
            continue;
        }
        for (const container of old) {
            await docker([ "exec", container.Id, "sh", "-c", "command -v touch >/dev/null && command -v rm >/dev/null && test -w /tmp" ], 15_000);
        }
        const routing = Object.entries(service.labels as Record<string, string>).filter(([ key ]) => key.startsWith("traefik."));
        if (old.some(container => routing.some(([ key, value ]) => container.Config.Labels[key] !== value))) {
            throw new Error("Rollout: deploy routing label changes separately before enabling rolling updates");
        }
        const running = await inspect(ids(await docker([ "ps", "-q" ], 15_000)));
        const traefik = /(^|\/)traefik(:|@|$)/;
        let proxy = false;
        for (const container of running) {
            if (!container.State.Running || !old.every(previous => Object.keys(previous.NetworkSettings?.Networks ?? {})
                .some(network => network in (container.NetworkSettings?.Networks ?? {})))) {
                continue;
            }
            if (traefik.test(container.Config.Image)) {
                proxy = true;
                break;
            }
            // Never rely on a user-controlled source label alone. Verify the
            // immutable running ID against the daemon's own repository records.
            if (container.Config.Image === container.Image && /^sha256:[a-f0-9]{64}$/.test(container.Image)
                && traefik.test(container.Config.Labels["io.dockge.security.source"] ?? "")) {
                const info = JSON.parse(await docker([ "image", "inspect", "--format", "{{json .}}", container.Image ], 15_000));
                if (info.Id === container.Image && [ ...info.RepoDigests ?? [], ...info.RepoTags ?? [] ].some(ref => traefik.test(ref))) {
                    proxy = true;
                    break;
                }
            }
        }
        if (!proxy) {
            throw new Error("Rollout: no running Traefik on a shared network");
        }
        plans.push({ name,
            old,
            image: String(service.image) });
    }
    return {
        services: selected,
        managedServices: plans.flatMap(plan => plan.relayService ? [ plan.relayService ] : []),
        async execute(allowed = () => true, reviewed) {
            const pending: string[] = [];
            for (const plan of plans) {
                if (!await allowed()) {
                    throw new Error("Rollout cancelled before replacement");
                }
                const fresh = JSON.parse(await compose([ "config", "--format", "json" ], 30_000)) as Model;
                if (canonical(fresh) !== canonical(model)) {
                    throw new Error("Rollout: Compose changed; retry after reviewing it");
                }
                const current = await inspect(ids(await compose([ "ps", "-aq", plan.name ], 15_000)));
                if (current.length !== plan.old.length || current.some(item => !plan.old.some(old => old.Id === item.Id) || item.State.Health?.Status !== "healthy")) {
                    throw new Error("Rollout: container state changed during pull");
                }
                const imageId = reviewed ? reviewed.get(plan.name) ?? "" : (await docker([ "image", "inspect", "--format", "{{.Id}}", plan.image ], 15_000)).trim();
                if (!/^sha256:[a-f0-9]{64}$/.test(imageId)) {
                    throw new Error("Rollout: invalid target image ID");
                }
                let retiring = false;
                let relayChanged = false;
                let releaseDrain = () => {};
                const recovery = options.stateDir && options.projectPath ? getRolloutRecovery(options.stateDir, docker) : undefined;
                let journal: RolloutRecord | undefined;
                const wait = options.wait ?? sleep;
                const hostnames = (containers: Container[]) => containers.map(item => {
                    const hostname = item.Name?.replace(/^\//, "");
                    if (!hostname || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(hostname)) {
                        throw new Error("Rollout: invalid container DNS identity");
                    }
                    return hostname;
                });
                // Keep Compose's config hash unchanged: operation labels would
                // force an unrelated later Deploy to recreate the service.
                const owned = async () => {
                    const replicas = await inspect(ids(await compose([ "ps", "-aq", plan.name ], 15_000)));
                    const replacements = replicas.filter(item => !plan.old.some(old => old.Id === item.Id));
                    if (replacements.length > plan.old.length || replacements.some(item =>
                        item.Config.Labels["com.docker.compose.project"] !== model.name ||
                        item.Config.Labels["com.docker.compose.service"] !== plan.name || item.Image !== imageId)) {
                        throw new Error("Rollout: unexpected concurrent replicas; refusing automatic removal");
                    }
                    return replacements;
                };
                try {
                    if (recovery) {
                        journal = await recovery.begin({ directory: options.projectPath!,
                            project: model.name,
                            service: plan.name,
                            targetImage: imageId,
                            old: plan.old.map(item => ({ id: item.Id,
                                image: item.Image })),
                            ...(plan.relay ? { relay: { id: plan.relay.id,
                                service: plan.relayService!,
                                port: plan.relay.port,
                                origin: plan.relayOrigin! } } : {}) });
                    }
                    if (plan.relay) {
                        // Freeze discovery before scaling: a service DNS alias would
                        // otherwise expose starting/unhealthy replacement replicas.
                        relayChanged = true;
                        await plan.relay.route(hostnames(plan.old), wait);
                    }
                    await compose([ "up", "-d", "--no-deps", "--no-recreate", "--no-build", "--pull", "never", "--scale", plan.name + "=" + plan.old.length * 2, plan.name ], 120_000);
                    let replacements: Container[] = [];
                    let healthy = false;
                    for (let attempt = 0; attempt < (options.attempts ?? 60); attempt++) {
                        if (!await allowed()) {
                            throw new Error("Rollout cancelled; old replicas preserved");
                        }
                        replacements = await owned();
                        if (replacements.length === plan.old.length && replacements.every(container =>
                            container.Image === imageId && container.State.Running && !container.State.Paused &&
                            !container.Mounts?.some(mount => mount.RW) && container.State.Health?.Status === "healthy")) {
                            healthy = true;
                            break;
                        }
                        if (replacements.some(container => container.Image !== imageId || !container.State.Running || container.State.Health?.Status === "unhealthy")) {
                            throw new Error("Rollout: replacement failed its health/image check");
                        }
                        await (options.wait ?? sleep)(2_000);
                    }
                    if (!healthy) {
                        throw new Error("Rollout: healthcheck timeout; old replicas preserved");
                    }
                    const canaryMode = (model.services[plan.name].labels as Record<string, string> | undefined)?.["dockge.rollout.canary"];
                    if (canaryMode && plan.relay) {
                        await runCanary(options.projectPath!, plan.name, canaryMode,
                            percent => plan.relay!.route([ ...hostnames(plan.old), ...hostnames(replacements) ], wait,
                                [ ...plan.old.map(() => 100 - percent), ...replacements.map(() => percent) ]),
                            async () => {
                                const next = await owned();
                                const old = await inspect(plan.old.map(item => item.Id));
                                return await allowed() && next.length === plan.old.length && old.length === plan.old.length &&
                                    [ ...next, ...old ].every(item => item.State.Running && !item.State.Paused && item.State.Health?.Status === "healthy");
                            }, wait);
                    }
                    // Allow proxy discovery and detect unstable health before retiring anything.
                    await (options.wait ?? sleep)(10_000);
                    const final = await owned();
                    const previous = await inspect(plan.old.map(item => item.Id));
                    if (!await allowed() || final.length !== plan.old.length ||
                        final.some(item => item.Image !== imageId || item.State.Health?.Status !== "healthy" || !item.State.Running || item.State.Paused) ||
                        previous.some(item => !item.State.Running || item.State.Paused || item.State.Health?.Status !== "healthy")) {
                        throw new Error("Rollout: state changed before retirement; old replicas preserved");
                    }
                    // Never remove replacements after retirement starts: a partial stop
                    // must leave the new healthy service available for manual recovery.
                    retiring = true;
                    if (journal && recovery) {
                        journal.next = final.map(item => ({ id: item.Id,
                            image: item.Image }));
                        journal.phase = "draining";
                        await recovery.save(journal);
                    }
                    if (plan.relay) {
                        const previousWorkers = await plan.relay.workers();
                        await plan.relay.route(hostnames(final), wait);
                        try {
                            await plan.relay.drain(previousWorkers, wait, options.attempts ?? 60);
                        } catch (error) {
                            if (!(error instanceof RelayDrainPending) || !journal || !recovery) {
                                throw error;
                            }
                            // Commit has succeeded. Keep new traffic on the new
                            // replicas and let the durable worker finish later.
                            pending.push(plan.name);
                            continue;
                        }
                    } else {
                        releaseDrain = markRolloutDraining(plan.old.map(previous => previous.Id));
                        for (const previous of plan.old) {
                            await docker([ "exec", previous.Id, "sh", "-c", "touch " + ROLLOUT_DRAIN_FILE ], 15_000);
                        }
                        let drained = false;
                        for (let attempt = 0; attempt < (options.attempts ?? 60); attempt++) {
                            const draining = await inspect(plan.old.map(item => item.Id));
                            if (draining.every(item => item.State.Running && item.State.Health?.Status === "unhealthy")) {
                                drained = true;
                                break;
                            }
                            await (options.wait ?? sleep)(2_000);
                        }
                        if (!drained) {
                            throw new Error("Rollout: old replicas did not leave the proxy health pool");
                        }
                        await (options.wait ?? sleep)(10_000);
                    }
                    const ready = await owned();
                    if (!await allowed() || ready.length !== plan.old.length || ready.some(item => item.Image !== imageId || !item.State.Running || item.State.Paused || item.State.Health?.Status !== "healthy")) {
                        throw new Error("Rollout: replacements lost readiness while draining");
                    }
                    if (journal && recovery) {
                        journal.phase = "retiring";
                        await recovery.save(journal);
                    }
                    await docker([ "stop", "--time", "30", ...plan.old.map(item => item.Id) ], 90_000);
                    await docker([ "rm", ...plan.old.map(item => item.Id) ], 30_000);
                    if (plan.relay) {
                        // Normal Compose recreations can change container names.
                        // Once old replicas are gone, service discovery is safe again.
                        await plan.relay.route([ plan.relayOrigin! ], wait);
                    }
                    if (journal && recovery) {
                        journal.phase = "completed";
                        await recovery.save(journal);
                    }
                } catch (error) {
                    if (retiring && plan.relay) {
                        // A failed switch/readiness check must not leave traffic on
                        // broken replacements. Restore only if all old replicas live.
                        try {
                            const survivors = await inspect(plan.old.map(item => item.Id));
                            if (survivors.length === plan.old.length && survivors.every(item => item.State.Running && item.State.Health?.Status === "healthy")) {
                                await plan.relay.route(hostnames(plan.old), wait);
                            }
                        } catch { /* keep both generations for explicit recovery */ }
                    }
                    if (retiring && !plan.relay) {
                        // Best effort: restore still-running old replicas to the
                        // proxy pool. Never delete the healthy replacements here.
                        for (const previous of plan.old) {
                            try {
                                await docker([ "exec", previous.Id, "sh", "-c", "rm -f " + ROLLOUT_DRAIN_FILE ], 15_000);
                            } catch { /* stopped containers need operator reconciliation */ }
                        }
                    }
                    if (!retiring) {
                        try {
                            if (plan.relay && relayChanged) {
                                const survivors = await inspect(plan.old.map(item => item.Id));
                                if (survivors.length !== plan.old.length || survivors.some(item => !item.State.Running || item.State.Paused || item.State.Health?.Status !== "healthy")) {
                                    throw new Error("Rollout: old replicas lost health; retain both generations for recovery", { cause: error });
                                }
                                const workers = await plan.relay.workers();
                                await plan.relay.route(hostnames(plan.old), wait);
                                await plan.relay.drain(workers, wait, options.attempts ?? 60);
                            }
                            const created = await owned();
                            if (created.length) {
                                await docker([ "rm", "-f", ...created.map(item => item.Id) ], 30_000);
                            }
                            if (plan.relay && relayChanged) {
                                await plan.relay.route([ plan.relayOrigin! ], wait);
                            }
                            if (journal && recovery) {
                                journal.phase = "cancelled";
                                await recovery.save(journal);
                            }
                        } catch {
                            throw new Error("Rollout failed; cleanup incomplete. Old replicas preserved; inspect the replacement containers.", { cause: error });
                        }
                    }
                    const detail = error instanceof Error && error.message.startsWith("Rollout relay:") ? " " + error.message : "";
                    throw new Error((retiring ? "Rollout retirement incomplete; replacement containers retained. Inspect the old containers before retrying." : "Rollout failed; old replicas preserved.") + detail, { cause: error });
                } finally {
                    releaseDrain();
                    if (journal && recovery) {
                        recovery.release(journal);
                    }
                }
            }
            return { pending };
        },
    };
}
