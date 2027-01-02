import assert from "node:assert/strict";
import test from "node:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CREATED_FILE, EXITED, RUNNING, UNKNOWN } from "../common/util-common";
import childProcessAsync from "./buffered-process";
import { originFor } from "./container-manager";
import { topologyStackNames } from "./docker-topology";
import type { DockgeServer } from "./dockge-server";
import { getManagedStackNameFromConfigFiles, Stack } from "./stack";

test("maps a dotted Compose project back to its managed stack directory", () => {
    assert.equal(
        getManagedStackNameFromConfigFiles(
            "/opt/stacks/dashboard.example.com/compose.yml",
            "/opt/stacks"
        ),
        "dashboard.example.com"
    );
});

test("preserves uppercase characters from the managed stack directory", () => {
    assert.equal(
        getManagedStackNameFromConfigFiles(
            "/opt/stacks/My.Stack/compose.yaml",
            "/opt/stacks"
        ),
        "My.Stack"
    );
});

test("handles multiple ConfigFiles", () => {
    assert.equal(
        getManagedStackNameFromConfigFiles(
            "/opt/stacks/example.stack/compose.yaml,/opt/stacks/example.stack/compose.override.yaml",
            "/opt/stacks"
        ),
        "example.stack"
    );
});

test("does not claim an external Compose project", () => {
    assert.equal(
        getManagedStackNameFromConfigFiles(
            "/srv/external-app/compose.yml",
            "/opt/stacks"
        ),
        null
    );
});

test("does not claim nested directories", () => {
    assert.equal(
        getManagedStackNameFromConfigFiles(
            "/opt/stacks/group/example/compose.yml",
            "/opt/stacks"
        ),
        null
    );
});

test("ignores unknown config filenames", () => {
    assert.equal(
        getManagedStackNameFromConfigFiles(
            "/opt/stacks/example/custom-compose.yml",
            "/opt/stacks"
        ),
        null
    );
});

test("handles missing ConfigFiles safely", () => {
    assert.equal(getManagedStackNameFromConfigFiles(undefined, "/opt/stacks"), null);
    assert.equal(getManagedStackNameFromConfigFiles("", "/opt/stacks"), null);
});

test("the list and individual refresh agree when Compose omits paths", async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "dockge-projects-"));
    t.after(() => fs.rm(root, { recursive: true,
        force: true }));
    const stacksDir = path.join(root, "stacks");
    const managed = [
        "dockge.bug.example.org", "My-Stack", "A.B", "a.b", "Web.Site", "Exact", "exact", "Other.App", "With.Name",
        "Path.First", "pathfirst", "claimed", "Offline.App",
    ];
    for (const name of managed) {
        const directory = path.join(stacksDir, name);
        await fs.mkdir(directory, { recursive: true });
        await fs.writeFile(path.join(directory, "compose.yaml"), "services: {}\n");
    }
    const registration = {
        name: "adopted",
        project: "otherapp",
        workingDir: path.join(root, "outside"),
        composeFile: path.join(root, "outside", "compose.yaml"),
    };
    const server = {
        stacksDir,
        externalStacks: {
            list: async () => [ registration, { name: "unavailable",
                project: "offlineapp" }],
            get: async () => undefined,
            assertRegisteredPath: async (entry: typeof registration) => {
                if (entry.project === "offlineapp") {
                    throw new Error("Mount unavailable");
                }
                return entry;
            },
        },
    } as unknown as DockgeServer;
    const projects = [
        { Name: "dockgebugexampleorg",
            Status: "running(1)" },
        { Name: "my-stack",
            ConfigFiles: " ",
            Status: "exited(1)" },
        { Name: "ab",
            Status: "running(1)" },
        { Name: "website",
            ConfigFiles: "/outside/website/compose.yaml",
            Status: "running(1)" },
        { Name: "exact",
            Status: "running(1)" },
        { Name: "otherapp",
            Status: "running(1)" },
        { Name: "offlineapp",
            Status: "running(1)" },
        { Name: "oldproject",
            ConfigFiles: path.join(stacksDir, "removed", "compose.yaml"),
            Status: "exited(1)" },
        { Name: "removed",
            ConfigFiles: "/outside/removed/compose.yaml",
            Status: "running(1)" },
        { Name: "custom",
            ConfigFiles: path.join(stacksDir, "With.Name", "compose.yaml"),
            Status: "exited(1)" },
        { Name: "withname",
            Status: "running(1)" },
        { Name: "pathfirst",
            ConfigFiles: path.join(stacksDir, "Path.First", "compose.yaml"),
            Status: "running(1)" },
        { Name: "owner",
            ConfigFiles: path.join(stacksDir, "claimed", "compose.yaml"),
            Status: "exited(1)" },
        { Name: "claimed",
            Status: "running(1)" },
    ];
    t.mock.method(childProcessAsync, "spawn", async (_command: string, args: string[]) => ({
        stdout: args[0] === "ps" ? "" : JSON.stringify(projects),
    }));

    const list = await Stack.getStackList(server);
    const topology = await topologyStackNames(server, async () => JSON.stringify(projects));
    assert.equal(topology.get("dockgebugexampleorg")?.name, "dockge.bug.example.org");
    assert.equal(topology.get("my-stack")?.name, "My-Stack");
    assert.equal(topology.get("otherapp")?.name, "adopted");
    assert.equal(topology.get("otherapp")?.external, true);
    assert.equal(topology.get("offlineapp")?.external, true);
    assert.equal(list.get("offlineapp")?.isManagedByDockge, false);
    assert.equal(topology.get("pathfirst")?.name, "Path.First");
    assert.equal(topology.get("owner")?.name, "claimed");
    assert.equal(topology.has("claimed"), false);
    for (const [ project, state ] of [[ "oldproject", EXITED ], [ "removed", RUNNING ]] as const) {
        const stack = list.get(project)!;
        assert.equal(stack.isManagedByDockge, false);
        assert.equal(topology.has(project), false);
        assert.equal(stack.status, state);
        await stack.updateStatus();
        assert.equal(stack.status, state);
    }
    for (const name of [ "dockgebugexampleorg", "my-stack", "otherapp", "custom" ]) {
        assert.equal(list.has(name), false, name);
    }
    for (const [ name, status ] of [
        [ "dockge.bug.example.org", RUNNING ], [ "My-Stack", EXITED ], [ "exact", RUNNING ],
        [ "adopted", RUNNING ], [ "With.Name", EXITED ], [ "Path.First", RUNNING ], [ "claimed", EXITED ],
    ] as const) {
        const stack = list.get(name)!;
        assert.equal(stack.status, status, name);
        await stack.updateStatus();
        assert.equal(stack.status, status, name);
    }
    for (const name of [ "A.B", "a.b", "Web.Site", "Other.App", "Offline.App", "Exact", "pathfirst" ]) {
        const stack = list.get(name)!;
        assert.equal(stack.status, CREATED_FILE, name);
        await stack.updateStatus();
        assert.equal(stack.status, UNKNOWN, name);
    }
    for (const name of [ "ab", "website", "withname" ]) {
        assert.equal(list.get(name)?.isManagedByDockge, false, name);
        assert.equal(topology.has(name), false, name);
    }

    projects.reverse();
    const reversed = await Stack.getStackList(server, true);
    assert.equal(reversed.get("claimed")?.status, EXITED);
    assert.equal((await Stack.getStatusList(server)).get("claimed"), EXITED);

    // Two entries cannot share a stack key. Docker Resources still exposes
    // the unrelated container without linking it to the local Compose file.
    const other = projects.find(row => row.Name === "claimed")!;
    other.ConfigFiles = "/outside/claimed/compose.yaml";
    assert.equal((await Stack.getStackList(server, true)).get("claimed")?.status, EXITED);
    assert.equal((await Stack.getStatusList(server)).get("claimed"), EXITED);
    assert.deepEqual(originFor(other.Name, other.ConfigFiles, stacksDir, new Set(managed), new Map()), {
        origin: "external",
        stack: "",
    });
});
