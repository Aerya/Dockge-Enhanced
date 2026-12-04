import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("scheduled image cleanup ignores its own reservation but retains other blockers", async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "dockge-prune-heartbeat-"));
    const previous = process.env.DOCKGE_DATA_DIR;
    process.env.DOCKGE_DATA_DIR = directory;
    t.after(async () => {
        if (previous === undefined) {
            delete process.env.DOCKGE_DATA_DIR;
        } else {
            process.env.DOCKGE_DATA_DIR = previous;
        }
        await fs.rm(directory, { recursive: true,
            force: true });
    });
    const { AutoPruneManager } = await import("./watchers/auto-prune-manager");
    const { Settings } = await import("./settings");
    const { TrivyScanner } = await import("./watchers/trivy-scanner");
    const { activeDockerUpdateOperation, tryReserveDockerUpdate } = await import("./self-update/operation-coordinator");
    const { isDockerCleanupActive } = await import("./docker-operation-state");
    t.mock.method(Settings, "get", async () => undefined);
    const manager = new AutoPruneManager();
    const settings = { ...manager.getSettings(),
        danglingEnabled: true,
        unusedEnabled: true,
        lastDanglingRun: "2026-11-24T00:00:00Z",
        lastUnusedRun: "2026-11-24T00:00:00Z" };
    Object.assign(manager, { settings });
    const calls: string[] = [];
    for (const method of [ "runDanglingPrune", "runUnusedPrune" ] as const) {
        t.mock.method(manager, method, async () => {
            assert.equal(activeDockerUpdateOperation(), "image-update");
            assert.equal(isDockerCleanupActive(), true);
            calls.push(method);
        });
    }
    const now = Date.parse("2026-12-04T00:00:00Z");
    await manager.heartbeat(now, true);
    assert.deepEqual(calls, [ "runDanglingPrune", "runUnusedPrune" ]);
    assert.equal(activeDockerUpdateOperation(), null);
    assert.equal(isDockerCleanupActive(), false);

    calls.length = 0;
    const reservation = tryReserveDockerUpdate("image-update")!;
    try {
        await manager.heartbeat(now, true);
        assert.deepEqual(calls, []);
    } finally {
        reservation.release();
    }
    const scan = t.mock.method(TrivyScanner.getInstance(), "getStatus", () => ({ running: true }));
    await manager.heartbeat(now, true);
    assert.deepEqual(calls, []);
    assert.equal(activeDockerUpdateOperation(), null);
    assert.equal(isDockerCleanupActive(), false);
    scan.mock.restore();

    t.mock.method(manager, "runDanglingPrune", async () => {
        throw new Error("fixture failure");
    });
    await assert.rejects(manager.heartbeat(now, true), /fixture failure/);
    assert.equal(activeDockerUpdateOperation(), null);
    assert.equal(isDockerCleanupActive(), false);
});
