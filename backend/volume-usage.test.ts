import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, delimiter } from "node:path";
import type { DockgeServer } from "./dockge-server";
import { Stack } from "./stack";
import { clearVolumeUsageCache, CommandRunner, getVolumeSourceSize, measureVolumeSource } from "./volume-usage";

describe("volume usage measurement", () => {
    test("disabled measurements return unknown without running any Docker command", async (t) => {
        const previous = process.env.DOCKGE_DISABLE_VOLUME_USAGE;
        process.env.DOCKGE_DISABLE_VOLUME_USAGE = "1";
        t.after(() => {
            if (previous === undefined) {
                delete process.env.DOCKGE_DISABLE_VOLUME_USAGE;
            } else {
                process.env.DOCKGE_DISABLE_VOLUME_USAGE = previous;
            }
        });
        let calls = 0;
        const runner: CommandRunner = async () => {
            calls++;
            return { stdout: "12345\t/mnt\n" };
        };

        assert.deepEqual(await measureVolumeSource("/srv/photos", { commandRunner: runner }), { size: null });
        assert.deepEqual(await getVolumeSourceSize("/srv/photos", "bind", "a".repeat(64)), { size: null });
        assert.equal(calls, 0);
    });

    test("limits the helper and keeps the scan on one filesystem", async () => {
        const calls: Array<{ file: string; args: string[]; timeout: number }> = [];
        const runner: CommandRunner = async (file, args, options) => {
            calls.push({
                file,
                args,
                timeout: options.timeout
            });
            if (args[0] === "run") {
                return { stdout: "12345\t/mnt\n" };
            }
            throw new Error("already removed");
        };

        const result = await measureVolumeSource("/srv/app", {
            commandRunner: runner,
            helperName: "dockge-volume-test",
            timeoutMs: 5_000,
        });

        assert.deepEqual(result, { size: 12345 });
        assert.deepEqual(calls[0], {
            file: "docker",
            args: [
                "run", "--rm", "--name", "dockge-volume-test",
                "--network", "none", "--read-only",
                "--cpus", "0.50", "--memory", "128m", "--pids-limit", "32",
                "--mount", "type=bind,\"source=/srv/app\",target=/mnt,readonly",
                "busybox:stable", "du", "-sbx", "/mnt",
            ],
            timeout: 5_000,
        });
        assert.deepEqual(calls[1].args, [ "rm", "-f", "dockge-volume-test" ]);
    });

    test("force-removes the helper after a timeout or failure", async () => {
        const calls: string[][] = [];
        const runner: CommandRunner = async (_file, args) => {
            calls.push(args);
            if (args[0] === "run") {
                throw new Error("timed out");
            }
            return { stdout: "" };
        };

        const result = await measureVolumeSource("/mnt", {
            commandRunner: runner,
            helperName: "dockge-volume-timeout",
        });

        assert.equal(result.size, null);
        assert.match(result.error ?? "", /timed out/);
        assert.deepEqual(calls.at(-1), [ "rm", "-f", "dockge-volume-timeout" ]);
    });
});

test("bind source is one CSV field even with commas and quotes", async () => {
    const calls: string[][] = [];
    await measureVolumeSource("/storage/\"photos\",bind-create-src", {
        commandRunner: async (_file, args) => {
            calls.push(args);
            return { stdout: "12\t/mnt" };
        }
    });
    const args = calls[0];
    assert.equal(args[args.indexOf("--mount") + 1], "type=bind,\"source=/storage/\"\"photos\"\",bind-create-src\",target=/mnt,readonly");
});

test("stack inventory lists all mounts and rechecks running containers before each scan", async t => {
    const root = await mkdtemp(join(tmpdir(), "dockge-usage-"));
    const oldPath = process.env.PATH ?? "";
    t.after(async () => {
        process.env.PATH = oldPath;
        clearVolumeUsageCache();
        await rm(root, { recursive: true,
            force: true });
    });
    const states = [ "created", "exited", "paused", "restarting", "dead", "running" ];
    const containers = states.map((state, index) => ({
        Id: String(index + 1).padStart(64, "0"),
        Name: "/" + state,
        Service: state,
        State: state,
        Mounts: [
            { Type: "bind",
                Source: "/storage/" + state,
                Destination: "/data" },
            { Type: "volume",
                Name: "shared",
                Source: "/volumes/shared",
                Destination: "/cache" },
        ],
    }));
    const log = join(root, "calls");
    await writeFile(join(root, "docker"), `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const rows = ${JSON.stringify(containers)};
switch (args[0]) {
case "compose": console.log(rows.map(row => row.Id).join("\\n")); break;
case "inspect":
    if (args.includes("--type")) {
        console.log(fs.existsSync(${JSON.stringify(join(root, "stopped"))}) ? "exited" : "running");
    } else {
        rows.forEach(row => console.log(JSON.stringify(row)));
    }
    break;
case "run":
    fs.appendFileSync(${JSON.stringify(log)}, args[args.indexOf("--mount")+1] + "\\n");
    console.log("12345 /mnt");
    break;
case "rm": break;
default: process.exit(1);
}
`, { mode: 0o700 });
    process.env.PATH = root + delimiter + oldPath;
    const stack = new Stack({ stacksDir: root } as DockgeServer, "demo", "", "", true, "", root, "demo");
    const display = await stack.getVolumeUsage();
    assert.equal(display.length, states.length);
    for (const row of display) {
        assert.equal(row.mounts.length, 2);
        for (const mount of row.mounts) {
            assert.equal(mount.size, row.state === "running" ? 12345 : null);
            assert.equal(mount.error, undefined);
        }
    }
    assert.deepEqual((await readFile(log, "utf8")).trim().split("\n").sort(), [
        "type=bind,\"source=/storage/running\",target=/mnt,readonly",
        "type=volume,\"source=shared\",target=/mnt,readonly,volume-nocopy",
    ]);
    const calls = await readFile(log, "utf8");
    assert.deepEqual(await stack.getVolumeUsage(), display);
    clearVolumeUsageCache();
    await writeFile(join(root, "stopped"), "");
    const stopped = await stack.getVolumeUsage();
    assert.ok(stopped.every(row => row.mounts.every(mount => mount.size === null)));
    assert.equal(await readFile(log, "utf8"), calls);
    await rm(join(root, "stopped"));
    assert.deepEqual(await stack.getVolumeUsage(), display);
});
