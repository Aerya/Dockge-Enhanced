import assert from "node:assert/strict";
import test from "node:test";
import { tryReserveApplicationData } from "./application-data-operation";
import { BackupManager } from "./watchers/backup-manager";

for (const native of [ "backup", "restore" ] as const) {
    test(`application updates and ${native} exclude each other in both directions`, () => {
        const update = tryReserveApplicationData("update")!;
        assert.ok(update);
        try {
            assert.equal(tryReserveApplicationData(native), null);
        } finally {
            update.release();
            update.release();
        }
        const operation = tryReserveApplicationData(native)!;
        try {
            assert.ok(operation);
            assert.equal(tryReserveApplicationData("update"), null);
        } finally {
            operation.release();
        }
        const next = tryReserveApplicationData("update")!;
        assert.ok(next);
        next.release();
    });
}

interface NativeHarness {
    runBackupUnlocked(): Promise<unknown>;
    getAuthorizedBackupRoots(): Promise<string[]>;
    resticFor(destination: unknown, args: string[]): Promise<string>;
    primaryDest(): unknown;
}

test("native backup admission covers an asynchronous operation and releases on failure", async t => {
    const manager = new BackupManager();
    const internal = manager as unknown as NativeHarness;
    t.mock.method(internal, "runBackupUnlocked", async () => {
        assert.equal(tryReserveApplicationData("update"), null);
        throw new Error("fixture backup failure");
    });
    await assert.rejects(manager.runBackup(), /fixture backup failure/);
    const update = tryReserveApplicationData("update")!;
    assert.ok(update);
    update.release();
});

test("native restore admission is held before asynchronous validation and through file writes", async t => {
    const manager = new BackupManager();
    const internal = manager as unknown as NativeHarness;
    t.mock.method(internal, "getAuthorizedBackupRoots", async () => {
        await Promise.resolve();
        assert.equal(tryReserveApplicationData("update"), null);
        return [ "/tmp/workflow-restore-fixture" ];
    });
    t.mock.method(internal, "primaryDest", () => ({}));
    t.mock.method(internal, "resticFor", async () => {
        assert.equal(tryReserveApplicationData("update"), null);
        return "";
    });
    assert.equal((await manager.restoreFiles("a".repeat(64), [ "/tmp/workflow-restore-fixture/file" ])).restored, 1);
    const update = tryReserveApplicationData("update")!;
    assert.ok(update);
    update.release();
});
