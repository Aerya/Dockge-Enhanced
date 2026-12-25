import { promisify } from "node:util";
import { execFile } from "./buffered-process";
import { resolveCurrentContainer } from "./current-container";
import { Stack } from "./stack";
import path from "node:path";
import type { DockgeServer } from "./dockge-server";

const execute = promisify(execFile);
const fullId = /^[a-f0-9]{64}$/;
export function checkContainerId(id: unknown): asserts id is string {
    if (typeof id !== "string" || !fullId.test(id)) {
        throw new Error("containerInstance.notFound");
    }
}

async function currentId() {
    return (await resolveCurrentContainer().catch(() => null))?.Id;
}

export function protectedTarget(id: string, current?: string) {
    return !current || !fullId.test(current) || id === current;
}

// Select only the labels needed for routing. Never transfer raw labels or commands.
const format = "{\"id\":{{json .ID}},\"name\":{{json .Names}},\"state\":{{json .State}},\"image\":{{json .Image}},\"ports\":{{json .Ports}},\"project\":{{json (.Label \"com.docker.compose.project\")}},\"files\":{{json (.Label \"com.docker.compose.project.config_files\")}}}";

export function originFor(project: string, files: string, root: string, managed: Set<string>, external: Map<string, string>) {
    if (!project) {
        return { origin: "standalone",
            stack: "" };
    }
    // COMPOSE_FILE may select a custom filename. Only link directories that
    // are already present in Dockge's inventory of managed stacks.
    for (const file of (files || "").split(",")) {
        const name = file.trim();
        if (!path.isAbsolute(name)) {
            continue;
        }
        const relative = path.relative(root, name).split(path.sep);
        const folder = relative[0];
        if (relative.length > 1 && folder !== ".." && managed.has(folder)) {
            return { origin: "managed",
                stack: folder };
        }
    }
    if (external.has(project)) {
        return { origin: "external",
            stack: external.get(project) };
    }
    return !files?.trim() && managed.has(project) ? { origin: "managed",
        stack: project } : { origin: "external",
        stack: "" };
}

export async function inventory(server: DockgeServer) {
    const [ result, current, stacks, registrations, stats ] = await Promise.all([
        execute("docker", [ "ps", "-a", "--no-trunc", "--format", format ], { timeout: 15000,
            maxBuffer: 8 * 1024 * 1024 }),
        currentId(), Stack.getStackList(server, true), server.externalStacks.list(), server.getDockerStats(),
    ]);
    const managed = new Set([ ...stacks.values() ].filter(s => !s.isExternal && s.isManagedByDockge).map(s => s.name));
    const external = new Map(registrations.filter(r => stacks.get(r.name)?.isExternal).map(r => [ r.project, r.name ]));
    return result.stdout.trim().split("\n").filter(Boolean).map(line => {
        const { id, name, state, ports, image, project, files } = JSON.parse(line);
        checkContainerId(id);
        const usage = stats.get(name) as { CPUPerc?: string;
            MemUsage?: string } | undefined;
        return { id,
            name,
            state,
            ports,
            image,
            project,
            ...originFor(project, files, server.stacksDir, managed, external),
            cpu: usage?.CPUPerc,
            ram: usage?.MemUsage,
            protected: protectedTarget(id, current) };
    });
}

interface Inspection {
    Id: string;
    Created?: string;
    Image?: string;
    State: { StartedAt?: string;
        Status: string };
    Config?: { User?: string;
        WorkingDir?: string };
    HostConfig?: { RestartPolicy?: { Name?: string } };
    Mounts?: Record<string, unknown>[];
    NetworkSettings?: { Networks?: Record<string, Record<string, string>>;
        Ports?: unknown };
}

export function publicDetails(info: Inspection) {
    return {
        Id: info.Id,
        Created: info.Created,
        StartedAt: info.State?.StartedAt,
        Image: info.Image,
        User: info.Config?.User,
        WorkingDir: info.Config?.WorkingDir,
        RestartPolicy: info.HostConfig?.RestartPolicy?.Name,
        Mounts: (info.Mounts || []).map(({ Type, Source, Destination, RW }: Record<string, unknown>) => ({ Type,
            Source,
            Destination,
            RW })),
        Networks: Object.entries(info.NetworkSettings?.Networks || {}).map(([ name, network ]) => {
            const { IPAddress, GlobalIPv6Address } = network;
            return { name,
                IPAddress,
                GlobalIPv6Address };
        }),
        Ports: info.NetworkSettings?.Ports,
    };
}

export async function inspectTarget(id: string, writable = false) {
    checkContainerId(id);
    if (writable && protectedTarget(id, await currentId())) {
        throw new Error("access.denied");
    }
    const result = await execute("docker", [ "container", "inspect", id ], { timeout: 15000,
        maxBuffer: 5 * 1024 * 1024 });
    const [ info ] = JSON.parse(result.stdout) as Inspection[];
    if (info?.Id !== id) {
        throw new Error("containerInstance.notFound");
    }
    return info;
}

export function lifecycleArgs(action: unknown, id: string, state: string) {
    checkContainerId(id);
    if ((action === "start" && [ "created", "exited" ].includes(state))
        || ((action === "stop" || action === "restart") && state === "running")
        || (action === "rm" && [ "created", "exited", "dead" ].includes(state))) {
        return [ action, id ];
    }
    throw new Error("access.denied");
}

export async function manageContainer(action: string, id: string) {
    const info = await inspectTarget(id, action !== "inspect");
    if (action === "inspect") {
        return { details: publicDetails(info) };
    }
    await execute("docker", lifecycleArgs(action, id, info.State.Status), { timeout: 120000 });
    return {};
}
