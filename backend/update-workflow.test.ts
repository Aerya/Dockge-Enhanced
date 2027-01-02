import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import yaml from "yaml";
import { assertNoUpdateWorkflow, parseUpdateWorkflow, runUpdateWorkflow, workflowJournalPath, UpdateWorkflowDeferredError, type WorkflowModel } from "./update-workflow";
import type { ComposeRun, DockerRun } from "./service-rollout";
import { SecurityManager } from "./security/manager";
import { approveWorkflow } from "./security/gate";
import { inventory } from "./security/static";

const imageId = "sha256:" + "a".repeat(64);
const oldImageId = "sha256:" + "b".repeat(64);
const check = (service: string, command = "ready") => ({ service,
    command: [ command ],
    timeoutSeconds: 1 });
function model(): WorkflowModel {
    return { name: "example",
        services: { app: { image: "example/app:stable" },
            cron: { image: "example/app:stable" },
            web: { image: "nginx:stable" } },
        "x-dockge-update": { version: 1,
            services: [ "app", "cron" ],
            stop: [ "cron" ],
            before: [ check("app", "maintenance-on") ],
            readiness: { app: check("app"),
                cron: check("cron") },
            after: [ check("web", "reload"), check("app", "maintenance-off") ],
            failure: [ check("app", "notify-failure") ] } };
}
function configuration(value: WorkflowModel) {
    return value["x-dockge-update"] as Record<string, unknown>;
}

test("absent extension is opt-out; other update entry points refuse even malformed opt-in", () => {
    const value = model();
    delete value["x-dockge-update"];
    assert.equal(parseUpdateWorkflow(value), null);
    assert.doesNotThrow(() => assertNoUpdateWorkflow(value));
    value["x-dockge-update"] = null;
    assert.throws(() => assertNoUpdateWorkflow(value), /stack Update button/);
    assert.throws(() => parseUpdateWorkflow(value), /version 1/);
});

test("strict schema rejects unknown fields, shell strings, missing checks and invalid references", () => {
    const changes: Array<(value: WorkflowModel) => void> = [
        value => {
            configuration(value).version = 2;
        },
        value => {
            configuration(value).befroe = [];
        },
        value => {
            configuration(value).services = [ "app", "app" ];
        },
        value => {
            configuration(value).services = [ "--all" ];
        },
        value => {
            configuration(value).stop = [ "web" ];
        },
        value => {
            configuration(value).readiness = {};
        },
        value => {
            configuration(value).before = [{ service: "app",
                command: "touch /host" }];
        },
        value => {
            configuration(value).before = [{ ...check("app"),
                timeoutSeconds: 0 }];
        },
        value => {
            configuration(value).before = [{ ...check("app"),
                timeoutSeconds: 601 }];
        },
        value => {
            configuration(value).before = [{ ...check("app"),
                privileged: true }];
        },
        value => {
            configuration(value).before = [ check("missing") ];
        },
        value => {
            configuration(value).preflight = [ check("missing") ];
        },
        value => {
            configuration(value).preflight = [{ service: "app",
                command: "probe-backup" }];
        },
        value => {
            configuration(value).readiness = { app: check("cron"),
                cron: check("cron") };
        },
        value => {
            value.services.cron.scale = 2;
        },
        value => {
            value.services.app.build = ".";
        },
        value => {
            value.services.app.image = "ghcr.io/aerya/dockge-enhanced:latest";
        },
        value => {
            value.services.consumer = { image: "example/consumer",
                network_mode: "service:app" };
        },
    ];
    for (const change of changes) {
        const value = model();
        change(value);
        assert.throws(() => parseUpdateWorkflow(value), /Update workflow/);
    }
    assert.deepEqual(parseUpdateWorkflow(model())?.services, [ "app", "cron" ]);
});

async function fixture(t: test.TestContext) {
    const directory = await mkdtemp(path.join(os.tmpdir(), "dockge-update-workflow-"));
    t.after(() => rm(directory, { recursive: true,
        force: true }));
    const value = model();
    const events: string[] = [];
    const calls: Array<{ args: string[];
        timeout: number }> = [];
    const ids = { app: "1".repeat(64),
        cron: "2".repeat(64),
        web: "3".repeat(64) };
    const running = new Map(Object.keys(ids).map(service => [ service, true ]));
    const replaced = new Set<string>();
    const controls = { fail: "",
        missingTimeout: false,
        wrongProject: false,
        wrongImage: false,
        replicas: false,
        changed: false,
        readinessFailures: 0,
        preserved: [] as string[],
        exitCode: 1 };
    const compose: ComposeRun = async (args, _timeout, override) => {
        if (args[0] === "config") {
            return JSON.stringify(controls.changed ? { ...value,
                name: "changed" } : value);
        }
        if (args[0] === "ps") {
            const service = args.at(-1) as keyof typeof ids;
            return ids[service] + (controls.replicas ? "\n" + "4".repeat(64) : "");
        }
        events.push(args[0] + ":" + args.slice(1).join(" "));
        if (controls.fail === args[0]) {
            throw new Error("secret-command-output");
        }
        if (args[0] === "pull" && override) {
            const pinned = JSON.parse(await readFile(override, "utf8"));
            for (const name of args.slice(1)) {
                events.push("pull-reference:" + pinned.services[name].image);
            }
        }
        if (args[0] === "stop") {
            running.set("cron", false);
        }
        if (args[0] === "up") {
            const service = args.at(-1)!;
            assert.ok(args.includes("--no-deps"));
            assert.ok(args.includes("--pull"));
            const pinned = JSON.parse(await readFile(override!, "utf8"));
            assert.equal(pinned.services[service].image, controls.preserved.includes(service) ? oldImageId : imageId);
            assert.equal(pinned.services[service].pull_policy, "never");
            replaced.add(service);
            running.set(service, true);
        }
        return "";
    };
    const docker: DockerRun = async (args, timeout) => {
        calls.push({ args,
            timeout });
        if (args[0] === "image") {
            return args[1] === "ls" ? oldImageId : imageId;
        }
        if (args[0] === "inspect") {
            const service = Object.keys(ids).find(name => ids[name as keyof typeof ids] === args[1])!;
            return JSON.stringify([{ Id: args[1],
                Image: replaced.has(service) && !controls.wrongImage && !controls.preserved.includes(service) ? imageId : oldImageId,
                State: { Running: running.get(service) },
                Config: { Labels: { "com.docker.compose.project": controls.wrongProject ? "other" : "example",
                    "com.docker.compose.service": service } } }]);
        }
        if (args[0] === "exec") {
            if (args.at(-1) === "true") {
                if (controls.missingTimeout) {
                    throw new Error("timeout missing");
                }
                return "";
            }
            const command = args.at(-1)!;
            events.push(command);
            assert.ok(args.includes("timeout"));
            assert.ok(args.includes("KILL"));
            assert.ok(args.some(arg => arg.startsWith("DOCKGE_UPDATE_ID=")));
            if (command === controls.fail) {
                throw Object.assign(new Error("secret-command-output"), { code: controls.exitCode });
            }
            if (command === "ready" && controls.readinessFailures-- > 0) {
                throw new Error("not ready yet");
            }
            return "";
        }
        throw new Error("Unexpected Docker operation");
    };
    const journal = workflowJournalPath(directory, "/stacks/example");
    const run = (options: Partial<Parameters<typeof runUpdateWorkflow>[0]> = {}) => runUpdateWorkflow({ compose,
        docker,
        model: value,
        workflow: parseUpdateWorkflow(value)!,
        journal,
        onPulled: async images => {
            assert.equal(images.get("app"), imageId);
            events.push("protected-images");
        },
        progress: async phase => {
            events.push("phase:" + phase);
        },
        ...options });
    const state = async () => JSON.parse(await readFile(journal, "utf8"));
    return { run,
        docker,
        events,
        calls,
        controls,
        running,
        replaced,
        value,
        journal,
        state };
}

test("manual group update pulls first, protects images, stops workers, orders readiness and success hooks", async t => {
    const f = await fixture(t);
    await f.run();
    assert.deepEqual(f.events, [ "phase:pull", "pull:app cron", "protected-images", "phase:before", "maintenance-on", "phase:stop-workers", "stop:--timeout 60 cron",
        "phase:recreate:app", "up:-d --no-deps --force-recreate --pull never app", "phase:readiness:app", "ready",
        "phase:recreate:cron", "up:-d --no-deps --force-recreate --pull never cron", "phase:readiness:cron", "ready",
        "phase:after", "reload", "maintenance-off", "phase:verified" ]);
    assert.equal((await f.state()).state, "completed");
    assert.equal(f.calls.filter(call => call.args[0] === "image").length, 1, "shared image resolved once");
    assert.equal(f.replaced.has("web"), false, "unselected services are not recreated");
    assert.ok(!(await readFile(f.journal, "utf8")).includes("maintenance-on"), "journal excludes commands");
});

for (const failure of [ "pull", "maintenance-on", "stop", "up", "reload" ]) {
    test(`failure at ${failure} cannot report success or clear maintenance`, async t => {
        const f = await fixture(t);
        f.controls.fail = failure;
        await assert.rejects(f.run(), error => error instanceof Error && /failed during/.test(error.message) && !error.message.includes("secret-command-output"));
        assert.equal((await f.state()).state, "failed");
        assert.ok(!f.events.includes("maintenance-off"));
        assert.equal(f.events.includes("notify-failure"), failure !== "pull");
        if ([ "pull", "maintenance-on" ].includes(failure)) {
            assert.equal(f.replaced.size, 0);
            assert.equal(f.running.get("cron"), true);
        }
    });
}

test("stopped workers, replicas, ownership mismatch and missing timeout fail before pull", async t => {
    for (const control of [ "stopped", "replicas", "wrongProject", "missingTimeout" ]) {
        const f = await fixture(t);
        if (control === "stopped") {
            f.running.set("cron", false);
        } else {
            f.controls[control as "replicas" | "wrongProject" | "missingTimeout"] = true;
        }
        await assert.rejects(f.run());
        assert.deepEqual(f.events, []);
    }
});

test("changed Compose is refused before maintenance", async t => {
    const f = await fixture(t);
    f.controls.changed = true;
    await assert.rejects(f.run(), /failed during pull/);
    assert.ok(!f.events.includes("maintenance-on"));
});

test("readiness retries and does not advance to cron before app is ready", async t => {
    const f = await fixture(t);
    f.controls.readinessFailures = 1;
    configuration(f.value).readiness = { app: { ...check("app"),
        timeoutSeconds: 3 },
    cron: check("cron") };
    await f.run();
    assert.equal(f.events.filter(event => event === "ready").length, 3);
    assert.equal((await f.state()).state, "completed");
});

test("wrong image times out readiness, keeps workers stopped and sanitizes hook failure output", async t => {
    const f = await fixture(t);
    f.controls.wrongImage = true;
    await assert.rejects(f.run(), /readiness:app/);
    assert.equal(f.running.get("cron"), false);
    assert.ok(!f.events.includes("maintenance-off"));
});

test("an unfinished journal blocks retries after restart without executing any command", async t => {
    const f = await fixture(t);
    f.controls.fail = "pull";
    await assert.rejects(f.run());
    await writeFile(f.journal, JSON.stringify({ state: "running",
        phase: "before" }));
    f.events.length = 0;
    await assert.rejects(f.run(), /interrupted/);
    assert.deepEqual(f.events, []);
});

test("a completed journal allows the next deliberate update", async t => {
    const f = await fixture(t);
    await f.run();
    await f.run();
    assert.equal((await f.state()).state, "completed");
});

test("real Compose resolves and retains the documented extension without a Docker daemon", async t => {
    const version = spawnSync("docker", [ "compose", "version", "--short" ], { encoding: "utf8" });
    if (version.status !== 0) {
        t.skip("Docker Compose client unavailable");
        return;
    }
    const f = await fixture(t);
    const example = yaml.parse(await readFile(new URL("../extra/examples/update-workflow-nextcloud.yaml", import.meta.url), "utf8"));
    const definition = { ...f.value,
        "x-dockge-update": example["x-dockge-update"] };
    // The fixture directory exists; the journal directory is created only during a run.
    const input = path.join(path.dirname(path.dirname(f.journal)), "compose.json");
    await writeFile(input, JSON.stringify(definition));
    const result = spawnSync("docker", [ "compose", "-f", input, "config", "--format", "json" ], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const resolved = JSON.parse(result.stdout) as WorkflowModel;
    assert.deepEqual(parseUpdateWorkflow(resolved)?.services, [ "app", "cron" ]);
    assert.equal(parseUpdateWorkflow(resolved)?.before[0].user, "www-data");
});

test("automatic workflows require an explicit boolean opt-in and preserve the manual default", () => {
    const value = model();
    assert.equal(parseUpdateWorkflow(value)!.automatic, false);
    configuration(value).automatic = true;
    assert.equal(parseUpdateWorkflow(value)!.automatic, true);
    assert.throws(() => assertNoUpdateWorkflow(value), /stack Update button/);
    for (const invalid of [ "true", 1, null, {}]) {
        configuration(value).automatic = invalid;
        assert.throws(() => parseUpdateWorkflow(value), /automatic must be a boolean/);
    }
});

test("partial image selection pins unchanged workflow services to their running IDs", async t => {
    const f = await fixture(t);
    configuration(f.value).services = [ "app", "web", "cron" ];
    (configuration(f.value).readiness as Record<string, unknown>).web = check("web");
    f.controls.preserved = [ "app", "cron" ];
    await f.run({ pullServices: [ "web" ],
        onPulled: async images => {
            assert.equal(images.get("app"), oldImageId);
            assert.equal(images.get("cron"), oldImageId);
            assert.equal(images.get("web"), imageId);
        } });
    assert.ok(f.events.includes("pull:web"));
    assert.ok(!f.events.some(event => event.startsWith("pull:") && event !== "pull:web"));
    assert.deepEqual([ ...f.replaced ], [ "app", "web", "cron" ]);
    assert.equal((await f.state()).state, "completed");
});

test("selection cannot split a shared image group or target a service outside the workflow", async t => {
    for (const pullServices of [[ "app" ], [ "web" ], [], [ "app", "cron", "cron" ]]) {
        const f = await fixture(t);
        await assert.rejects(f.run({ pullServices }), /selection|sharing an image/);
        assert.ok(!f.events.some(event => event.startsWith("pull:")));
    }
});

test("busy preflight defers before pulling, worker checks, journaling or mutation", async t => {
    const f = await fixture(t);
    configuration(f.value).preflight = [ check("app", "backup-idle") ];
    f.controls.fail = "backup-idle";
    f.controls.exitCode = 75;
    f.running.set("cron", false);
    await assert.rejects(f.run(), UpdateWorkflowDeferredError);
    assert.deepEqual(f.events, [ "backup-idle" ]);
    await assert.rejects(readFile(f.journal), { code: "ENOENT" });
});

test("preflight failures hide output and do not run application or failure hooks", async t => {
    const f = await fixture(t);
    configuration(f.value).preflight = [ check("app", "backup-idle") ];
    f.controls.fail = "backup-idle";
    await assert.rejects(f.run(), error => error instanceof Error &&
        /preflight failed/.test(error.message) && !/secret/.test(error.message));
    assert.deepEqual(f.events, [ "backup-idle" ]);
});

test("a policy change during pull restores the previous journal and permits a safe retry", async t => {
    const f = await fixture(t);
    await f.run();
    const previous = await readFile(f.journal, "utf8");
    f.events.length = 0;
    let checks = 0;
    await assert.rejects(f.run({ validate: async () => {
        if (++checks === 2) {
            throw new UpdateWorkflowDeferredError();
        }
    } }), UpdateWorkflowDeferredError);
    assert.equal(await readFile(f.journal, "utf8"), previous);
    assert.ok(!f.events.includes("maintenance-on"));
    assert.ok(!f.events.includes("notify-failure"));
    await f.run();
});

test("a security hold leaves the workflow retryable after approval", async t => {
    const f = await fixture(t);
    const manager = new SecurityManager(path.join(path.dirname(f.journal), "security"), async id => ({
        ...inventory({}, ""),
        platform: "linux/amd64",
        id,
        findings: [{ path: "/test",
            sha: "1".repeat(64),
            rule: "review",
            risk: "HIGH" }],
    }));
    manager.configure({ guard: true,
        interval: 0,
        notify: false });
    const guarded = () => f.run({ onPulled: ids => approveWorkflow("example", f.value, ids, [], manager) });
    await assert.rejects(guarded(), UpdateWorkflowDeferredError);
    assert.ok(!f.events.includes("maintenance-on"));
    assert.equal(f.replaced.size, 0);
    await assert.rejects(readFile(f.journal), { code: "ENOENT" });
    manager.decide("trust", manager.status().history[0].key);
    await guarded();
    assert.equal((await f.state()).state, "completed");
});

test("late preflight contention leaves no failed journal and permits a later update", async t => {
    const f = await fixture(t);
    configuration(f.value).preflight = [ check("app", "backup-idle") ];
    await assert.rejects(f.run({ onPulled: async () => {
        f.controls.fail = "backup-idle";
        f.controls.exitCode = 75;
    } }), UpdateWorkflowDeferredError);
    assert.ok(!f.events.includes("maintenance-on"));
    assert.ok(!f.events.includes("notify-failure"));
    await assert.rejects(readFile(f.journal), { code: "ENOENT" });
    f.controls.fail = "";
    await f.run();
    assert.equal((await f.state()).state, "completed");
});

test("automatic pull uses the approved manifest reference and then immutable config IDs", async t => {
    const f = await fixture(t);
    const approved = "example/app@sha256:" + "c".repeat(64);
    await f.run({ pullImages: new Map([[ "app", approved ], [ "cron", approved ]]) });
    assert.deepEqual(f.events.filter(event => event.startsWith("pull-reference:")), [ "pull-reference:" + approved, "pull-reference:" + approved ]);
    assert.ok(f.calls.filter(call => call.args[0] === "image" && call.args[1] === "inspect").every(call => call.args.at(-1) === approved));
    assert.deepEqual(f.calls.filter(call => call.args[1] === "tag").map(call => call.args),
        [[ "image", "tag", imageId, "example/app:stable" ]]);
});

test("implicit and explicit latest cannot select different manifests for the same tag", async t => {
    const f = await fixture(t);
    f.value.services.app.image = "example/app";
    f.value.services.cron.image = "example/app:latest";
    await assert.rejects(f.run({ pullImages: new Map([
        [ "app", "example/app@sha256:" + "c".repeat(64) ],
        [ "cron", "example/app@sha256:" + "d".repeat(64) ],
    ]) }), /invalid immutable pull selection/);
    assert.ok(!f.events.some(event => event.startsWith("pull:")));
});

test("an exited worker after pull is deferred without maintenance or an implicit restart", async t => {
    const f = await fixture(t);
    await assert.rejects(f.run({ onPulled: async () => {
        f.running.set("cron", false);
    } }), UpdateWorkflowDeferredError);
    assert.ok(!f.events.includes("maintenance-on"));
    assert.ok(!f.events.some(event => event.startsWith("up:")));
    await assert.rejects(readFile(f.journal), { code: "ENOENT" });
});

test("worker exit during recovery retention defers before publication", async t => {
    const f = await fixture(t);
    const approved = "example/app@sha256:" + "c".repeat(64);
    await assert.rejects(f.run({
        pullImages: new Map([[ "app", approved ], [ "cron", approved ]]),
        beforePublish: async () => {
            f.running.set("cron", false);
        },
    }), UpdateWorkflowDeferredError);
    assert.ok(!f.events.includes("maintenance-on"));
    assert.ok(!f.calls.some(call => call.args[1] === "tag"));
    await assert.rejects(readFile(f.journal), { code: "ENOENT" });
});

test("policy changes during recovery retention defer before publication", async t => {
    const f = await fixture(t);
    const approved = "example/app@sha256:" + "c".repeat(64);
    let ignored = false;
    await assert.rejects(f.run({
        pullImages: new Map([[ "app", approved ], [ "cron", approved ]]),
        beforePublish: async () => {
            ignored = true;
        },
        validate: async () => {
            if (ignored) {
                throw new UpdateWorkflowDeferredError();
            }
        },
    }), UpdateWorkflowDeferredError);
    assert.ok(!f.events.includes("maintenance-on"));
    assert.ok(!f.calls.some(call => call.args[1] === "tag"));
    await assert.rejects(readFile(f.journal), { code: "ENOENT" });
});

for (const [ mediaType, platform ] of [
    [ "application/vnd.oci.image.index.v1+json", "linux/arm64/v8" ],
    [ "application/vnd.docker.distribution.manifest.list.v2+json", "linux/amd64" ],
]) {
    test(`workflow accepts an index containing the approved platform image: ${platform}`, async t => {
        const f = await fixture(t);
        const indexId = "sha256:" + "d".repeat(64);
        const [ os, arch, variant ] = platform.split("/");
        const approved = "example/app@sha256:" + "c".repeat(64);
        const lookups: string[][] = [];
        await f.run({ pullImages: new Map([[ "app", approved ], [ "cron", approved ]]),
            docker: async (args, timeout) => {
                if (args[0] === "image" && args[1] === "ls") {
                    return indexId;
                }
                if (args[0] === "image" && args[1] === "inspect" && args.includes("{{json .}}")) {
                    return JSON.stringify(args.at(-1) === indexId
                        ? { Id: indexId,
                            Descriptor: { mediaType,
                                digest: indexId } }
                        : { Id: imageId,
                            Os: os,
                            Architecture: arch,
                            Variant: variant });
                }
                if (args.includes("--platform")) {
                    lookups.push(args);
                    return imageId;
                }
                return f.docker(args, timeout);
            } });
        assert.deepEqual(lookups, [[ "image", "inspect", "--platform", platform, "--format", "{{.Id}}", indexId ]]);
        assert.equal((await f.state()).state, "completed");
        assert.ok(f.events.includes("maintenance-on") && f.events.includes("maintenance-off"));
        assert.ok(!f.calls.some(call => call.args[1] === "tag"));
    });
}

for (const reason of [ "different-platform-image", "unsupported-daemon", "missing-platform", "single-platform-third-image", "wrong-target-id", "wrong-index-id", "unreadable-metadata" ]) {
    test(`workflow retains conflicting-tag protection for ${reason}`, async t => {
        const f = await fixture(t);
        const indexId = "sha256:" + "d".repeat(64);
        const thirdId = "sha256:" + "e".repeat(64);
        const approved = "example/app@sha256:" + "c".repeat(64);
        await assert.rejects(f.run({ pullImages: new Map([[ "app", approved ], [ "cron", approved ]]),
            docker: async (args, timeout) => {
                if (args[0] === "image" && args[1] === "ls") {
                    return indexId;
                }
                if (args[0] === "image" && args[1] === "inspect" && args.includes("{{json .}}")) {
                    if (reason === "unreadable-metadata") {
                        return "invalid JSON";
                    }
                    return JSON.stringify(args.at(-1) === indexId
                        ? { Id: reason === "wrong-index-id" ? thirdId : indexId,
                            Descriptor: { mediaType: reason === "single-platform-third-image" ? "application/vnd.oci.image.manifest.v1+json" : "application/vnd.oci.image.index.v1+json",
                                digest: indexId } }
                        : { Id: reason === "wrong-target-id" ? thirdId : imageId,
                            Os: reason === "missing-platform" ? undefined : "linux",
                            Architecture: "arm64" });
                }
                if (args.includes("--platform")) {
                    if (reason === "unsupported-daemon") {
                        throw new Error("unknown flag: --platform");
                    }
                    return thirdId;
                }
                return f.docker(args, timeout);
            } }), UpdateWorkflowDeferredError);
        assert.ok(!f.events.includes("maintenance-on"));
        assert.ok(!f.calls.some(call => call.args[1] === "tag"));
        assert.equal(f.replaced.size, 0);
        await assert.rejects(readFile(f.journal), { code: "ENOENT" });
    });
}
