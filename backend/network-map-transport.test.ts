import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { managedMapPaths, managedMapRequest } from "./network-map-transport";

test("real Python collector answers authenticated HTTP over the private Unix socket", { timeout: 30000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), "map-"));
    const paths = managedMapPaths(root);
    await mkdir(paths.runtime, { recursive: true });
    await writeFile(paths.token, "a".repeat(64), { mode: 0o600 });
    const child = spawn("python3", [ "-u", "extra/network-map/collector.py" ], { env: { ...process.env,
        TOKEN_FILE: paths.token,
        UNIX_SOCKET: paths.socket,
        HOST_PROC: path.join(root, "empty-proc") },
    stdio: [ "ignore", "pipe", "pipe" ] });
    try {
        await Promise.race([ once(child.stdout!, "data"), once(child, "exit").then(() => {
            throw new Error("Collector exited before listening");
        }) ]);
        const result = await managedMapRequest(root, { containers: [],
            includeGluetun: false }) as { groups: unknown[] };
        assert.deepEqual(result.groups, []);
        await writeFile(paths.token, "b".repeat(64));
        await assert.rejects(managedMapRequest(root, { containers: [] }), /unavailable/);
    } finally {
        if (child.exitCode === null && child.signalCode === null) {
            child.kill();
            await once(child, "exit");
        }
        await rm(root, { recursive: true,
            force: true });
    }
});
