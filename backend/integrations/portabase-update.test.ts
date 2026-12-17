import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Stack } from "../stack";
import type { DockgeServer } from "../dockge-server";
import type { DockgeSocket } from "../util-server";
import { portabaseFor } from "./portabase-manager";
import { AutomationManager } from "../automation/automation-manager";
import { ImageWatcher } from "../watchers/image-watcher";

test("stack/service/automation update handlers block before mutation and resume after backup succeeds", async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "portabase-update-"));
    t.after(() => fs.rm(root, { recursive: true,
        force: true }));
    const server = { stacksDir: root,
        config: { dataDir: root } } as DockgeServer;
    const stack = new Stack(server, "example", "services:\n  app:\n    image: test:latest\n", "", true);
    const socket = { endpoint: "",
        emitAgent: () => {} } as unknown as DockgeSocket;
    const order: string[] = [];
    let fail = true;
    t.mock.method(portabaseFor(root), "beforeUpdate", async (name: string) => {
        assert.equal(name, "example");
        order.push("backup");
        if (fail) {
            throw new Error("portabase.backupFailed");
        }
    });
    // Keep the real public handlers and stack mutation decorator. Stub Docker only.
    const internal = stack as unknown as {
        assertStartGuard(): Promise<void>;
        manualUpdateWorkflow(): Promise<boolean>;
        getResolvedServiceModel(): Promise<unknown>;
        tryRollingUpdate(targets?: string[], authorize?: unknown, beforeMutation?: () => Promise<void>): Promise<boolean>;
    };
    t.mock.method(internal, "assertStartGuard", async () => {});
    t.mock.method(internal, "getResolvedServiceModel", async () => ({ name: "example",
        services: { app: { image: "test:latest" } } }));
    t.mock.method(internal, "manualUpdateWorkflow", async () => {
        order.push("mutate");
        return true;
    });
    t.mock.method(internal, "tryRollingUpdate", async (_targets: string[] | undefined, _authorize: unknown, beforeMutation: (() => Promise<void>) | undefined) => {
        await beforeMutation?.();
        order.push("mutate");
        return true;
    });
    t.mock.method(stack, "assertNoManualUpdateWorkflow", async () => {});
    const automation = AutomationManager.prototype as unknown as { runComposeAction(stack: Stack, action: string): Promise<string> };
    for (const action of [ () => stack.update(socket), () => stack.pullAndRecreate(socket), () => stack.serviceAction(socket, "app", "update"), () => stack.serviceAction(socket, "app", "pull-recreate"), () => automation.runComposeAction(stack, "update"), () => automation.runComposeAction(stack, "pull-recreate") ]) {
        order.length = 0;
        await assert.rejects(action(), /portabase.backupFailed/);
        assert.deepEqual(order, [ "backup" ]);
    }
    fail = false;
    order.length = 0;
    assert.equal(await stack.update(socket), 0);
    assert.deepEqual(order, [ "backup", "mutate" ]);
    order.length = 0;
    await stack.serviceAction(socket, "app", "update");
    assert.deepEqual(order, [ "backup", "mutate" ]);
});

test("ImageWatcher shared update handler stops before Docker rollout on backup failure", async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "portabase-watcher-"));
    t.after(() => fs.rm(root, { recursive: true,
        force: true }));
    // Manual updates read the Compose model before falling back to the ordinary rollout.
    const previousPath = process.env.PATH;
    t.after(() => {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }
    });
    await fs.writeFile(path.join(root, "docker"), `#!/bin/sh
case "$*" in
    "compose "*" config --format json")
        printf '%s\\n' '{"name":"example","services":{"app":{"image":"example:latest"}}}'
        ;;
    *) exit 1 ;;
esac
`, { mode: 0o700 });
    process.env.PATH = [ root, previousPath ].filter(Boolean).join(path.delimiter);
    let attempts = 0;
    t.mock.method(portabaseFor(root), "beforeUpdate", async () => {
        attempts++;
        throw new Error("portabase.backupFailed");
    });
    const watcher = new ImageWatcher(root);
    const internal = watcher as unknown as {
        getAutoUpdateEntry(): unknown;
        reserveImageMutation(): unknown;
        resolveImageUpdatePlan(): Promise<unknown>;
        performReservedAutoUpdate(status: unknown, watched: unknown, mode: string, paused: boolean): Promise<boolean>;
    };
    t.mock.method(internal, "getAutoUpdateEntry", () => ({ mode: "immediate" }));
    t.mock.method(internal, "reserveImageMutation", () => ({ release() {} }));
    t.mock.method(internal, "resolveImageUpdatePlan", async () => ({ services: [ "app" ],
        recreateArgs: [ "up", "-d", "app" ] }));
    // Manual mode skips the paused-container probe, but uses the same protected update body.
    const result = await internal.performReservedAutoUpdate({ stack: "example",
        image: "example:latest",
        localDigest: "sha256:test" }, { composePath: path.join(root, "compose.yaml") }, "manual", false);
    assert.equal(result, false);
    assert.equal(attempts, 1);
});
