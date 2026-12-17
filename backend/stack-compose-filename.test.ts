import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Stack } from "./stack";
import type { DockgeServer } from "./dockge-server";
import { acceptedComposeFileNames } from "../common/util-common";

test("new filename is validated, persisted and rediscovered without renaming existing stacks", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "dockge-filename-"));
    const previous = process.env.COMPOSE_FILENAME;
    const server = { stacksDir: root,
        config: { dataDir: root } } as DockgeServer;
    const yaml = "services:\n  app:\n    image: busybox:stable\n";
    try {
        delete process.env.COMPOSE_FILENAME;
        await new Stack(server, "default", yaml, "").save(true);
        assert.equal(await fs.readFile(path.join(root, "default", "compose.yaml"), "utf8"), yaml);
        for (const [ index, filename ] of acceptedComposeFileNames.entries()) {
            process.env.COMPOSE_FILENAME = filename;
            const name = `fixture-${index}`;
            await new Stack(server, name, yaml, "VALUE=kept").save(true);
            assert.equal(await fs.readFile(path.join(root, name, filename), "utf8"), yaml);
            assert.equal(await fs.readFile(path.join(root, name, ".env"), "utf8"), "VALUE=kept");
            process.env.COMPOSE_FILENAME = "../forbidden.yaml";
            const restored = new Stack(server, name);
            assert.equal(restored.composeYAML, yaml);
            restored.setComposeContent(yaml + "# saved\n", "VALUE=updated");
            await restored.save(false);
            const revisions = await restored.fileHistory.list();
            assert.equal(revisions.length, 1);
            assert.equal((await restored.fileHistory.get(revisions[0].id)).files[path.join(root, name, filename)], yaml);
            assert.equal(await fs.readFile(path.join(root, name, filename), "utf8"), yaml + "# saved\n");
            assert.equal((await fs.readdir(path.join(root, name))).filter(file => acceptedComposeFileNames.includes(file)).length, 1);
            // Copying/restoring the directory preserves discovery independently of the setting.
            await fs.cp(path.join(root, name), path.join(root, name + "-restored"), { recursive: true });
            assert.equal(new Stack(server, name + "-restored").composeYAML, yaml + "# saved\n");
        }
        for (const filename of [ "../escape.yaml", "/tmp/escape.yaml", "custom.yaml", ".env", "compose.override.yaml", " compose.yaml", "compose.yaml\n" ]) {
            process.env.COMPOSE_FILENAME = filename;
            await assert.rejects(new Stack(server, "invalid", yaml, "").save(true), /COMPOSE_FILENAME/);
            await assert.rejects(fs.stat(path.join(root, "invalid")), { code: "ENOENT" });
        }
        const external = path.join(root, "external");
        await fs.mkdir(external);
        await fs.writeFile(path.join(external, "custom.yaml"), yaml);
        const stack = new Stack(server, "external", undefined, "", false, undefined, external, "external", [ path.join(external, "custom.yaml") ]);
        assert.equal(stack.composeYAML, yaml);
        stack.setComposeContent(yaml + "# external\n", "");
        await stack.save(false);
        assert.equal(await fs.readFile(path.join(external, "custom.yaml"), "utf8"), yaml + "# external\n");
        const externalRevisions = await stack.fileHistory.list();
        assert.equal(externalRevisions.length, 1);
        assert.equal((await stack.fileHistory.get(externalRevisions[0].id)).files[path.join(external, "custom.yaml")], yaml);
    } finally {
        if (previous === undefined) {
            delete process.env.COMPOSE_FILENAME;
        } else {
            process.env.COMPOSE_FILENAME = previous;
        }
        await fs.rm(root, { recursive: true,
            force: true });
    }
});

test("native overrides follow Compose priority, preserve names and keep history before deletion", async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "dockge-override-"));
    t.after(() => fs.rm(root, { recursive: true,
        force: true }));
    const server = { stacksDir: root,
        config: { dataDir: root } } as DockgeServer;
    const yaml = "services:\n  app:\n    image: busybox\n";
    const dir = path.join(root, "demo");
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "compose.yaml"), yaml);
    const names = [ "compose.override.yml", "compose.override.yaml", "docker-compose.override.yml", "docker-compose.override.yaml" ];
    for (const name of names) {
        await fs.writeFile(path.join(dir, name), yaml + "# " + name);
    }
    const deferred = new Stack(server, "../demo", undefined, undefined, true);
    assert.throws(() => deferred.composeOverrideYAML, /Invalid stack name/);
    await fs.symlink(dir, path.join(root, "alias"));
    assert.throws(() => new Stack(server, "alias").composeOverrideFileName, /Invalid stack path/);
    const empty = new Stack(server, "demo");
    empty.setComposeContent(yaml + "# changed", "", "");
    await assert.rejects(empty.save(false), /another override/);
    assert.equal(await fs.readFile(path.join(dir, "compose.yaml"), "utf8"), yaml);
    for (const name of names) {
        const stack = new Stack(server, "demo");
        const file = path.join(dir, name);
        assert.equal(stack.composeOverrideFileName, name);
        assert.equal(stack.composeOverrideYAML, yaml + "# " + name);
        assert.equal(stack.configurationFiles[file], file);
        stack.setComposeContent(yaml, "", yaml + "# updated");
        await stack.save(false);
        assert.equal(await fs.readFile(file, "utf8"), yaml + "# updated");
        const revisions = await stack.fileHistory.list();
        assert.equal((await stack.fileHistory.get(revisions[0].id)).files[file], yaml + "# " + name);
        if (name !== names.at(-1)) {
            await fs.unlink(file);
        } else {
            stack.setComposeContent(yaml, "", "");
            await stack.save(false);
            await assert.rejects(fs.stat(file), { code: "ENOENT" });
            const deleted = (await stack.fileHistory.list())[0];
            await new Stack(server, "demo").restoreConfiguration(deleted.id);
            assert.equal(await fs.readFile(file, "utf8"), yaml + "# updated");
            await fs.unlink(file);
        }
    }
    const fresh = new Stack(server, "demo");
    assert.equal(fresh.composeOverrideFileName, "compose.override.yaml");
    fresh.setComposeContent(yaml, "", yaml);
    await fresh.save(false);
    assert.equal(await fs.readFile(path.join(dir, "compose.override.yaml"), "utf8"), yaml);
    await fs.symlink(path.join(dir, "compose.yaml"), path.join(dir, "compose.override.yml"));
    await assert.rejects(fresh.save(false), /regular file/);
});

test("the shared save and deploy boundary rejects stale overrides before writing any file", async t => {
    const { DockerSocketHandler } = await import("./agent-socket-handlers/docker-socket-handler");
    const handler = new DockerSocketHandler();
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "dockge-draft-"));
    t.after(() => fs.rm(root, { recursive: true,
        force: true }));
    const server = { stacksDir: root,
        config: { dataDir: root },
        externalStacks: { get: async () => null } } as unknown as DockgeServer;
    const yaml = "services: {}\n";
    const dir = path.join(root, "demo");
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "compose.yaml"), yaml);
    await fs.writeFile(path.join(dir, ".env"), "ORIGINAL=yes");
    const active = path.join(dir, "compose.override.yml");
    await fs.writeFile(active, yaml + "# replacement");
    for (const activeOverride of [ "", "compose.override.yaml", "../outside" ]) {
        await assert.rejects(handler.saveStack(server, "demo", yaml + "# draft", "", false, { activeOverride,
            yaml }), /selection changed/);
    }
    assert.equal(await fs.readFile(active, "utf8"), yaml + "# replacement");
    assert.equal(await fs.readFile(path.join(dir, "compose.yaml"), "utf8"), yaml);
    assert.equal(await fs.readFile(path.join(dir, ".env"), "utf8"), "ORIGINAL=yes");
    assert.deepEqual(await new Stack(server, "demo").fileHistory.list(), []);
    await handler.saveStack(server, "demo", yaml, "", false);
    assert.equal(await fs.readFile(active, "utf8"), yaml + "# replacement");
    await handler.saveStack(server, "demo", yaml, "", false, { activeOverride: "compose.override.yml",
        yaml: "" });
    await assert.rejects(fs.stat(active), { code: "ENOENT" });
    await assert.rejects(handler.saveStack(server, "demo", yaml, "", false, { activeOverride: "compose.override.yml",
        yaml }), /selection changed/);
});

test("cold replicas reject alternate overrides before synchronization or activation", async t => {
    const { activateStackReplicaTarget, inspectStackReplicaDrift } = await import("./transfers/stack-replication-target");
    const { assertReplicaOverrides } = await import("./transfers/stack-transfer");
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "dockge-replica-"));
    t.after(() => fs.rm(root, { recursive: true,
        force: true }));
    const dir = path.join(root, "demo");
    await fs.mkdir(dir);
    const server = { stacksDir: root } as DockgeServer;
    await fs.writeFile(path.join(dir, ".dockge-replica.json"), JSON.stringify({ version: 1,
        replicaId: "replica01" }));
    await fs.writeFile(path.join(dir, "compose.override.yaml"), "services: {}");
    await assertReplicaOverrides(dir);
    for (const name of [ "compose.override.yml", "docker-compose.override.yml", "docker-compose.override.yaml" ]) {
        await fs.writeFile(path.join(dir, name), "");
        const drift = await inspectStackReplicaDrift(server, "demo", "replica01");
        assert.ok(drift.drifted);
        assert.match(drift.reason ?? "", /Unexpected replica override/);
        await assert.rejects(activateStackReplicaTarget(server, {} as never, "demo", "replica01"), /Unexpected replica override/);
        await fs.unlink(path.join(dir, name));
    }
});
