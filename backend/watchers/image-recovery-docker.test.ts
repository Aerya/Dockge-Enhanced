import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { rolloutTransport } from "../service-rollout";
import { captureServiceImageTargets, recreateAndVerify, resolveServiceImageTargets } from "./image-update-verification";

test("Docker: recover a real Created replacement, preserve a stopped sibling and a later operator stop", {
    skip: process.env.DOCKGE_RECOVERY_DOCKER_TEST !== "1",
    timeout: 180_000,
}, async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "dockge-recovery-"));
    const { compose, docker } = rolloutTransport([ "compose", "-p", path.basename(dir).toLowerCase() ], dir);
    const service = { image: "busybox:stable",
        pull_policy: "never",
        network_mode: "none",
        command: [ "sleep", "180" ],
        stop_grace_period: "1s",
        healthcheck: { test: [ "CMD", "true" ],
            interval: "1s" } };
    const running = async () => (await compose([ "ps", "--status", "running", "--services" ], 15000)).trim();
    try {
        await writeFile(path.join(dir, "compose.yaml"), JSON.stringify({ services: { app: service,
            sibling: service } }));
        await compose([ "up", "-d", "--no-start" ], 30000);
        await compose([ "start", "app" ], 30000);
        const targets = await captureServiceImageTargets(compose, docker, [ "app" ]);
        await resolveServiceImageTargets(targets, docker);
        const original = await compose([ "ps", "-q", "app" ], 15000);
        await recreateAndVerify(targets, async (args, timeout) => {
            if (args[0] !== "up") {
                return compose(args, timeout);
            }
            await compose([ ...args, "--no-start" ], timeout);
            throw new Error("Injected interruption after Compose creation");
        }, docker, () => true);
        assert.equal(await running(), "app");
        assert.notEqual(await compose([ "ps", "-q", "app" ], 15000), original);
        await recreateAndVerify(targets, compose, docker, () => true);
        await compose([ "stop", "app" ], 30000);
        await assert.rejects(recreateAndVerify(targets, compose, docker, () => true), /stopped before/);
        assert.equal(await running(), "");
    } finally {
        await compose([ "down", "-t", "1" ], 30000);
        await rm(dir, { recursive: true });
    }
});
