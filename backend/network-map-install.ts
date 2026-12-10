import path from "node:path";
import { promisify } from "node:util";
import { execFile } from "./buffered-process";
import { createHash, randomBytes } from "node:crypto";
import { access, copyFile, mkdir, readFile, realpath, writeFile, rename, rm } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { stringify } from "yaml";
import { resolveCurrentContainer, type CurrentContainerInspect } from "./current-container";
import { Stack } from "./stack";
import type { DockgeServer } from "./dockge-server";
import type { DockgeSocket } from "./util-server";
import { managedMapPaths, managedMapRequest, mapConfigured } from "./network-map-transport";

const stackName = "dockge-network-map";
type Phase = "idle" | "preparing" | "geoip" | "deploying" | "verifying" | "ready" | "failed";
type InstallState = { phase: Phase;
    geoUnavailable?: boolean;
    reason?: string };
const jobs = new WeakMap<DockgeServer, InstallState>();
export function mapInstallState(server: DockgeServer): InstallState {
    return { ...(jobs.get(server) || { phase: "idle" }) };
}

/** Resolve only a bind mount covering Dockge data, never expose the entire data directory. */
export function collectorHostRoot(inspected: CurrentContainerInspect, dataDir: string): string {
    const local = path.resolve(dataDir);
    const mounts = (inspected.Mounts || []).filter(m => m.Destination && (local === m.Destination || local.startsWith(m.Destination.replace(/\/$/, "") + "/")))
        .sort((a, b) => b.Destination!.length - a.Destination!.length);
    const mount = mounts[0];
    if (!mount || mount.Type !== "bind" || !mount.Source || !path.isAbsolute(mount.Source)) {
        throw new Error("unsupportedStorage");
    }
    return path.join(mount.Source, path.relative(mount.Destination!, local), "network-map");
}

export interface CollectorCapabilities { cpuQuota: boolean;
    cpuShares: boolean;
    pidsLimit: boolean }
const fullCapabilities: CollectorCapabilities = { cpuQuota: true,
    cpuShares: true,
    pidsLimit: true };
export async function collectorCapabilities(): Promise<CollectorCapabilities> {
    const { stdout } = await promisify(execFile)("docker", [ "info", "--format", "{\"cpuQuota\":{{json .CPUCfsQuota}},\"cpuShares\":{{json .CPUShares}},\"pidsLimit\":{{json .PidsLimit}}}" ], { timeout: 10000 });
    const info = JSON.parse(stdout);
    if (![ "cpuQuota", "cpuShares", "pidsLimit" ].every(key => typeof info[key] === "boolean")) {
        throw new Error("Invalid Docker resource capabilities");
    }
    return info;
}
export function collectorCompose(hostRoot: string, capabilities: CollectorCapabilities = fullCapabilities): string {
    return stringify({ services: { collector: {
        build: { context: "./collector" },
        restart: "unless-stopped",
        network_mode: "none",
        read_only: true,
        cap_drop: [ "ALL" ],
        cap_add: [ "SYS_PTRACE" ],
        security_opt: [ "no-new-privileges:true" ],
        mem_limit: "192m",
        ...(capabilities.cpuQuota ? { cpus: 0.5 } : capabilities.cpuShares ? { cpu_shares: 512 } : {}),
        ...(capabilities.pidsLimit ? { pids_limit: 64 } : {}),
        labels: { "io.dockge.network-map.exclude": "true" },
        environment: { TOKEN_FILE: "/runtime/token",
            UNIX_SOCKET: "/runtime/collector.sock",
            PYTHONDONTWRITEBYTECODE: "1" },
        volumes: [
            { type: "bind",
                source: "/proc",
                target: "/host/proc",
                read_only: true },
            { type: "bind",
                source: path.join(hostRoot, "runtime"),
                target: "/runtime" },
            { type: "bind",
                source: path.join(hostRoot, "geo"),
                target: "/data",
                read_only: true },
        ],
    } } });
}

async function downloadGeo(directory: string): Promise<void> {
    const month = new Date().toISOString().slice(0, 7);
    const response = await fetch(`https://download.db-ip.com/free/dbip-city-lite-${month}.mmdb.gz`, { signal: AbortSignal.timeout(120000),
        redirect: "error" });
    if (!response.ok || !response.body) {
        throw new Error("GeoIP download unavailable");
    }
    let size = 0;
    const limit = new Transform({ transform(chunk, encoding, callback) {
        size += chunk.length;
        callback(size > 256 * 1024 * 1024 ? new Error("GeoIP download exceeds limit") : null, chunk);
    } });
    const temporary = path.join(directory, "geoip.mmdb.tmp");
    try {
        await pipeline(Readable.fromWeb(response.body as never), createGunzip(), limit, createWriteStream(temporary, { mode: 0o600 }));
        await rename(temporary, path.join(directory, "geoip.mmdb"));
    } finally {
        await rm(temporary, { force: true });
    }
}

type InstallStack = Pick<Stack, "composeYAML" | "composeENV" | "setComposeContent" | "getComposeConfigTexts" | "save" | "deploy">;
interface InstallRuntime {
    inspect: typeof resolveCurrentContainer;
    capabilities?: () => Promise<CollectorCapabilities>;
    createStack: (server: DockgeServer, name: string, compose: string) => InstallStack;
    getStack: (server: DockgeServer, name: string) => Promise<InstallStack>;
    projectExists: () => Promise<boolean>;
    download: typeof downloadGeo;
    probe: typeof managedMapRequest;
    pause: () => Promise<void>;
}
const defaultRuntime: InstallRuntime = {
    inspect: resolveCurrentContainer,
    capabilities: collectorCapabilities,
    createStack: (server, name, compose) => new Stack(server, name, compose, ""),
    getStack: (server, name) => Stack.getStack(server, name),
    projectExists: async () => {
        const { stdout } = await promisify(execFile)("docker", [ "ps", "-aq", "--filter", `label=com.docker.compose.project=${stackName}` ], { timeout: 10000 });
        return !!stdout.trim();
    },
    download: downloadGeo,
    probe: managedMapRequest,
    pause: () => new Promise(resolve => setTimeout(resolve, 1000)),
};

/** Launch on the selected agent and return immediately; polling does not start another deployment. */
export function installMapCollector(server: DockgeServer, socket: DockgeSocket, authorize: () => Promise<void>, runtime: InstallRuntime = defaultRuntime): InstallState {
    const previous = jobs.get(server);
    if (previous && ![ "idle", "failed", "ready" ].includes(previous.phase)) {
        return { ...previous };
    }
    if (mapConfigured(server.config.dataDir)) {
        return { phase: "ready" };
    }
    const state: InstallState = { phase: "preparing" };
    jobs.set(server, state);
    void (async () => {
        try {
            const inspected = await runtime.inspect();
            const hostRoot = collectorHostRoot(inspected, server.config.dataDir);
            const paths = managedMapPaths(server.config.dataDir);
            const capabilities = runtime.capabilities ? await runtime.capabilities() : fullCapabilities;
            const compose = collectorCompose(hostRoot, capabilities);
            const hash = createHash("sha256").update(compose).digest("hex");
            const stackDir = path.join(server.stacksDir, stackName);
            let exists = false;
            try {
                await access(stackDir);
                exists = true;
            } catch { /* New stack. */ }
            await authorize();
            let stack: InstallStack;
            if (exists) {
                // Retry only our unchanged stack; never overwrite a user stack with the same name.
                const marker = await readFile(path.join(stackDir, ".network-map-owner"), "utf8").catch(() => "");
                stack = await runtime.getStack(server, stackName);
                const existing = stack.composeYAML;
                const existingHash = createHash("sha256").update(existing).digest("hex");
                // Only migrate an unchanged generated stack. Never claim an edited or unrelated stack.
                if (marker !== existingHash || ![ compose, collectorCompose(hostRoot) ].includes(existing) || stack.getComposeConfigTexts().length !== 1) {
                    throw new Error("stackConflict");
                }
                if (existing !== compose) {
                    await authorize();
                    stack = await runtime.getStack(server, stackName);
                    if (stack.composeYAML !== existing || stack.getComposeConfigTexts().length !== 1 || await readFile(path.join(stackDir, ".network-map-owner"), "utf8") !== marker) {
                        throw new Error("stackConflict");
                    }
                    stack.setComposeContent(compose, stack.composeENV);
                    await stack.save(false);
                    await writeFile(path.join(stackDir, ".network-map-owner"), hash, { mode: 0o600 });
                }
            } else {
                if (await runtime.projectExists()) {
                    throw new Error("stackConflict");
                }
                await authorize();
                stack = runtime.createStack(server, stackName, compose);
                await stack.save(true);
                await writeFile(path.join(stackDir, ".network-map-owner"), hash, { mode: 0o600,
                    flag: "wx" });
            }
            await mkdir(paths.runtime, { recursive: true,
                mode: 0o700 });
            const geo = path.join(paths.root, "geo");
            await mkdir(geo, { recursive: true,
                mode: 0o700 });
            if (await realpath(paths.root) !== paths.root || await realpath(paths.runtime) !== paths.runtime || await realpath(geo) !== geo) {
                throw new Error("unsupportedStorage");
            }
            try {
                await writeFile(paths.token, randomBytes(32).toString("hex"), { mode: 0o600,
                    flag: "wx" });
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                    throw error;
                }
            }
            const source = path.join(stackDir, "collector");
            await mkdir(source, { recursive: true });
            for (const file of [ "Dockerfile", "collector.py" ]) {
                await copyFile(path.resolve("extra/network-map", file), path.join(source, file));
            }
            state.phase = "geoip";
            try {
                await runtime.download(geo);
            } catch {
                state.geoUnavailable = true;
            }
            await authorize();
            // A user may have edited the stack while the GeoIP download was running.
            stack = await runtime.getStack(server, stackName);
            if (stack.composeYAML !== compose || stack.getComposeConfigTexts().length !== 1) {
                throw new Error("stackConflict");
            }
            state.phase = "deploying";
            await stack.deploy(socket);
            state.phase = "verifying";
            let healthy = false;
            for (let attempt = 0; attempt < 30; attempt++) {
                try {
                    const result = await runtime.probe(server.config.dataDir, { containers: [],
                        includeGluetun: false }) as { groups?: unknown };
                    if (!Array.isArray(result.groups)) {
                        throw new Error("Invalid collector response");
                    }
                    healthy = true;
                    break;
                } catch {
                    await runtime.pause();
                }
            }
            if (!healthy) {
                throw new Error("healthFailed");
            }
            await writeFile(paths.ready, "1\n", { mode: 0o600 });
            state.phase = "ready";
        } catch (error) {
            const reason = error instanceof Error ? error.message : "";
            state.reason = [ "unsupportedStorage", "stackConflict", "healthFailed" ].includes(reason) ? reason
                : /NanoCPUs|CPU CFS scheduler|pids.*(not supported|not.*mounted)/i.test(reason) ? "resourceUnsupported" : "installFailed";
            state.phase = "failed";
        } finally {
            void server.sendStackList().catch(() => {});
        }
    })();
    return { ...state };
}
