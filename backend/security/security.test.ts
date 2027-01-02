import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inventory, changes, findings, inspectImage, type ImageScan } from "./static";
import { parsePolicy, evaluate } from "./policy";
import { FalcoSensor, parseEvent, unsupported } from "./falco";
import { SecurityManager, runningImages } from "./manager";
import { UpdateWorkflowDeferredError } from "../update-workflow";
import { approveWorkflow, protectedCompose } from "./gate";
import { TRIVY, REGCTL, MALCONTENT, FALCO, temporaryTool } from "./tools";

const a = "sha256:" + "a".repeat(64);
const b = "sha256:" + "b".repeat(64);
const item = { stack: "demo",
    image: "local/app:latest",
    id: b };
const signal = { path: "/demo.sh",
    rule: "fixture",
    sha: "f".repeat(64),
    risk: "HIGH" as const };
const scan = (id:string):ImageScan => ({ id,
    platform: "linux/amd64",
    findings: id === a ? [] : [ signal ],
    ...inventory({ Entrypoint: [ "/run.sh" ],
        Env: [ "TOKEN=hidden_secret" ],
        User: "1000" }, "") });
const settings = { guard: true,
    interval: 0,
    notify: false };
const dir = async (t:import("node:test").TestContext) => {
    const root = await mkdtemp(join(tmpdir(), "dockge-security-test-"));
    t.after(() => rm(root, { recursive: true,
        force: true }));
    return root;
};

test("Regctl digests, whiteouts and launch settings never expose raw commands", () => {
    const before = inventory({ Entrypoint: [ "/old" ],
        User: "1000" }, "DOCKGE_LAYER\n+ -rwxr-xr-x 0/0 4 bin/a.sh    " + a + "\n+ -rw-r--r-- 0/0 4 etc/init.d/b    " + a);
    const after = inventory({ Entrypoint: [ "/new", "secret" ],
        User: "0" }, "DOCKGE_LAYER\n+ -rwxr-xr-x 0/0 4 bin/a.sh    " + a + "\n+ -rw-r--r-- 0/0 4 etc/init.d/b    " + a + "\nDOCKGE_LAYER\n+ -rw-r--r-- 0/0 0 bin/.wh.a.sh    \n+ -rwxr-xr-x 0/0 4 etc/init.d/b   " + b + "\n+ -rw-r--r-- 0/0 4 docker-entrypoint.d/new.sh    " + b);
    assert.equal(before.files["/bin/a.sh"], a.slice(7));
    assert(!JSON.stringify(after).includes("secret"));
    const diff = changes(before, after);
    assert.deepEqual(diff.config, [ "Entrypoint", "User" ]);
    assert(diff.review && diff.rootChanged);
    assert.deepEqual(diff.files.map(f => f.action).sort(), [ "added", "modified", "removed" ]);
    assert.throws(() => inventory({}, "DOCKGE_LAYER\ninvalid"));
});

test("Regctl detects a changed launcher even when its command and extension stay the same", () => {
    const launcher = (digest: string) => inventory({ Cmd: [ "node", "./main", "--token", "hidden_secret" ],
        WorkingDir: "/opt" }, "DOCKGE_LAYER\n+ -rw-r--r-- 0/0 4 opt/main    " + digest);
    assert.deepEqual(launcher(a).launchers, [ "/opt/main" ]);
    assert(!JSON.stringify(launcher(a)).includes("hidden_secret"));
    assert(changes(launcher(a), launcher(b)).review);
    assert(!changes(launcher(a), launcher(a)).review);
});

test("Malcontent ignores matched content, deduplicates aliases and preserves new file hashes", () => {
    const result = { RiskLevel: "HIGH",
        SHA256: signal.sha,
        Behaviors: [{ RuleName: "fixture",
            RiskLevel: "HIGH",
            MatchStrings: [ "hidden_secret" ] }] };
    const alerts = findings(JSON.stringify({ Files: { "/demo.sh": result,
        "/alias": result } }));
    assert.deepEqual(alerts, [ signal ]);
    assert.deepEqual(findings("{}"), []);
    assert.throws(() => findings("{\"Files\":[] }"));
    assert.throws(() => findings("{\"error\":\"unknown\"}"));
    const newer = scan(b);
    newer.findings[0] = { ...signal,
        sha: "3".repeat(64) };
    assert(evaluate(newer, scan(b), []).review);
});

test("Refuse unknown settings and forged manual scan targets", async t => {
    assert.throws(() => parsePolicy({ ...settings,
        interval: 0.1 }));
    const m = new SecurityManager(await dir(t), async () => {
        throw new Error("never");
    }, async () => [ item ]);
    await assert.rejects(m.run("other"));
    assert.equal(m.busy, false);
    assert.equal(m.status().history.length, 0);
    assert.equal(m.enabled, false);
    assert.throws(() => m.decide("trust", "arbitrary"));
});

test("Approvals are bound to an immutable report for one stack and image, persisted and revocable", async t => {
    const root = await dir(t);
    const m = new SecurityManager(root, async id => scan(id));
    m.configure(settings);
    await assert.rejects(m.authorize([ item ]));
    const first = m.status().history[0];
    m.decide("trust", first.key);
    const restart = new SecurityManager(root, async id => scan(id));
    await restart.authorize([ item ]);
    await assert.rejects(restart.authorize([{ ...item,
        platform: "linux/arm64" }]));
    assert(!restart.status().history[0].result);
    await assert.rejects(restart.authorize([{ ...item,
        stack: "other" }]));
    await assert.rejects(restart.authorize([{ ...item,
        image: "local/app:other" }]));
    const later = new SecurityManager(root, async id => ({ ...scan(id),
        findings: [{ ...signal,
            rule: "newRule" }] }));
    await assert.rejects(later.authorize([ item ]));
    await assert.rejects(later.authorize([ item ]));
    const scope = later.status().scopes[0];
    later.decide("reset", scope.key);
    assert.throws(() => later.decide("except", first.key, "forged"));
    later.decide("except", first.key, signal.rule);
    const final = new SecurityManager(root, async id => scan(id));
    await final.authorize([ item ]);
    await assert.rejects(final.authorize([{ ...item,
        stack: "other" }]));
    assert(!(await readFile(join(root, "policy.json"), "utf8")).includes("hidden_secret"));
});

test("Incomplete checks, overlapping requests and invalid files never grant permission", async t => {
    const root = await dir(t);
    const manager = new SecurityManager(root, async () => {
        throw new Error("hidden_secret");
    });
    manager.configure(settings);
    const pending = manager.authorize([ item ]);
    assert.throws(() => manager.configure({ ...settings,
        guard: false }));
    await assert.rejects(manager.authorize([ item ]));
    await assert.rejects(pending, /Security check/);
    assert.throws(() => manager.decide("trust", manager.status().history[0].key));
    assert(!JSON.stringify(manager.status()).includes("hidden_secret"));
    await writeFile(join(root, "policy.json"), "{}");
    assert.throws(() => new SecurityManager(root).enabled);
});

test("Workflow and regular Compose updates stop before up, pin reviewed IDs and clean overrides", async t => {
    const root = await dir(t);
    const manager = new SecurityManager(root, async id => scan(id));
    let up = 0;
    let path = "";
    const model = { name: item.stack,
        services: { app: { image: item.image } } };
    const compose = async (args:string[], timeout:number, override?:string) => {
        if (args[0] === "config") {
            return JSON.stringify(model);
        }
        assert.equal(args[0], "up");
        assert(args.includes("--no-build") && args.includes("never"));
        path = override!;
        assert.equal(JSON.parse(await readFile(path, "utf8")).services.app.image, b);
        up++;
        return "";
    };
    const prepare = () => protectedCompose(item.stack, compose, async () => b, [ "app" ], [], manager);
    assert.equal(await prepare(), compose);
    manager.configure(settings);
    await assert.rejects(prepare());
    await assert.rejects(approveWorkflow(item.stack, model, new Map([[ "app", b ]]), [], manager), UpdateWorkflowDeferredError);
    assert.equal(up, 0);
    manager.decide("trust", manager.status().history[0].key);
    const checked = await prepare();
    await checked([ "up", "-d" ], 100);
    assert.equal(up, 1);
    await assert.rejects(readFile(path));
    model.services.app.image = "changed";
    await assert.rejects(checked([ "up" ], 100));
    await assert.rejects(protectedCompose(item.stack, compose, async () => "bad", [ "app" ], [], manager));
    assert.equal(up, 1);
});

test("Falco rejects Synology, old kernels, rootless and missing BTF before privileged create", async t => {
    const host = { OSType: "linux",
        OperatingSystem: "Debian",
        KernelVersion: "6.12",
        Architecture: "amd64" };
    assert.equal(unsupported(host), "");
    assert.equal(unsupported({ ...host,
        OperatingSystem: "Synology DSM" }), "synology");
    assert.equal(unsupported({ ...host,
        KernelVersion: "4.4.302+" }), "kernel");
    assert.equal(unsupported({ ...host,
        SecurityOptions: [ "name=rootless" ] }), "kernel");
    for (const reason of [ "synology", "btf" ]) {
        const calls:string[] = [];
        const sensor = new FalcoSensor(await dir(t), async args => {
            calls.push(args[0]);
            return args[0] === "info" ? JSON.stringify({ ...host,
                OperatingSystem: reason === "synology" ? "Synology" : host.OperatingSystem }) : "btf";
        });
        await assert.rejects(sensor.toggle(true));
        assert.equal(sensor.status().reason, reason);
        assert.deepEqual(calls, reason === "synology" ? [ "info" ] : [ "info", "run" ]);
        assert(!sensor.status().managed);
    }
});

test("Falco allowlist excludes event bodies, arguments and environment", () => {
    const payload = { priority: "Critical",
        time: new Date().toISOString(),
        rule: "Dockge Credentials",
        output: "hidden_secret",
        output_fields: { "container.id": "b".repeat(12),
            "proc.name": "cat",
            "proc.cmdline": "hidden_secret" } };
    const event = parseEvent(JSON.stringify(payload));
    assert.equal(event?.process, "cat");
    assert(!JSON.stringify(event).includes("hidden_secret"));
    assert.equal(parseEvent(JSON.stringify({ ...payload,
        rule: "unknown" })), undefined);
    assert.equal(parseEvent("not json"), undefined);
});

test("a forged helper label cannot hide a third-party image from scans", async () => {
    const row = { labels: { "io.dockge.security": "helper" },
        image: "app:latest",
        name: "/demo",
        id: a };
    const records = [ row, { ...row,
        image: MALCONTENT }, { ...row,
        image: b,
        labels: { "io.dockge.security.source": "web:latest" },
        id: b }];
    const result = await runningImages(async args => args[0] === "ps" ? "container" : records.map(c => JSON.stringify(c)).join("\n"));
    assert.deepEqual(result.map(c => c.image), [ "app:latest", "web:latest" ]);
    assert.deepEqual(result.map(c => c.id), [ a, b ]);
});

test("Only pinned scanner images and cleanup on failure", async () => {
    for (const image of [ TRIVY, REGCTL, MALCONTENT, FALCO ]) {
        assert.match(image, /@sha256:[a-f0-9]{64}$/);
    }
    const calls:string[][] = [];
    await assert.rejects(temporaryTool([ "--network", "none", MALCONTENT ], async () => {
        throw new Error("test");
    }, async args => {
        calls.push(args);
        return "";
    }));
    assert.equal(calls.at(-1)?.[0], "rm");
    assert(calls[0].includes("--cap-drop"));
    assert(!calls.flat().join(" ").includes("docker.sock"));
    await assert.rejects(inspectImage("moved:latest"));
});
