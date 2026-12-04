import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Exercise the real watcher and safe deletion path against a stateful Docker fixture.
test("manual rollback deletion removes the image and preserves independent protections", async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dockge-rollback-removal-"));
    const env = { ...process.env };
    const scenarioPath = path.join(directory, "scenario.json");
    const callsPath = path.join(directory, "calls.jsonl");
    fs.copyFileSync("backend/test-fixtures/docker-prune-fixture.cjs", path.join(directory, "docker"));
    fs.chmodSync(path.join(directory, "docker"), 0o755);
    process.env.PATH = `${directory}${path.delimiter}${process.env.PATH}`;
    process.env.DOCKGE_DATA_DIR = directory;
    process.env.DOCKGE_PRUNE_FIXTURE_LOG = callsPath;
    process.env.DOCKGE_PRUNE_FIXTURE_SCENARIO = scenarioPath;
    t.after(() => {
        process.env = env;
        fs.rmSync(directory, { recursive: true,
            force: true });
    });
    const { ImageWatcher, rollbackStore } = await import("./watchers/image-watcher");
    const { AutoPruneManager, rollbackTagFromKey } = await import("./watchers/auto-prune-manager");
    const { DockerCleanupManager } = await import("./docker-prune-service");
    const { PostUpdateCleanupQueue } = await import("./post-update-cleanup");
    const { Settings } = await import("./settings");
    const { activeDockerUpdateOperation } = await import("./self-update/operation-coordinator");
    const { isDockerCleanupActive } = await import("./docker-operation-state");
    t.mock.method(Settings, "get", async () => undefined);
    const manager = AutoPruneManager.getInstance();
    const unified = DockerCleanupManager.getInstance();
    const unifiedSettings = unified.getSettings();
    const imageId = `sha256:${"a".repeat(64)}`;
    const entry = { key: "fixture::app",
        image: "fixture/app:latest",
        stack: "fixture",
        composePath: "/unused/compose.yaml",
        service: "app",
        oldImageId: imageId,
        updatedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86400000).toISOString() };
    const tag = rollbackTagFromKey(entry.key);
    const recoveryDir = path.join(directory, "self-update/recovery");
    fs.mkdirSync(recoveryDir, { recursive: true });
    const registry = path.join(directory, "rollback-registry.json");
    for (const kind of [ "own-retention", "cleanup-disabled", "absent", "used", "other-rollback", "other-retention", "recovery", "excluded", "docker-error" ]) {
        await t.test(kind, async () => {
            fs.writeFileSync(callsPath, "");
            fs.rmSync(path.join(directory, "post-update-cleanup.json"), { force: true });
            fs.rmSync(path.join(recoveryDir, `${"b".repeat(32)}.json`), { force: true });
            rollbackStore.clear();
            rollbackStore.set(entry.key, entry);
            if (kind === "other-rollback") {
                rollbackStore.set("other::app", { ...entry,
                    key: "other::app",
                    stack: "other" });
            }
            fs.writeFileSync(registry, JSON.stringify([ ...rollbackStore.values() ]));
            const queue = new PostUpdateCleanupQueue(directory, async () => ({ outcome: "removed" }));
            queue.enqueue({ stack: kind === "other-retention" ? "other" : entry.stack,
                service: entry.service,
                imageId,
                references: [ entry.image ] }, { cleanup: kind !== "cleanup-disabled",
                rollback: true }, Date.now());
            if (kind === "recovery") {
                fs.writeFileSync(path.join(recoveryDir, `${"b".repeat(32)}.json`), JSON.stringify({ previousImageId: imageId }));
            }
            t.mock.method(unified, "getSettings", () => ({ ...unifiedSettings,
                exclusions: { images: kind === "excluded" ? [ entry.image ] : [] } }));
            fs.writeFileSync(scenarioPath, JSON.stringify({ rows: kind === "absent" ? [] : [{
                ID: imageId,
                Repository: tag.split(":")[0],
                Tag: "keep",
                InspectRepoTags: [ tag, `dockge-retained-${imageId.slice(7)}:keep` ],
            }],
            containers: kind === "used" ? [{ Id: "stopped-container",
                Image: imageId,
                State: { Status: "exited" } }] : [],
            rmiErrors: kind === "docker-error" ? { [tag]: "permission denied" } : {} }));
            const watcher = new ImageWatcher(directory);
            if ([ "own-retention", "cleanup-disabled", "absent" ].includes(kind)) {
                await watcher.deleteRollbackEntry(entry.key);
                assert.equal(rollbackStore.has(entry.key), false);
                assert.deepEqual(JSON.parse(fs.readFileSync(registry, "utf8")), []);
                assert.equal(await manager.assertImageRemovalAllowed(imageId), null);
            } else {
                await assert.rejects(watcher.deleteRollbackEntry(entry.key));
                assert.equal(rollbackStore.has(entry.key), true);
                assert.ok(JSON.parse(fs.readFileSync(registry, "utf8")).some((value: { key: string }) => value.key === entry.key));
                if (kind !== "docker-error") {
                    const commands = fs.readFileSync(callsPath, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
                    assert.equal(commands.some(command => command[0] === "rmi"), false);
                }
            }
            assert.equal(activeDockerUpdateOperation(), null);
            assert.equal(isDockerCleanupActive(), false);
        });
    }
});
