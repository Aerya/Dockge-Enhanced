import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Stack } from "./stack";
import { Terminal } from "./terminal";
import type { DockgeServer } from "./dockge-server";
import type { DockgeSocket } from "./util-server";

test("only explicit opt-in deletes native stack files, independently of force", async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "dockge-delete-"));
    t.after(() => fs.rm(root, { force: true,
        recursive: true }));
    const server = { stacksDir: root,
        config: { dataDir: root } } as DockgeServer;
    const stack = new Stack(server, "demo", "services: {}", "");
    await stack.save(true);
    const socket = { endpoint: "" } as DockgeSocket;
    let code = 0;
    const down = t.mock.method(Terminal, "exec", async () => code);
    const file = path.join(root, "demo", "compose.yaml");
    const original = await fs.readFile(file);
    await stack.delete(socket);
    assert.deepEqual(down.mock.calls[0].arguments[4]?.slice(-2), [ "down", "--remove-orphans" ]);
    await stack.delete(socket, { removeFiles: false });
    await stack.delete(socket, { removeFiles: "false" as unknown as boolean });
    code = 1;
    await stack.delete(socket, { force: true });
    await assert.rejects(stack.delete(socket, { removeFiles: true }), /Failed to delete/);
    assert.deepEqual(await fs.readFile(file), original);
    code = 0;
    await stack.delete(socket, { removeFiles: true });
    await assert.rejects(fs.stat(stack.path), { code: "ENOENT" });
});
