import { promisify } from "node:util";
import { execFile } from "./buffered-process";
import type { TopologySnapshot } from "../common/docker-topology";
import type { ConnectionsRun } from "./network-connections";
const exec = promisify(execFile);
export type InventoryRun = (args: string[]) => Promise<string>;
const runDocker: InventoryRun = async args => (await exec("docker", args, { timeout: 10000,
    maxBuffer: 2 * 1024 * 1024 })).stdout;
const format = "{\"id\":{{json .Id}},\"name\":{{json .Name}},\"project\":{{json (index .Config.Labels \"com.docker.compose.project\")}},\"service\":{{json (index .Config.Labels \"com.docker.compose.service\")}},\"mode\":{{json .HostConfig.NetworkMode}},\"state\":{{json .State.Status}},\"pid\":{{json .State.Pid}},\"image\":{{json .Config.Image}},\"exclude\":{{json (index .Config.Labels \"io.dockge.network-map.exclude\")}}}";
/** The periodic worker needs no network inventory, route labels, env, mounts or host port attribution. */
export async function collectConnectionInventory(names: Map<string, { name: string;
    external: boolean }>, run = runDocker) {
    const ids = (await run([ "ps", "-q", "--no-trunc" ])).trim().split(/\s+/).filter(Boolean);
    if (ids.length > 512) {
        throw new Error("Network map inventory limit exceeded");
    }
    const rows: Array<Record<string, string | number>> = [];
    for (let i = 0; i < ids.length; i += 32) {
        rows.push(...(await run([ "inspect", "--format", format, ...ids.slice(i, i + 32) ])).trim().split("\n").filter(Boolean).map(line => JSON.parse(line)));
    }
    const snapshot = { containers: rows.map(row => ({ id: String(row.id),
        name: String(row.name).replace(/^\//, ""),
        stack: names.get(String(row.project))?.name || String(row.project || ""),
        external: names.get(String(row.project))?.external ?? true,
        service: String(row.service || ""),
        state: String(row.state),
        mode: String(row.mode),
        networks: [],
        ports: [] })) } as unknown as TopologySnapshot;
    const inspector: ConnectionsRun = async selected => rows.filter(row => selected.includes(String(row.id))).map(row => JSON.stringify(row)).join("\n");
    return { snapshot,
        inspector };
}
