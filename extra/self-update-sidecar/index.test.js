"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dockge-sidecar-test-"));
process.env.SELF_UPDATE_STATE_DIR = root;
process.env.SELF_UPDATE_HOST_STATE_DIR = root;
const sidecar = require("./index.js");
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

function clock() {
    let value = 0;
    return { now: () => value, sleep: ms => { value += ms; } };
}

test("sidecar preserves backup provider and skipped steps across replacement", () => {
    const statusPath = path.join(root, "status.json");
    fs.writeFileSync(statusPath, JSON.stringify({
        id: "backup-policy", state: "updating", stage: "prepare-updater",
        stageHistory: [
            { stage: "preparing", backupProvider: "external", startedAt: "2026-10-29T00:00:00Z", finishedAt: "2026-10-29T00:00:01Z" },
            { stage: "backup", skipped: true, startedAt: "2026-10-29T00:00:01Z", finishedAt: "2026-10-29T00:00:01Z" },
            { stage: "prepare-updater", startedAt: "2026-10-29T00:00:01Z" },
        ],
    }));
    sidecar.writeStatus("waiting-health", "checking", false, { id: "backup-policy" }, "health-check");
    sidecar.writeStatus("succeeded", "ready", false, { id: "backup-policy" }, "health-check");
    const status = JSON.parse(fs.readFileSync(statusPath, "utf8"));
    assert.equal(status.stageHistory[0].backupProvider, "external");
    assert.equal(status.stageHistory[1].skipped, true);
    assert.equal(status.notificationPending, true);
    fs.rmSync(statusPath);
});

test("a healthy container must remain healthy for the stability period", () => {
    const time = clock();
    const docker = args => args[1] === "inspect" ? JSON.stringify({ State: { Running: true, Status: "running", Health: { Status: "healthy" } } }) : "";
    assert.equal(sidecar.waitReady("dockge", { ...time, docker, stableMs: 4_000, timeoutMs: 10_000, pollMs: 1_000 }), true);
});

test("without a healthcheck the application status endpoint is required", () => {
    const time = clock();
    const calls = [];
    const docker = args => { calls.push(args); return args[1] === "inspect" ? JSON.stringify({ State: { Running: true, Status: "running" } }) : "ok"; };
    assert.equal(sidecar.waitReady("dockge", { ...time, docker, stableMs: 2_000, timeoutMs: 8_000, pollMs: 1_000 }), true);
    assert.ok(calls.some(args => args.join(" ").includes("wget -qO- http://127.0.0.1:5001/status")));
});

test("a container that starts and then crashes fails readiness", () => {
    const time = clock(); let inspections = 0;
    const docker = args => {
        if (args[1] !== "inspect") return "ok";
        inspections += 1;
        return JSON.stringify({ State: inspections < 3 ? { Running: true, Status: "running" } : { Running: false, Status: "exited" } });
    };
    assert.equal(sidecar.waitReady("dockge", { ...time, docker, stableMs: 5_000, timeoutMs: 10_000, pollMs: 1_000 }), false);
});

test("a running process with an unavailable status endpoint is rejected", () => {
    const time = clock();
    const docker = args => { if (args[1] === "inspect") return JSON.stringify({ State: { Running: true, Status: "running" } }); throw new Error("not ready"); };
    assert.equal(sidecar.waitReady("dockge", { ...time, docker, stableMs: 2_000, timeoutMs: 4_000, pollMs: 1_000 }), false);
});

test("Docker API fallback pulls the immutable GHCR target before container creation", () => {
    process.env.SELF_UPDATE_ALLOW_TEST_IMAGES = "";
    const image = `ghcr.io/aerya/dockge-enhanced@sha256:${"a".repeat(64)}`;
    const calls = [];
    sidecar.ensureTargetImage(image, {
        docker: (args, options) => {
            calls.push({ args, options });
            return "";
        },
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].args, [ "image", "pull", image ]);
    assert.equal(calls[0].options.timeout, 600_000);
});

test("test images do not trigger a registry pull", () => {
    process.env.SELF_UPDATE_ALLOW_TEST_IMAGES = "dockge-enhanced:test-v2";
    let called = false;
    sidecar.ensureTargetImage("dockge-enhanced:test-v2", {
        docker: () => { called = true; return ""; },
    });
    assert.equal(called, false);
});

test("Compose keeps the original absolute project directory and relative bind semantics", () => {
    const work = path.join(root, "relative-bind"); fs.mkdirSync(work, { recursive: true });
    const composeFile = path.join(work, "compose.yaml"); fs.writeFileSync(composeFile, "services:\n  dockge:\n    volumes:\n      - ./data:/app/data\n");
    process.env.SELF_UPDATE_COMPOSE_DIR = work;
    process.env.SELF_UPDATE_ALLOW_TEST_IMAGES = "dockge-enhanced:test-v2";
    const calls = [];
    sidecar.composeUpdate({ id: "a".repeat(32), compose: { workingDir: work, configFiles: [ composeFile ], project: "test", service: "dockge" } }, "dockge-enhanced:test-v2", { docker: args => { calls.push(args); return ""; } });
    const up = calls.find(args => args.includes("up"));
    assert.deepEqual(up.slice(0, 4), [ "compose", "--project-directory", work, "-p" ]);
    assert.ok(up.includes(composeFile));
    assert.equal(up.includes("/compose"), false);
});

function signedPlan(overrides = {}) {
    const id = crypto.randomBytes(16).toString("hex");
    const plan = { version: 1, id, issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(), targetContainerId: "container-id", targetContainerName: "dockge-test", targetImage: "dockge-enhanced:test-v2", previousImage: "dockge-enhanced:test-v1", previousImageId: `sha256:${"1".repeat(64)}`, allowedRepository: "aerya/dockge-enhanced", recoveryFile: `${id}.json`, ...overrides };
    process.env.SELF_UPDATE_TARGET_CONTAINER_ID = plan.targetContainerId;
    process.env.SELF_UPDATE_TARGET_CONTAINER_NAME = plan.targetContainerName;
    const secret = Buffer.alloc(32, 7); fs.writeFileSync(path.join(root, "plan.key"), secret);
    const planPath = path.join(root, `${id}.json`);
    fs.writeFileSync(planPath, JSON.stringify({ plan, signature: crypto.createHmac("sha256", secret).update(JSON.stringify(plan)).digest("hex") }));
    return { plan, planPath };
}

test("expired plans and mismatched repositories are rejected and valid plans cannot be replayed", () => {
    process.env.SELF_UPDATE_ALLOW_TEST_IMAGES = "";
    process.env.SELF_UPDATE_ALLOWED_REPOSITORY = "aerya/dockge-enhanced";
    const expired = signedPlan({ targetImage: `ghcr.io/aerya/dockge-enhanced@sha256:${"a".repeat(64)}`, expiresAt: new Date(Date.now() - 1).toISOString() });
    assert.throws(() => sidecar.readAndClaimPlan(expired.planPath), /expired/);
    const foreign = signedPlan({ targetImage: `ghcr.io/foreign/dockge-enhanced@sha256:${"b".repeat(64)}` });
    assert.throws(() => sidecar.readAndClaimPlan(foreign.planPath), /repository/);
    const otherContainer = signedPlan({ targetImage: `ghcr.io/aerya/dockge-enhanced@sha256:${"d".repeat(64)}` });
    process.env.SELF_UPDATE_TARGET_CONTAINER_NAME = "another-container";
    assert.throws(() => sidecar.readAndClaimPlan(otherContainer.planPath), /authorized container/);
    const valid = signedPlan({ targetImage: `ghcr.io/aerya/dockge-enhanced@sha256:${"c".repeat(64)}` });
    sidecar.readAndClaimPlan(valid.planPath);
    assert.throws(() => sidecar.readAndClaimPlan(valid.planPath), /ENOENT/);
});

test("failed readiness rolls back and persists a deduplicatable terminal result", async () => {
    process.env.SELF_UPDATE_ALLOW_TEST_IMAGES = "dockge-enhanced:test-v2";
    const work = path.join(root, "rollback"); fs.mkdirSync(work, { recursive: true });
    const composeFile = path.join(work, "compose.yaml"); fs.writeFileSync(composeFile, "services:\n  dockge:\n    image: dockge-enhanced:test-v1\n");
    process.env.SELF_UPDATE_COMPOSE_DIR = work;
    const { plan, planPath } = signedPlan({ compose: { workingDir: work, configFiles: [ composeFile ], project: "test", service: "dockge" } });
    fs.mkdirSync(path.join(root, "recovery"), { recursive: true });
    fs.writeFileSync(path.join(root, "recovery", plan.recoveryFile), JSON.stringify({ id: plan.id, targetContainerId: plan.targetContainerId, targetContainerName: plan.targetContainerName, previousImage: plan.previousImage, previousImageId: plan.previousImageId, config: {}, hostConfig: {}, endpointsConfig: {} }));
    let phase = "old"; const time = clock();
    const docker = args => {
        if (args[1] === "inspect") return JSON.stringify({ Id: "container-id", Name: "/dockge-test", Config: { Image: phase === "new" ? "dockge-enhanced:test-v2" : "dockge-enhanced:test-v1" }, State: { Running: true, Status: "running" } });
        if (args.includes("up")) { phase = phase === "old" ? "new" : "old"; return ""; }
        if (args.includes("wget")) { if (phase === "new") throw new Error("not ready"); return "ok"; }
        return "";
    };
    const result = await sidecar.run({ planPath, docker, ...time, stableMs: 2_000, timeoutMs: 4_000, pollMs: 1_000 });
    assert.equal(result, "rolled-back");
    const status = JSON.parse(fs.readFileSync(path.join(root, "status.json")));
    assert.equal(status.state, "rolled-back"); assert.equal(status.notificationPending, true); assert.equal(status.rollbackAttempted, true);
    assert.equal(fs.existsSync(`${planPath}.claimed`), false);
    assert.equal(fs.existsSync(path.join(root, `${plan.id}.override.yaml`)), true);
});

test("a Compose creation failure restores the previous image without inspecting a missing replacement", async () => {
    process.env.SELF_UPDATE_ALLOW_TEST_IMAGES = "dockge-enhanced:test-v2";
    const work = path.join(root, "missing-replacement"); fs.mkdirSync(work, { recursive: true });
    const composeFile = path.join(work, "compose.yaml"); fs.writeFileSync(composeFile, "services:\n  dockge:\n    image: dockge-enhanced:test-v1\n");
    process.env.SELF_UPDATE_COMPOSE_DIR = work;
    const { plan, planPath } = signedPlan({ compose: { workingDir: work, configFiles: [ composeFile ], project: "test", service: "dockge" } });
    fs.mkdirSync(path.join(root, "recovery"), { recursive: true });
    fs.writeFileSync(path.join(root, "recovery", plan.recoveryFile), JSON.stringify({ id: plan.id, targetContainerId: plan.targetContainerId, targetContainerName: plan.targetContainerName, previousImage: plan.previousImage, previousImageId: plan.previousImageId, config: {}, hostConfig: {}, endpointsConfig: {} }));
    let upCalls = 0; const time = clock();
    const docker = args => {
        if (args[1] === "inspect") return JSON.stringify({ Id: "container-id", Name: "/dockge-test", Config: { Image: "dockge-enhanced:test-v1" }, State: { Running: true, Status: "running" } });
        if (args.includes("up")) { upCalls += 1; if (upCalls === 1) throw new Error("replacement creation failed"); return ""; }
        if (args.includes("wget")) return "ok";
        return "";
    };
    const result = await sidecar.run({ planPath, docker, ...time, stableMs: 2_000, timeoutMs: 4_000, pollMs: 1_000 });
    assert.equal(result, "rolled-back");
    assert.equal(upCalls, 2);
    const status = JSON.parse(fs.readFileSync(path.join(root, "status.json")));
    assert.equal(status.state, "rolled-back");
});

test("Compose rollback failure falls back to the signed recovery snapshot when the target container no longer exists", async () => {
    process.env.SELF_UPDATE_ALLOW_TEST_IMAGES = "dockge-enhanced:test-v2";
    const work = path.join(root, "snapshot-fallback"); fs.mkdirSync(work, { recursive: true });
    const composeFile = path.join(work, "compose.yaml"); fs.writeFileSync(composeFile, "services:\n  dockge:\n    image: dockge-enhanced:test-v1\n");
    process.env.SELF_UPDATE_COMPOSE_DIR = work;
    const { plan, planPath } = signedPlan({ compose: { workingDir: work, configFiles: [ composeFile ], project: "test", service: "dockge" } });
    fs.mkdirSync(path.join(root, "recovery"), { recursive: true });
    fs.writeFileSync(path.join(root, "recovery", plan.recoveryFile), JSON.stringify({ id: plan.id, targetContainerId: plan.targetContainerId, targetContainerName: plan.targetContainerName, previousImage: plan.previousImage, previousImageId: plan.previousImageId, config: {}, hostConfig: {}, endpointsConfig: {} }));
    const time = clock(); let initialInspect = true; let recovered = false; const apiCalls = [];
    const docker = args => {
        if (args[1] === "inspect") {
            if (initialInspect) { initialInspect = false; return JSON.stringify({ Id: "container-id", Name: "/dockge-test", Config: { Image: "dockge-enhanced:test-v1" }, State: { Running: true, Status: "running" } }); }
            if (!recovered) throw new Error("No such container: dockge-test");
            return JSON.stringify({ Id: "recovered-id", Name: "/dockge-test", Config: { Image: plan.previousImageId }, State: { Running: true, Status: "running" } });
        }
        if (args.includes("up")) throw new Error("compose create failed");
        if (args.includes("wget")) return "ok";
        return "";
    };
    const dockerApi = async (method, requestPath) => {
        apiCalls.push([ method, requestPath ]);
        if (method === "POST" && requestPath.startsWith("/containers/create")) { recovered = true; return JSON.stringify({ Id: "recovered-id" }); }
        return "";
    };
    const result = await sidecar.run({ planPath, docker, dockerApi, ...time, stableMs: 2_000, timeoutMs: 4_000, pollMs: 1_000 });
    assert.equal(result, "rolled-back");
    assert.ok(apiCalls.some(([ method, requestPath ]) => method === "POST" && requestPath.startsWith("/containers/create?name=dockge-test")));
    const status = JSON.parse(fs.readFileSync(path.join(root, "status.json")));
    assert.match(status.message, /restored from the recovery snapshot/);
});

test("snapshot recovery tolerates an already deleted container and removes any replacement by name", async () => {
    const calls = [];
    const recovery = { targetContainerName: "dockge-test", config: {}, hostConfig: {}, endpointsConfig: {} };
    const dockerApi = async (method, requestPath, body, options = {}) => {
        calls.push({ method, requestPath, options });
        if (method === "POST" && requestPath.startsWith("/containers/create")) return JSON.stringify({ Id: "restored-id" });
        return "";
    };
    await sidecar.snapshotCreate(recovery, null, `sha256:${"2".repeat(64)}`, { dockerApi });
    assert.ok(calls.some(call => call.requestPath === "/containers/dockge-test/stop?t=30" && call.options.allow404 === true));
    assert.ok(calls.some(call => call.requestPath === "/containers/dockge-test?force=1" && call.options.allow404 === true));
    assert.ok(calls.some(call => call.requestPath === "/containers/create?name=dockge-test"));
});

test("self-update stages survive the sidecar handoff and keep per-stage timings", () => {
    const statusPath = path.join(root, "status.json");
    fs.rmSync(statusPath, { force: true });
    const startedAt = "2026-10-06T05:00:00.000Z";
    fs.writeFileSync(statusPath, JSON.stringify({
        id: "a".repeat(32),
        state: "updating",
        message: "Updater sidecar launching",
        startedAt,
        finishedAt: null,
        targetImage: "dockge-enhanced:test-v2",
        rollbackAttempted: false,
        stage: "prepare-updater",
        stageStartedAt: "2026-10-06T05:00:10.000Z",
        stageHistory: [{ stage: "prepare-updater", startedAt: "2026-10-06T05:00:10.000Z", finishedAt: null }],
    }));
    const plan = { id: "a".repeat(32), issuedAt: "2026-10-06T05:00:20.000Z", targetImage: "dockge-enhanced:test-v2" };

    sidecar.writeStatus("updating", "Downloading target image", false, plan, "pull-target");
    sidecar.writeStatus("waiting-health", "Waiting for readiness", false, plan, "health-check");
    sidecar.writeStatus("succeeded", "Ready", false, plan, "health-check");

    const status = JSON.parse(fs.readFileSync(statusPath, "utf8"));
    assert.equal(status.startedAt, startedAt);
    assert.equal(status.stage, "health-check");
    assert.equal(status.stageHistory.length, 3);
    assert.ok(status.stageHistory[0].finishedAt);
    assert.ok(status.stageHistory[1].finishedAt);
    assert.ok(status.stageHistory[2].finishedAt);
});

test("Compose reports target download before container replacement", () => {
    const work = path.join(root, "staged-compose");
    fs.mkdirSync(work, { recursive: true });
    const composeFile = path.join(work, "compose.yaml");
    fs.writeFileSync(composeFile, "services:\n  dockge:\n    image: ghcr.io/aerya/dockge-enhanced:latest\n");
    process.env.SELF_UPDATE_COMPOSE_DIR = work;
    process.env.SELF_UPDATE_ALLOW_TEST_IMAGES = "";
    const stages = [];
    const calls = [];
    sidecar.composeUpdate({
        id: "b".repeat(32),
        compose: { workingDir: work, configFiles: [ composeFile ], project: "test", service: "dockge" },
    }, `ghcr.io/aerya/dockge-enhanced@sha256:${"a".repeat(64)}`, {
        docker: args => { calls.push(args); return ""; },
        onStage: stage => stages.push(stage),
    });
    assert.deepEqual(stages, [ "pull-target", "replace-container" ]);
    assert.ok(calls.some(args => args.includes("pull")));
    assert.ok(calls.some(args => args.includes("up")));
});


test("Compose override points to a durable host-visible path", () => {
    const work = path.join(root, "durable-compose");
    fs.mkdirSync(work, { recursive: true });
    const composeFile = path.join(work, "compose.yaml");
    fs.writeFileSync(composeFile, "services:\n  dockge:\n    image: example:test\n");
    process.env.SELF_UPDATE_COMPOSE_DIR = work;
    const id = "d".repeat(32);
    const calls = [];
    const override = sidecar.composeUpdate({
        id,
        compose: { workingDir: work, configFiles: [ composeFile ], project: "test", service: "dockge" },
    }, "dockge-enhanced:test-v2", { docker: args => { calls.push(args); return ""; } });
    const args = calls.find(args => args.includes("up"));
    assert.ok(args);
    assert.ok(args.includes(path.join(root, `${id}.override.yaml`)));
    assert.equal(fs.existsSync(override), true);
});

test("Compose removes only matching unfinished replacements before recreation", () => {
    const work = path.join(root, "pending-replacement");
    fs.mkdirSync(work, { recursive: true });
    const composeFile = path.join(work, "compose.yaml");
    fs.writeFileSync(composeFile, "services:\n  dockge:\n    image: example:test\n");
    process.env.SELF_UPDATE_COMPOSE_DIR = work;
    const plan = { id: "e".repeat(32), targetContainerId: "original", targetContainerName: "dockge-test",
        compose: { workingDir: work, configFiles: [ composeFile ], project: "test", service: "dockge" } };
    const candidate = (id, changes = {}) => ({ Id: id, Name: "/123456abcdef_dockge-test",
        State: { Status: "created", Running: false }, Config: { Labels: {
            "com.docker.compose.project": "test", "com.docker.compose.service": "dockge",
            "com.docker.compose.replace": "dockge-test", "com.docker.compose.oneoff": "False",
        } }, ...changes });
    const containers = {
        stale: candidate("stale"),
        original: candidate("original"),
        canonical: candidate("canonical", { Name: "/dockge-test" }),
        running: candidate("running", { State: { Status: "running", Running: true } }),
        stopped: candidate("stopped", { State: { Status: "exited", Running: false } }),
        foreignName: candidate("foreignName", { Name: "/123456abcdef_other" }),
        unrelated: candidate("unrelated", { Config: { Labels: {} } }),
        foreignProject: candidate("foreignProject"),
        foreignService: candidate("foreignService"),
        foreignReplacement: candidate("foreignReplacement"),
        oneoff: candidate("oneoff"),
    };
    containers.foreignProject.Config.Labels["com.docker.compose.project"] = "other";
    containers.foreignService.Config.Labels["com.docker.compose.service"] = "other";
    containers.foreignReplacement.Config.Labels["com.docker.compose.replace"] = "other";
    containers.oneoff.Config.Labels["com.docker.compose.oneoff"] = "True";
    const calls = [];
    sidecar.composeUpdate(plan, "dockge-enhanced:test-v2", { docker: args => {
        calls.push(args);
        if (args[1] === "ls") return Object.keys(containers).join("\n");
        if (args[1] === "inspect") return JSON.stringify(containers[args[2]]);
        if (args.includes("up")) assert.ok(calls.some(call => call[1] === "rm"));
        return "";
    } });
    assert.deepEqual(calls.filter(args => args[1] === "rm"), [[ "container", "rm", "stale" ]]);
});

test("failure to remove a pending replacement aborts Compose recreation", () => {
    const plan = { targetContainerId: "original", targetContainerName: "dockge-test", compose: { project: "test", service: "dockge" } };
    assert.throws(() => sidecar.removePendingComposeReplacements(plan, { docker: args => {
        if (args[1] === "ls") return "stale";
        if (args[1] === "inspect") return JSON.stringify({ Id: "stale", Name: "/123456abcdef_dockge-test", State: { Status: "created" }, Config: { Labels: {
            "com.docker.compose.project": "test", "com.docker.compose.service": "dockge", "com.docker.compose.replace": "dockge-test", "com.docker.compose.oneoff": "False",
        } } });
        throw new Error("container is now running");
    } }), /now running/);
});

test("snapshot recovery accepts Docker HTTP 304 only for an already stopped container", async () => {
    const http = require("node:http");
    const previousHost = process.env.DOCKER_HOST;
    const previousTls = process.env.DOCKER_TLS_VERIFY;
    const requests = [];
    let stopStatus = 304;
    const server = http.createServer((req, res) => {
        requests.push(`${req.method} ${req.url}`);
        req.resume();
        req.on("end", () => {
            if (req.url.includes("/stop?")) { res.writeHead(stopStatus); res.end(); }
            else if (req.url.startsWith("/containers/create")) { res.writeHead(201); res.end(JSON.stringify({ Id: "restored" })); }
            else { res.writeHead(204); res.end(); }
        });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    process.env.DOCKER_HOST = `tcp://127.0.0.1:${server.address().port}`;
    delete process.env.DOCKER_TLS_VERIFY;
    try {
        const recovery = { targetContainerName: "dockge-test", config: {}, hostConfig: {} };
        await sidecar.snapshotCreate(recovery, null, "sha256:previous");
        assert.deepEqual(requests, [ "POST /containers/dockge-test/stop?t=30", "DELETE /containers/dockge-test?force=1", "POST /containers/create?name=dockge-test", "POST /containers/restored/start" ]);
        await assert.rejects(sidecar.dockerApi("POST", "/containers/dockge-test/stop?t=30"), /304/);
        stopStatus = 500;
        requests.length = 0;
        await assert.rejects(sidecar.snapshotCreate(recovery, null, "sha256:previous"), /500/);
        assert.equal(requests.length, 1);
    } finally {
        if (previousHost === undefined) delete process.env.DOCKER_HOST; else process.env.DOCKER_HOST = previousHost;
        if (previousTls === undefined) delete process.env.DOCKER_TLS_VERIFY; else process.env.DOCKER_TLS_VERIFY = previousTls;
        await new Promise(resolve => server.close(resolve));
    }
});

test("Synology Compose updates and rollbacks replace the complete logging mapping", () => {
    const work = path.join(root, "synology"); fs.mkdirSync(work, { recursive: true });
    const file = path.join(work, "compose.yml"); fs.writeFileSync(file, "services: {}\n");
    process.env.SELF_UPDATE_COMPOSE_DIR = work;
    const plan = { id: "e".repeat(32), synologyCompatibility: true, compose: { workingDir: work, configFiles: [file], project: "test", service: "dockge" } };
    for (const image of [ "dockge-enhanced:test-v2", `sha256:${"a".repeat(64)}` ]) {
        const override = sidecar.composeUpdate(plan, image, { docker: () => "" });
        const text = fs.readFileSync(override, "utf8");
        assert.match(text, /logging: !override\n      driver: json-file/);
        assert.match(text, /max-size: "10m"/);
        assert.match(text, /max-file: "3"/);
        assert.ok(text.includes(JSON.stringify(image)));
    }
});

test("Synology snapshot recovery changes only logging and never mutates the snapshot", async () => {
    const recovery = { targetContainerName: "dockge", config: { Env: ["TEST=yes"] }, hostConfig: { LogConfig: { Type: "db", Config: { custom: "old" } }, Binds: ["/host:/data"], Memory: 123 }, endpointsConfig: { test: {} } };
    for (const enabled of [false, true]) {
        let create;
        await sidecar.snapshotCreate(recovery, null, "sha256:old", { synologyCompatibility: enabled, dockerApi: async (method, url, body) => {
            if (url.startsWith("/containers/create")) { create = JSON.parse(body); return JSON.stringify({ Id: "new" }); }
            return "";
        } });
        assert.deepEqual(create.HostConfig.LogConfig, enabled ? { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } } : recovery.hostConfig.LogConfig);
        assert.deepEqual(create.HostConfig.Binds, recovery.hostConfig.Binds);
        assert.equal(create.HostConfig.Memory, 123);
        assert.deepEqual(create.NetworkingConfig.EndpointsConfig, recovery.endpointsConfig);
        assert.equal(recovery.hostConfig.LogConfig.Type, "db");
    }
});

test("Docker API deadline aborts a daemon that never completes its response", async () => {
    const http = require("node:http");
    const oldHost = process.env.DOCKER_HOST;
    const oldTls = process.env.DOCKER_TLS_VERIFY;
    const server = http.createServer((req, res) => { res.writeHead(200); res.write("partial"); });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    process.env.DOCKER_HOST = `tcp://127.0.0.1:${server.address().port}`;
    delete process.env.DOCKER_TLS_VERIFY;
    try {
        await assert.rejects(sidecar.dockerApi("GET", "/blocked", undefined, { timeoutMs: 40 }), /timed out|aborted/);
    } finally {
        if (oldHost === undefined) delete process.env.DOCKER_HOST; else process.env.DOCKER_HOST = oldHost;
        if (oldTls === undefined) delete process.env.DOCKER_TLS_VERIFY; else process.env.DOCKER_TLS_VERIFY = oldTls;
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});

test("readiness inspection never exceeds its remaining deadline", () => {
    const time = clock();
    assert.equal(sidecar.waitReady("dockge", { ...time, timeoutMs: 100, pollMs: 100, docker: (args, options) => {
        assert.equal(options.timeout, 100);
        throw new Error("daemon blocked");
    } }), false);
});

test("readiness uses the mode default or an explicit startup timeout", () => {
    for (const [synologyCompatibility, startupTimeoutMinutes, expected] of [
        [false, null, 3], [true, undefined, 15], [true, 1, 1], [false, 30, 30]
    ]) {
        const time = clock();
        const docker = () => JSON.stringify([{ State: { Status: "created" } }]);
        assert.equal(sidecar.waitReady("dockge", { ...time, docker, synologyCompatibility, startupTimeoutMinutes }), false);
        assert.equal(time.now(), expected * 60_000);
    }
});
