import assert from "node:assert/strict";
import test from "node:test";
import { R } from "redbean-node";
import { AgentSocket } from "../common/agent-socket";
import type { DockgeServer } from "./dockge-server";
import type { DockgeSocket } from "./util-server";
import { registerContainerManager } from "./agent-socket-handlers/container-manager";
import { checkContainerId, lifecycleArgs, originFor, protectedTarget, publicDetails } from "./container-manager";
import { appendLog } from "./container-log-stream";

const id = "a".repeat(64);

test("inventory distinguishes standalone, unmanaged Compose, registered and custom project names", () => {
    const resolve = (project: string, files = "") => originFor(project, files, "/stacks", new Set([ "app" ]), new Map([[ "db", "shared" ]]));
    assert.deepEqual(resolve(""), { origin: "standalone",
        stack: "" });
    assert.deepEqual(resolve("foreign"), { origin: "external",
        stack: "" });
    assert.deepEqual(resolve("db"), { origin: "external",
        stack: "shared" });
    assert.deepEqual(resolve("app"), { origin: "managed",
        stack: "app" });
    assert.equal(resolve("custom", "/stacks/app/compose.yaml").stack, "app");
});

test("only exact IDs, safe single-container lifecycle transitions and non-forced removal", () => {
    for (const value of [ "web", id.slice(0, 12), "--all", [ id ], "", null, id + " " ]) {
        assert.throws(() => checkContainerId(value));
    }
    for (const action of [ "restart", "stop" ]) {
        assert.deepEqual(lifecycleArgs(action, id, "running"), [ action, id ]);
        assert.throws(() => lifecycleArgs(action, id, "exited"));
    }
    for (const action of [ "rm", "start" ]) {
        assert.deepEqual(lifecycleArgs(action, id, "exited"), [ action, id ]);
        assert.throws(() => lifecycleArgs(action, id, "running"));
    }
    assert.throws(() => lifecycleArgs("exec", id, "running"));
    assert.throws(() => lifecycleArgs("rm", id, "paused"));
    assert.ok(protectedTarget(id, id));
    assert.ok(protectedTarget(id, undefined));
    assert.ok(protectedTarget(id, "abc"));
    assert.equal(protectedTarget(id, "b".repeat(64)), false);
});

test("inspection omits environment, labels, arguments and mount options", () => {
    const info = { Id: id,
        State: { Status: "running" },
        Config: { User: "service",
            Env: [ "secret" ],
            Labels: { secret: true } },
        Args: [ "secret" ],
        Mounts: [{ Destination: "/data",
            Options: "secret" }],
        NetworkSettings: { Networks: { bridge: { IPAddress: "127.0.0.1",
            alias: "secret" } } } };
    const details = publicDetails(info);
    assert.equal(details.Mounts[0].Destination, "/data");
    assert.equal(details.Networks[0].name, "bridge");
    assert.ok(!JSON.stringify(details).includes("secret"));
});

test("live logs bound both partial and complete lines", () => {
    const lines = Array.from({ length: 205 }, (_, i) => String(i)).join("\n");
    assert.equal(appendLog("", lines).split("\n")[0], "5");
    assert.equal(appendLog(lines, "\n").split("\n")[0], "5");
    assert.equal(appendLog("abc", "def"), "abcdef");
    assert.equal(appendLog("", "x".repeat(200000)).length, 128 * 1024);
});

test("restricted and anonymous sessions cannot use inventory or individual commands", async t => {
    const access = t.mock.method(R, "findOne", async () => ({ role: "restricted" }));
    const agent = new AgentSocket();
    const socket = { userID: 1 } as DockgeSocket;
    registerContainerManager({} as DockgeServer, socket, agent);
    const send = (action: string) => new Promise<{ ok: boolean }>(resolve => agent.call("containerManager", action, id, null, resolve));
    for (const action of [ "list", "inspect", "shell", "logs", "start", "stop", "restart", "rm" ]) {
        assert.equal((await send(action)).ok, false);
    }
    socket.userID = 0;
    assert.equal((await send("list")).ok, false);
    assert.equal(access.mock.callCount(), 8);
});

test("an explicit outside path wins over a managed stack with the same project name", () => {
    const origin = originFor("app", "/outside/app/compose.yaml", "/stacks", new Set([ "app" ]), new Map());
    assert.equal(origin.origin, "external");
    assert.equal(origin.stack, "");
});

test("custom Compose filenames resolve to their managed directory, including project aliases", () => {
    const resolve = (files: string) => originFor("alias", files, "/stacks", new Set([ "app" ]), new Map());
    assert.equal(resolve("/stacks/app/custom.yaml").stack, "app");
    assert.equal(resolve("/other/base.yml, /stacks/app/subfolder/dev.yml").stack, "app");
    assert.equal(resolve("/stacks/app/../../outside/custom.yaml").origin, "external");
    assert.equal(resolve("/stacks-other/app/custom.yaml").origin, "external");
});
