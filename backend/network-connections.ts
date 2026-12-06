import { managedMapRequest } from "./network-map-transport";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { execFile } from "./buffered-process";
import { topologyOwner } from "../common/docker-topology";
import type { TopologyContainer, TopologySnapshot } from "../common/docker-topology";
const exec = promisify(execFile);
export type ConnectionsRun = (ids: string[]) => Promise<string>;
const inspect: ConnectionsRun = async ids => (await exec("docker", [ "inspect", "--format", "{\"id\":{{json .Id}},\"pid\":{{json .State.Pid}},\"image\":{{json .Config.Image}},\"exclude\":{{json (index .Config.Labels \"io.dockge.network-map.exclude\")}}}", ...ids ], { timeout: 10000,
    maxBuffer: 1024 * 1024 })).stdout;

export function isolatedNetwork(container: TopologyContainer, snapshot: TopologySnapshot): boolean {
    const visited = new Set<string>();
    let current: TopologyContainer | undefined = container;
    while (current && !visited.has(current.id)) {
        visited.add(current.id);
        if (current.mode === "host" || current.mode === "none") {
            return false;
        }
        if (!current.mode.startsWith("container:")) {
            return true;
        }
        current = topologyOwner(current, snapshot.containers);
    }
    return false;
}

/** Never collect unmanaged or host-network containers; no credentials/config are inspected. */
export async function connectionTargets(snapshot: TopologySnapshot, run: ConnectionsRun = inspect) {
    const containers = snapshot.containers.filter(c => !c.external && c.state === "running" && isolatedNetwork(c, snapshot));
    if (containers.length > 256) {
        throw new Error("Connection collection container limit exceeded");
    }
    const targets = [];
    for (let i = 0; i < containers.length; i += 32) {
        const batch = containers.slice(i, i + 32);
        const rows = (await run(batch.map(c => c.id))).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
        for (const row of rows) {
            const c = batch.find(c => c.id === row.id);
            if (c && row.exclude !== "true" && Number.isSafeInteger(row.pid) && row.pid > 1) {
                targets.push({ id: c.id,
                    pid: row.pid,
                    name: c.name,
                    stack: c.stack,
                    service: c.service,
                    mode: c.mode,
                    gluetun: /^(?:(?:docker\.io|index\.docker\.io)\/)?qmcgaw\/gluetun(?=[:@]|$)/.test(String(row.image)) });
            }
        }
    }
    return targets;
}

/** Enabled only by explicit server configuration and requested by an authenticated administrator. */
export async function collectConnections(snapshot: TopologySnapshot, includeGluetun: boolean, inspectRun: ConnectionsRun = inspect, managedDataDir?: string) {
    const url = process.env.DOCKGE_NETWORK_MAP_URL;
    const tokenFile = process.env.DOCKGE_NETWORK_MAP_TOKEN_FILE;
    if (!url || !tokenFile) {
        if (managedDataDir) {
            const containers = await connectionTargets(snapshot, inspectRun);
            return { enabled: true,
                snapshot: await managedMapRequest(managedDataDir, { containers,
                    includeGluetun }) };
        }
        return { enabled: false };
    }
    const endpoint = new URL(url);
    if (![ "http:", "https:" ].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
        throw new Error("Invalid network map collector URL");
    }
    const token = (await readFile(tokenFile, "utf8")).trim();
    if (token.length < 32) {
        throw new Error("Invalid network map collector token");
    }
    const containers = await connectionTargets(snapshot, inspectRun);
    const response = await fetch(new URL("/snapshot", endpoint), { method: "POST",
        headers: { "Authorization": `Bearer ${token}`,
            "Content-Type": "application/json" },
        body: JSON.stringify({ containers,
            includeGluetun }),
        signal: AbortSignal.timeout(20000),
        redirect: "error" });
    if (!response.ok) {
        throw new Error("Network map collector unavailable");
    }
    const raw = await response.text();
    if (raw.length > 16 * 1024 * 1024) {
        throw new Error("Network map response exceeds limit");
    }
    return { enabled: true,
        snapshot: JSON.parse(raw) };
}
