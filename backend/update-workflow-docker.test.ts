/** Disposable containers only; enable explicitly on a Docker-capable test runner. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { rolloutTransport } from "./service-rollout";
import { parseUpdateWorkflow, runUpdateWorkflow, workflowJournalPath, type WorkflowModel } from "./update-workflow";

test("real Docker workflow recreates the group and preserves maintenance on failure", {
    skip: process.env.DOCKGE_WORKFLOW_DOCKER_TEST !== "1",
    timeout: 180_000,
}, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "dockge-workflow-docker-"));
    const project = path.basename(directory).toLowerCase();
    const file = path.join(directory, "compose.json");
    const transport = rolloutTransport([ "compose", "--project-name", project, "-f", file ], directory);
    const hook = (service: string, command: string) => ({ service,
        command: [ "sh", "-ec", command ],
        timeoutSeconds: 10 });
    const service = { image: process.env.DOCKGE_WORKFLOW_TEST_IMAGE || "busybox:stable",
        command: [ "sleep", "3600" ],
        network_mode: "none",
        volumes: [ "state:/state" ] };
    const config = { services: { app: service,
        cron: service },
    volumes: { state: {} },
    "x-dockge-update": { version: 1,
        services: [ "app", "cron" ],
        stop: [ "cron" ],
        before: [ hook("app", "test -n \"$$DOCKGE_UPDATE_ID\"; touch /state/maintenance; echo before >> /state/events") ],
        readiness: { app: hook("app", "test -f /state/maintenance; echo app-ready >> /state/events"),
            cron: hook("cron", "test -f /state/maintenance; echo cron-ready >> /state/events") },
        after: [ hook("app", "rm /state/maintenance; echo after >> /state/events") ] } };
    const resolve = async () => JSON.parse(await transport.compose([ "config", "--format", "json" ], 30_000)) as WorkflowModel;
    const ids = async () => (await transport.compose([ "ps", "-q" ], 15_000)).trim().split(/\s+/).sort();
    const journal = workflowJournalPath(directory, directory);
    try {
        await writeFile(file, JSON.stringify(config));
        await transport.compose([ "up", "-d" ], 90_000);
        const original = await ids();
        const model = await resolve();
        await runUpdateWorkflow({ ...transport,
            model,
            workflow: parseUpdateWorkflow(model)!,
            journal });
        const updated = await ids();
        assert.equal(updated.length, 2);
        assert.ok(updated.every(id => !original.includes(id)));
        const events = await transport.compose([ "exec", "-T", "app", "cat", "/state/events" ], 15_000);
        assert.equal(events, "before\napp-ready\ncron-ready\nafter\n");
        assert.equal(JSON.parse(await readFile(journal, "utf8")).state, "completed");
        const images = JSON.parse(await transport.docker([ "inspect", ...updated ], 15_000)) as { Image: string }[];
        assert.equal(images[0].Image, images[1].Image, "shared tag resolves to one immutable image");

        config["x-dockge-update"].before = [ hook("app", "touch /state/maintenance; exit 19") ];
        await writeFile(file, JSON.stringify(config));
        const failing = await resolve();
        await assert.rejects(runUpdateWorkflow({ ...transport,
            model: failing,
            workflow: parseUpdateWorkflow(failing)!,
            journal }), /failed during before/);
        assert.deepEqual(await ids(), updated, "failed prerequisite must not recreate containers");
        await transport.compose([ "exec", "-T", "app", "test", "-f", "/state/maintenance" ], 15_000);
        assert.equal(JSON.parse(await readFile(journal, "utf8")).state, "failed");
        await assert.rejects(runUpdateWorkflow({ ...transport,
            model: failing,
            workflow: parseUpdateWorkflow(failing)!,
            journal }), /failed or was interrupted/);
    } finally {
        // Scope teardown to the unique project; never touch existing stacks or images.
        try {
            await transport.compose([ "down", "--volumes", "--remove-orphans" ], 30_000);
        } finally {
            await rm(directory, { recursive: true,
                force: true });
        }
    }
});
