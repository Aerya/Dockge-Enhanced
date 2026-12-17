/** Exercise the real ImageWatcher scheduler and Docker transport without a daemon. */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { setSchedulingTimezone } from "./scheduling-timezone";
import type { ImageStatus, WatchedComposeStack } from "./watchers/image-watcher";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "dockge-automatic-workflow-"));
const originalPath = process.env.PATH;
const originalStacks = process.env.DOCKGE_STACKS_DIR;
const originalData = process.env.DOCKGE_DATA_DIR;
const directory = path.join(root, "stacks", "library");
const dataDir = path.join(root, "data");
await fs.mkdir(path.join(root, "bin"));
await fs.mkdir(directory, { recursive: true });
await fs.mkdir(dataDir);
process.env.PATH = path.join(root, "bin") + path.delimiter + originalPath;
process.env.DOCKGE_STACKS_DIR = path.join(root, "stacks");
process.env.DOCKGE_DATA_DIR = dataDir;
const { ImageWatcher, imageStatusStore, updateHistoryStore } = await import("./watchers/image-watcher");
const { AuditLogger } = await import("./audit-log");
const { withStackMutation } = await import("./stack-mutation");
const { tryReserveDockerUpdate, activeDockerUpdateOperation } = await import("./self-update/operation-coordinator");
const { workflowJournalPath } = await import("./update-workflow");
const { BackupManager } = await import("./watchers/backup-manager");

const oldId = "sha256:" + "b".repeat(64);
const targetId = "sha256:" + "a".repeat(64);
const targetManifest = "sha256:" + "c".repeat(64);
const ignoredManifest = "sha256:" + "d".repeat(64);
const check = (service: string, command: string) => ({ service,
    command: [ command ],
    timeoutSeconds: 2 });
const definition = () => ({ name: "library",
    services: { frontend: { image: "example/frontend:stable" },
        worker: { image: "example/frontend:stable" },
        database: { image: "example/database:stable" },
        gateway: { image: "example/gateway:stable" } },
    "x-dockge-update": { version: 1,
        automatic: true,
        services: [ "database", "frontend", "gateway", "worker" ],
        stop: [ "worker" ],
        preflight: [ check("frontend", "backup-idle") ],
        before: [ check("frontend", "before") ],
        readiness: Object.fromEntries([ "frontend", "worker", "database", "gateway" ].map(service => [ service, check(service, "ready") ])),
        after: [ check("frontend", "after") ],
        failure: [ check("frontend", "failure") ] } });
await fs.writeFile(path.join(root, "bin", "docker"), `#!${process.execPath} --
const fs=require('node:fs'),path=require('node:path');
const root=${JSON.stringify(root)},args=process.argv.slice(2),dir=${JSON.stringify(directory)};
const model=JSON.parse(fs.readFileSync(path.join(dir,'compose.yaml'),'utf8'));
const runtime=path.join(root,'runtime.json');
const state=fs.existsSync(runtime)?JSON.parse(fs.readFileSync(runtime,'utf8')):{images:{},stopped:[],pulled:[]};
const names=Object.keys(model.services),ids=Object.fromEntries(names.map((n,i)=>[n,String(i+1).repeat(64)]));
const old=${JSON.stringify(oldId)},target=${JSON.stringify(targetId)};
fs.appendFileSync(path.join(root,'commands'),JSON.stringify(args)+'\\n');
const container=id=>{const name=names.find(n=>ids[n]===id);if(!name)process.exit(7);return {Id:id,Image:state.images[name]||old,State:{Running:!state.stopped.includes(name)},Config:{Labels:{'com.docker.compose.project':model.name,'com.docker.compose.service':name}}};};
if(args[0]==='compose'){
 if(args.includes('config')){
  if(fs.existsSync(path.join(root,'pause-on-config'))){fs.writeFileSync(path.join(root,'config-entered'),'');const deadline=Date.now()+5000;while(!fs.existsSync(path.join(root,'release'))){if(Date.now()>deadline)process.exit(8);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);}}
  console.log(args.includes('--environment')?'':JSON.stringify(model));
 }
 else if(args.includes('ps'))console.log(args.includes('paused')?'':args.includes('--services')?names.filter(n=>!state.stopped.includes(n)).join('\\n'):ids[args.at(-1)]);
 else if(args.includes('pull')){
  const at=args.indexOf('pull'),services=args.slice(at+1);state.pulled.push(...services);
  const files=args.flatMap((a,i)=>a==='-f'?[args[i+1]]:[]),override=files.find(f=>f.endsWith('.override.json'));
  state.pullRefs={...(state.pullRefs||{}),...Object.fromEntries(services.map(name=>[name,override?JSON.parse(fs.readFileSync(override,'utf8')).services[name].image:model.services[name].image]))};
  if(fs.existsSync(path.join(root,'stop-on-pull')))state.stopped.push('worker');
  if(fs.existsSync(path.join(root,'pause-on-pull'))){fs.writeFileSync(path.join(root,'pulled'),'');const deadline=Date.now()+5000;while(!fs.existsSync(path.join(root,'release'))){if(Date.now()>deadline)process.exit(8);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);}}
 }
 else if(args.includes('stop'))state.stopped.push(...args.slice(args.indexOf('60')+1));
 else if(args.includes('up')){
  const name=args.at(-1),files=args.flatMap((a,i)=>a==='-f'?[args[i+1]]:[]),override=files.find(f=>f.endsWith('.override.json'));
  state.images[name]=override?JSON.parse(fs.readFileSync(override,'utf8')).services[name].image:(state.tags?.[model.services[name].image]||old);
  state.stopped=state.stopped.filter(n=>n!==name);
 }else process.exit(6);
}else if(args[0]==='inspect')console.log(JSON.stringify([container(args[1])]));
else if(args[0]==='container')console.log(args.slice(args.indexOf('--format')+2).map(id=>JSON.stringify(container(id))).join('\\n'));
else if(args[0]==='image'){
 if(args[1]==='ls')console.log(state.tags?.[args.at(-1)]||old);
 else if(args[1]==='tag')state.tags={...state.tags,[args[3]]:args[2]};
 else if(args.includes('{{json .}}')){
  const digests=Object.values(state.pullRefs||{}).map(ref=>ref.split('@')[0]+'@'+(fs.existsSync(path.join(root,'wrong-pulled-digest'))?${JSON.stringify(ignoredManifest)}:ref.split('@')[1]));
  if(fs.existsSync(path.join(root,'stale-digest-alias')))digests.push(...Object.values(state.pullRefs||{}).map(ref=>ref.split('@')[0]+'@'+${JSON.stringify(ignoredManifest)}));
  console.log(JSON.stringify({Id:target,RepoDigests:digests,Os:'linux',Architecture:'amd64'}));
 }else console.log(target);
}
else if(args[0]==='exec'){
 const command=args.at(-1);
 if(command==='backup-idle'&&fs.existsSync(path.join(root,'backup-busy')))process.exit(75);
 if(command==='before'&&fs.existsSync(path.join(root,'hook-fails'))){console.log('secret-output');process.exit(1);}
}else process.exit(5);
fs.writeFileSync(runtime,JSON.stringify(state));
`, { mode: 0o700 });

test.after(async () => {
    process.env.PATH = originalPath;
    if (originalStacks === undefined) {
        delete process.env.DOCKGE_STACKS_DIR;
    } else {
        process.env.DOCKGE_STACKS_DIR = originalStacks;
    }
    if (originalData === undefined) {
        delete process.env.DOCKGE_DATA_DIR;
    } else {
        process.env.DOCKGE_DATA_DIR = originalData;
    }
    setSchedulingTimezone(undefined);
    await fs.rm(root, { recursive: true,
        force: true });
});

interface Harness {
    performAutoUpdate(status: ImageStatus, watched: WatchedComposeStack, mode: "scheduled" | "immediate" | "manual", respectPaused?: boolean, onDeferred?: () => void): Promise<boolean>;
    runPendingUpdates(now: Date): Promise<void>;
    checkOneImage(image: string, stack: string, watched?: WatchedComposeStack): Promise<ImageStatus>;
    touchUpdatedStackMetadata(): Promise<void>;
    notify(updates: ImageStatus[], total: number, applied: ImageStatus[]): Promise<void>;
}
const status = (image: string): ImageStatus => ({ stack: "library",
    image,
    localDigest: oldId,
    remoteDigest: targetManifest,
    hasUpdate: true,
    lastChecked: new Date().toISOString() });
const key = (image: string) => "library::" + image;
const watched = { composePath: path.join(directory, "compose.yaml"),
    isExternal: false };
const journal = workflowJournalPath(dataDir, directory);
async function fixture(t: test.TestContext) {
    for (const name of [ "runtime.json", "commands", "backup-busy", "hook-fails", "pause-on-pull", "pulled", "release", "pause-on-config", "config-entered", "stop-on-pull", "wrong-pulled-digest", "stale-digest-alias" ]) {
        await fs.rm(path.join(root, name), { force: true });
    }
    await fs.rm(path.join(dataDir, "update-workflows"), { recursive: true,
        force: true });
    await fs.writeFile(watched.composePath, JSON.stringify(definition()));
    imageStatusStore.clear();
    updateHistoryStore.length = 0;
    setSchedulingTimezone("Europe/London");
    const watcher = new ImageWatcher(dataDir);
    watcher.settings.enabled = true;
    watcher.settings.defaultAutoUpdateMode = "scheduled";
    watcher.settings.defaultScheduledTime = "03:00";
    watcher.settings.autoUpdateConfig = { [key("example/frontend:stable")]: { mode: "off" } };
    const internal = watcher as unknown as Harness;
    const audit: unknown[] = [];
    const callbacks: { audit?: (event: unknown) => Promise<void> } = {};
    t.mock.method(AuditLogger, "getInstance", () => ({ log: async (event: unknown) => {
        audit.push(event);
        await callbacks.audit?.(event);
    } }));
    const retained: { completed: boolean;
        workflowRecovery: boolean }[] = [];
    t.mock.method(watcher, "retainPostUpdateImages", async (_snapshots: unknown, _watched: unknown, completed = false, workflowRecovery = false) => {
        retained.push({ completed,
            workflowRecovery });
    });
    internal.touchUpdatedStackMetadata = async () => {};
    internal.checkOneImage = async image => ({ ...status(image),
        localDigest: targetId,
        hasUpdate: false });
    const images = [ "example/database:stable", "example/gateway:stable" ];
    images.forEach(image => imageStatusStore.set(key(image), status(image)));
    watcher.settings.pendingAutoUpdates = images.map(key);
    return { watcher,
        internal,
        audit,
        callbacks,
        retained,
        run: (time = "2026-12-14T03:00:00Z") => internal.runPendingUpdates(new Date(time)),
        commands: async () => (await fs.readFile(path.join(root, "commands"), "utf8")).trim().split("\n").map(line => JSON.parse(line) as string[]),
        runtime: async () => JSON.parse(await fs.readFile(path.join(root, "runtime.json"), "utf8")) as { pulled: string[];
            images: Record<string, string> } };
}

test("03:00 groups due images into one generic workflow and pins off-policy images", async t => {
    const f = await fixture(t);
    await f.run("2026-12-14T02:59:00Z");
    await assert.rejects(fs.readFile(path.join(root, "commands")), { code: "ENOENT" });
    await f.run();
    const commands = await f.commands();
    assert.equal(commands.filter(args => args.includes("before")).length, 1);
    assert.equal(commands.filter(args => args.includes("after")).length, 1);
    assert.equal(commands.filter(args => args.includes("pull")).length, 1);
    assert.deepEqual((await f.runtime()).pulled, [ "database", "gateway" ]);
    assert.deepEqual((await f.runtime()).images, { database: targetId,
        frontend: oldId,
        gateway: targetId,
        worker: oldId });
    assert.deepEqual(f.watcher.settings.pendingAutoUpdates, []);
    assert.equal(updateHistoryStore.length, 2);
    assert.ok(updateHistoryStore.every(entry => entry.success));
    assert.ok(f.audit.length > 0);
    assert.ok(f.retained.length > 0);
    assert.equal((JSON.parse(await fs.readFile(journal, "utf8"))).state, "completed");
    assert.equal(activeDockerUpdateOperation(), null);
});

test("Recreate without an override keeps the verified image after an automatic update", async t => {
    const f = await fixture(t);
    const { rolloutTransport } = await import("./service-rollout");
    const { compose } = rolloutTransport([ "compose" ], directory);
    const recreate = () => compose([ "up", "-d", "--force-recreate", "--remove-orphans", "database" ], 15_000);
    await recreate();
    assert.equal((await f.runtime()).images.database, oldId);
    await f.run();
    assert.equal((await f.runtime()).images.database, targetId);
    await recreate();
    assert.equal((await f.runtime()).images.database, targetId);
});

test("a different local tag on a shared daemon defers the whole group before maintenance", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "runtime.json"), JSON.stringify({ images: {},
        stopped: [],
        pulled: [],
        tags: { "example/gateway:stable": "sha256:" + "e".repeat(64) } }));
    await f.run();
    assert.ok(!(await f.commands()).some(args => args[1] === "tag" || args.includes("before") || args.includes("up")));
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 2);
    await assert.rejects(fs.readFile(journal), { code: "ENOENT" });
});

test("a different scheduled slot remains pending and its service keeps the running image", async t => {
    const f = await fixture(t);
    f.watcher.settings.autoUpdateConfig[key("example/gateway:stable")] = { mode: "scheduled",
        time: "04:00" };
    await f.run();
    assert.deepEqual((await f.runtime()).pulled, [ "database" ]);
    assert.equal((await f.runtime()).images.gateway, oldId);
    assert.deepEqual(f.watcher.settings.pendingAutoUpdates, [ key("example/gateway:stable") ]);
});

test("busy backup defers the complete batch and retries after 03:00 without maintenance or a failed journal", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "backup-busy"), "");
    await f.run();
    const commands = await f.commands();
    assert.ok(!commands.some(args => args.includes("pull") || args.includes("before") || args.includes("stop") || args.includes("up")));
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 2);
    assert.equal(updateHistoryStore.length, 0);
    await assert.rejects(fs.readFile(journal), { code: "ENOENT" });
    await fs.rm(path.join(root, "backup-busy"));
    await f.run("2026-12-14T03:11:00Z");
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 0);
    assert.equal((await f.runtime()).images.database, targetId);
});

test("stack and Docker lock contention preserve due work for a later minute", async t => {
    const f = await fixture(t);
    let release!: () => void;
    let entered!: () => void;
    const ready = new Promise<void>(resolve => {
        entered = resolve;
    });
    const gate = new Promise<void>(resolve => {
        release = resolve;
    });
    const held = withStackMutation(directory, async () => {
        entered();
        await gate;
    });
    await ready;
    try {
        await f.run();
        assert.equal(f.watcher.settings.pendingAutoUpdates.length, 2);
        await assert.rejects(fs.readFile(path.join(root, "commands")), { code: "ENOENT" });
    } finally {
        release();
        await held;
    }
    const reservation = tryReserveDockerUpdate("self-update")!;
    try {
        await f.run("2026-12-14T03:01:00Z");
        assert.equal(f.watcher.settings.pendingAutoUpdates.length, 2);
        await assert.rejects(fs.readFile(path.join(root, "commands")), { code: "ENOENT" });
    } finally {
        reservation.release();
    }
    await f.run("2026-12-14T03:02:00Z");
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 0);
});

test("manual-only workflows retain their guard and do not silently opt into automation", async t => {
    const f = await fixture(t);
    const model = definition();
    model["x-dockge-update"].automatic = false;
    await fs.writeFile(watched.composePath, JSON.stringify(model));
    await f.run();
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before")));
    assert.ok(updateHistoryStore.some(entry => entry.error?.includes("stack Update button")));
});

test("a hook failure leaves recovery state and blocks future automatic retries before any further pull", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "hook-fails"), "");
    await f.run();
    assert.equal(JSON.parse(await fs.readFile(journal, "utf8")).state, "failed");
    const before = (await f.commands()).filter(args => args.includes("pull")).length;
    await fs.rm(path.join(root, "hook-fails"));
    f.watcher.settings.pendingAutoUpdates = [ key("example/database:stable") ];
    await f.run();
    assert.equal((await f.commands()).filter(args => args.includes("pull")).length, before);
    assert.ok(updateHistoryStore.every(entry => !entry.error?.includes("secret-output")));
});

test("global and image pauses prevent workflow mutation", async t => {
    const f = await fixture(t);
    f.watcher.settings.globalUpdatePause = { enabled: true,
        until: null };
    await f.run();
    await assert.rejects(fs.readFile(path.join(root, "commands")), { code: "ENOENT" });
    f.watcher.settings.globalUpdatePause.enabled = false;
    for (const image of [ "example/database:stable", "example/gateway:stable" ]) {
        f.watcher.settings.autoUpdateConfig[key(image)] = { mode: "scheduled",
            time: "03:00",
            pause: { enabled: true,
                until: null } };
    }
    await f.run();
    await assert.rejects(fs.readFile(path.join(root, "commands")), { code: "ENOENT" });
});

test("a policy changed during pull defers without running hooks or leaving a failed journal", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "pause-on-pull"), "");
    const run = f.run();
    try {
        const deadline = Date.now() + 5000;
        for (;;) {
            try {
                await fs.access(path.join(root, "pulled"));
                break;
            } catch {
                assert.ok(Date.now() < deadline, "pull did not start");
                await new Promise(resolve => setTimeout(resolve, 10));
            }
        }
        f.watcher.settings.autoUpdateConfig[key("example/database:stable")] = { mode: "off" };
    } finally {
        await fs.writeFile(path.join(root, "release"), "");
        await run;
    }
    assert.ok(!(await f.commands()).some(args => args.includes("before") || args.includes("up")));
    await assert.rejects(fs.readFile(journal), { code: "ENOENT" });
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 2);
});

test("03:00 uses the configured wall clock during British Summer Time", async t => {
    const f = await fixture(t);
    await f.run("2026-06-14T01:59:00Z");
    await assert.rejects(fs.readFile(path.join(root, "commands")), { code: "ENOENT" });
    await f.run("2026-06-14T02:00:00Z");
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 0);
});

test("targeted immediate checks group other eligible images and leave scheduled images pinned", async t => {
    const f = await fixture(t);
    f.watcher.settings.defaultAutoUpdateMode = "immediate";
    const result = await f.internal.performAutoUpdate(status("example/database:stable"), watched, "immediate");
    assert.equal(result, true);
    assert.equal((await f.commands()).filter(args => args.includes("before")).length, 1);
    // The fixture's registry check reports the sibling up-to-date, so it is not pulled.
    assert.deepEqual((await f.runtime()).pulled, [ "database" ]);
});

test("two targeted immediate updates share one workflow and one shared-image pull", async t => {
    const f = await fixture(t);
    f.watcher.settings.defaultAutoUpdateMode = "immediate";
    f.watcher.settings.autoUpdateConfig = {};
    f.internal.checkOneImage = async image => status(image);
    assert.equal(await f.internal.performAutoUpdate(status("example/database:stable"), watched, "immediate"), true);
    assert.equal((await f.commands()).filter(args => args.includes("before")).length, 1);
    assert.deepEqual((await f.runtime()).pulled, [ "database", "frontend", "gateway", "worker" ]);
    assert.ok(Object.values((await f.runtime()).images).every(image => image === targetId));
});

test("a native backup defers the due slot without any pull or application hook", async t => {
    const f = await fixture(t);
    const backup = BackupManager.getInstance();
    t.mock.method(backup, "isBackupRunActive", () => true);
    await f.run();
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before")));
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 2);
    assert.equal(updateHistoryStore.length, 0);
});

test("ignored images and explicitly excluded service images never bypass workflow selection", async t => {
    const f = await fixture(t);
    f.watcher.settings.autoUpdateConfig[key("example/gateway:stable")] = { mode: "ignored" };
    await f.run();
    assert.deepEqual((await f.runtime()).pulled, [ "database" ]);
    assert.equal((await f.runtime()).images.gateway, oldId);
});

test("stopped workflow workers are never started by an automatic update", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "runtime.json"), JSON.stringify({ images: {},
        stopped: [ "worker" ],
        pulled: [] }));
    await f.run();
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("up") || args.includes("before")));
});

for (const automatic of [ false, true ]) {
    test(`Images Update runs the complete workflow for a shared, manual-only image (automatic=${automatic})`, async t => {
        const f = await fixture(t);
        const model = definition();
        model["x-dockge-update"].automatic = automatic;
        await fs.writeFile(watched.composePath, JSON.stringify(model));
        f.watcher.settings.enabled = false;
        f.watcher.settings.globalUpdatePause = { enabled: true,
            until: null };
        imageStatusStore.set(key("example/frontend:stable"), status("example/frontend:stable"));
        assert.equal(await f.watcher.manualUpdate(key("example/frontend:stable")), true);
        const commands = await f.commands();
        assert.equal(commands.filter(args => args.includes("before")).length, 1);
        assert.equal(commands.filter(args => args.includes("after")).length, 1);
        assert.deepEqual((await f.runtime()).pulled, [ "frontend", "worker" ]);
        assert.deepEqual(f.retained, [
            { completed: false,
                workflowRecovery: true },
            { completed: true,
                workflowRecovery: true },
        ]);
        assert.deepEqual((await f.runtime()).images, { database: oldId,
            frontend: targetId,
            gateway: oldId,
            worker: targetId });
        assert.equal(JSON.parse(await fs.readFile(journal, "utf8")).state, "completed");
        assert.equal(updateHistoryStore.length, 1);
        assert.equal(updateHistoryStore[0].mode, "manual");
        assert.equal(updateHistoryStore[0].newDigest, targetManifest);
        assert.equal(updateHistoryStore[0].verification, "verified");
        assert.equal(activeDockerUpdateOperation(), null);
    });
}

test("manual Images Update selects no immediate or scheduled siblings", async t => {
    const f = await fixture(t);
    f.watcher.settings.autoUpdateConfig[key("example/gateway:stable")] = { mode: "immediate" };
    assert.equal(await f.watcher.manualUpdate(key("example/database:stable")), true);
    assert.deepEqual((await f.runtime()).pulled, [ "database" ]);
    assert.equal((await f.runtime()).images.gateway, oldId);
});

test("manual Images Update defers on the external backup preflight and can be retried", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "backup-busy"), "");
    assert.equal(await f.watcher.manualUpdate(key("example/database:stable")), false);
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before") || args.includes("up")));
    await assert.rejects(fs.readFile(journal), { code: "ENOENT" });
    await fs.rm(path.join(root, "backup-busy"));
    assert.equal(await f.watcher.manualUpdate(key("example/database:stable")), true);
});

test("manual Images Update cannot bypass native backup admission", async t => {
    const f = await fixture(t);
    const { tryReserveApplicationData } = await import("./application-data-operation");
    const admission = tryReserveApplicationData("backup")!;
    try {
        assert.equal(await f.watcher.manualUpdate(key("example/database:stable")), false);
        assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before") || args.includes("up")));
        await assert.rejects(fs.readFile(journal), { code: "ENOENT" });
    } finally {
        admission.release();
    }
});

test("manual Images Update honours ignored images and skipped digests", async t => {
    const f = await fixture(t);
    f.watcher.settings.autoUpdateConfig[key("example/database:stable")] = { mode: "ignored" };
    assert.equal(await f.watcher.manualUpdate(key("example/database:stable")), false);
    f.watcher.settings.autoUpdateConfig[key("example/database:stable")] = { mode: "off" };
    f.watcher.settings.ignoredDigests[key("example/database:stable")] = [ targetManifest ];
    assert.equal(await f.watcher.manualUpdate(key("example/database:stable")), false);
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before")));
});

test("manual batch Images Update keeps paused images unchanged", async t => {
    const f = await fixture(t);
    f.watcher.settings.autoUpdateConfig[key("example/database:stable")] = { mode: "off",
        pause: { enabled: true,
            until: null } };
    assert.equal(await f.watcher.manualUpdate(key("example/database:stable"), true), false);
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before")));
});

test("manual Images Update leaves stopped workers stopped and does not pull", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "runtime.json"), JSON.stringify({ images: {},
        stopped: [ "worker" ],
        pulled: [] }));
    assert.equal(await f.watcher.manualUpdate(key("example/database:stable")), false);
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before") || args.includes("up")));
});

test("manual Images Update rejects a selected image outside the workflow group", async t => {
    const f = await fixture(t);
    const model = definition();
    model["x-dockge-update"].services = model["x-dockge-update"].services.filter(service => service !== "gateway");
    delete model["x-dockge-update"].readiness.gateway;
    await fs.writeFile(watched.composePath, JSON.stringify(model));
    assert.equal(await f.watcher.manualUpdate(key("example/gateway:stable")), false);
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before")));
});

test("manual Images Update refuses an unapproved artifact before maintenance", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "wrong-pulled-digest"), "");
    assert.equal(await f.watcher.manualUpdate(key("example/database:stable")), false);
    assert.ok(!(await f.commands()).some(args => args.includes("before") || args.includes("stop") || args.includes("up")));
    await assert.rejects(fs.readFile(journal), { code: "ENOENT" });
});

test("a changed workflow cannot start under a previous batch approval", async t => {
    const f = await fixture(t);
    const imageKey = key("example/database:stable");
    const admission = f.watcher as unknown as { captureBatchModels(keys: string[]): Promise<Map<string, string>> };
    const models = await admission.captureBatchModels([ imageKey ]);
    const expected = models.get("library");
    assert.ok(expected);
    const changed = definition();
    changed["x-dockge-update"].before = [ check("frontend", "other") ];
    await fs.writeFile(watched.composePath, JSON.stringify(changed));
    assert.equal(await f.watcher.manualUpdate(imageKey, true, expected), false);
    assert.ok(!(await f.commands()).some(args => args.includes("exec") || args.includes("pull")));
    assert.deepEqual(f.retained, []);
});

test("manual Images Update cannot bypass a failed recovery journal", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "hook-fails"), "");
    assert.equal(await f.watcher.manualUpdate(key("example/database:stable")), false);
    assert.equal(JSON.parse(await fs.readFile(journal, "utf8")).state, "failed");
    const before = (await f.commands()).filter(args => args.includes("pull")).length;
    await fs.rm(path.join(root, "hook-fails"));
    assert.equal(await f.watcher.manualUpdate(key("example/database:stable")), false);
    assert.equal((await f.commands()).filter(args => args.includes("pull")).length, before);
    assert.ok(updateHistoryStore.every(entry => !entry.error?.includes("secret-output")));
});

test("a persisted due slot survives a watcher restart and honours ignored remote digests", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "backup-busy"), "");
    await f.run();
    await fs.rm(path.join(root, "backup-busy"));
    const restarted = new ImageWatcher(dataDir);
    await restarted.loadSettings();
    restarted.settings.ignoredDigests[key("example/gateway:stable")] = [ targetManifest ];
    const internal = restarted as unknown as Harness;
    internal.checkOneImage = async image => status(image);
    internal.touchUpdatedStackMetadata = async () => {};
    t.mock.method(restarted, "retainPostUpdateImages", async () => {});
    imageStatusStore.clear();
    await internal.runPendingUpdates(new Date("2026-12-14T03:20:00Z"));
    assert.deepEqual((await f.runtime()).pulled, [ "database" ]);
    assert.equal((await f.runtime()).images.gateway, oldId);
    assert.equal(restarted.settings.pendingAutoUpdates.length, 0);
});

test("an excluded service cannot share an automatically upgraded image", async t => {
    const f = await fixture(t);
    const model = definition();
    Object.assign(model.services.database, { labels: { "dockge.imageupdates.check": "false" } });
    await fs.writeFile(watched.composePath, JSON.stringify(model));
    await f.run();
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before")));
});

test("rescheduling a sibling before execution cannot upgrade it in the old due slot", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "pause-on-config"), "");
    const run = f.run();
    try {
        const deadline = Date.now() + 5000;
        for (;;) {
            try {
                await fs.access(path.join(root, "config-entered"));
                break;
            } catch {
                assert.ok(Date.now() < deadline, "Compose model read did not start");
                await new Promise(resolve => setTimeout(resolve, 10));
            }
        }
        f.watcher.settings.autoUpdateConfig[key("example/gateway:stable")] = { mode: "scheduled",
            time: "04:00" };
    } finally {
        await fs.writeFile(path.join(root, "release"), "");
        await run;
    }
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before")));
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 2);
    await fs.rm(path.join(root, "pause-on-config"));
    await f.run("2026-12-14T03:01:00Z");
    assert.deepEqual((await f.runtime()).pulled, [ "database" ]);
    assert.equal((await f.runtime()).images.gateway, oldId);
});

test("mandatory managed-image policy is preserved when ordinary image defaults are off", async t => {
    const f = await fixture(t);
    const model = definition();
    const image = "amir20/dozzle:latest";
    model.services.database.image = image;
    await fs.writeFile(watched.composePath, JSON.stringify(model));
    f.watcher.settings.defaultAutoUpdateMode = "off";
    f.watcher.settings.autoUpdateConfig = {};
    const candidate = { ...status(image),
        stack: "dozzle-dockge-enhanced" };
    f.internal.checkOneImage = async () => ({ ...candidate,
        localDigest: targetId,
        hasUpdate: false });
    assert.equal(await f.internal.performAutoUpdate(candidate, watched, "scheduled"), true);
    assert.deepEqual((await f.runtime()).pulled, [ "database" ]);
    assert.equal((await f.runtime()).images.frontend, oldId);
});

test("required: cached registry errors retain due work until the registry recovers", async t => {
    const f = await fixture(t);
    imageStatusStore.set(key("example/database:stable"), { ...status("example/database:stable"),
        hasUpdate: false,
        error: "registry unavailable" });
    f.internal.checkOneImage = async image => ({ ...status(image),
        hasUpdate: false,
        error: "registry still unavailable" });
    await f.run();
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 2);
    assert.ok(!(await f.commands()).some(args => args.includes("pull")));
    f.internal.checkOneImage = async image => status(image);
    await f.run("2026-12-14T03:02:00Z");
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 0);
    assert.equal((await f.runtime()).images.database, targetId);
});

test("required: an unexpected ignored pulled artifact never reaches an application hook", async t => {
    const f = await fixture(t);
    f.watcher.settings.ignoredDigests[key("example/database:stable")] = [ ignoredManifest ];
    await fs.writeFile(path.join(root, "wrong-pulled-digest"), "");
    await f.run();
    const commands = await f.commands();
    assert.ok(commands.some(args => args.includes("pull")));
    assert.ok(!commands.some(args => args.includes("before") || args.includes("stop") || args.includes("up")));
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 2);
    await assert.rejects(fs.readFile(journal), { code: "ENOENT" });
});

test("approved digest is pinned before pull, independently of later tag movement", async t => {
    const f = await fixture(t);
    f.watcher.settings.ignoredDigests[key("example/database:stable")] = [ ignoredManifest ];
    await f.run();
    const state = await f.runtime() as unknown as { pullRefs: Record<string, string> };
    assert.equal(state.pullRefs.database, "example/database@" + targetManifest);
    assert.ok(updateHistoryStore.every(entry => entry.newDigest === targetManifest));
});

test("required: targeted trigger policy is captured before Compose resolution", async t => {
    const f = await fixture(t);
    f.watcher.settings.defaultAutoUpdateMode = "immediate";
    await fs.writeFile(path.join(root, "pause-on-config"), "");
    const run = f.watcher.runImmediateCheck(key("example/database:stable"));
    try {
        const deadline = Date.now() + 5000;
        while (!(await fs.access(path.join(root, "config-entered")).then(() => true, () => false))) {
            assert.ok(Date.now() < deadline);
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        f.watcher.settings.autoUpdateConfig[key("example/database:stable")] = { mode: "scheduled",
            time: "04:00" };
    } finally {
        await fs.writeFile(path.join(root, "release"), "");
        await run;
    }
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before")));
});

test("required: targeted sibling policy is captured before its registry request", async t => {
    const f = await fixture(t);
    f.watcher.settings.defaultAutoUpdateMode = "immediate";
    f.internal.checkOneImage = async image => {
        if (image === "example/gateway:stable") {
            f.watcher.settings.autoUpdateConfig[key(image)] = { mode: "scheduled",
                time: "04:00" };
        }
        return status(image);
    };
    await f.watcher.runImmediateCheck(key("example/database:stable"));
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("before")));
});

test("a worker stopping during pull is deferred without being restarted", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(root, "stop-on-pull"), "");
    await f.run();
    assert.deepEqual(f.retained, []);
    assert.ok(!(await f.commands()).some(args => args[1] === "tag"));
    assert.ok(!(await f.commands()).some(args => args.includes("before") || args.includes("up")));
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 2);
    await assert.rejects(fs.readFile(journal), { code: "ENOENT" });
});

test("verified history is independent of the final registry lookup", async t => {
    const f = await fixture(t);
    f.internal.checkOneImage = async image => ({ ...status(image),
        localDigest: "",
        error: "registry unavailable after deployment" });
    await f.run();
    assert.equal(updateHistoryStore.length, 2);
    assert.ok(updateHistoryStore.every(entry => entry.success && entry.newDigest === targetManifest && entry.verification === "verified"));
});

test("targeted grouped updates notify every applied image once", async t => {
    const f = await fixture(t);
    f.watcher.settings.defaultAutoUpdateMode = "immediate";
    f.watcher.settings.appriseServerUrl = "https://notify.example.test";
    const notifications: string[][] = [];
    f.internal.notify = async (_updates, _count, applied) => {
        notifications.push(applied.map(item => item.image));
    };
    f.internal.checkOneImage = async image => {
        const updated = await f.runtime().then(state => Boolean(state.images.database), () => false);
        return { ...status(image),
            hasUpdate: !updated };
    };
    await f.watcher.runImmediateCheck(key("example/database:stable"));
    await f.watcher.runImmediateCheck(key("example/gateway:stable"));
    assert.deepEqual(notifications, [[ "example/database:stable", "example/gateway:stable" ]]);
});

test("native backup and restore cannot start after the workflow's final policy check", async t => {
    const f = await fixture(t);
    const manager = new BackupManager(undefined, dataDir);
    let checked = false;
    f.callbacks.audit = async event => {
        const phase = (event as { metadata?: { phase?: string } }).metadata?.phase;
        if (phase === "before") {
            await assert.rejects(manager.runBackup(), /Application update in progress/);
            await assert.rejects(manager.restoreFiles("a".repeat(64), [ path.join(root, "restored") ]), /Application update in progress/);
            checked = true;
        }
    };
    await f.run();
    assert.equal(checked, true);
    assert.equal(JSON.parse(await fs.readFile(journal, "utf8")).state, "completed");
});

test("a moved registry tag cannot change the verified deployment receipt", async t => {
    const f = await fixture(t);
    f.internal.checkOneImage = async image => ({ ...status(image),
        localDigest: targetManifest,
        remoteDigest: ignoredManifest,
        hasUpdate: true });
    await f.run();
    assert.ok(updateHistoryStore.every(entry => entry.newDigest === targetManifest));
    assert.equal(imageStatusStore.get(key("example/database:stable"))?.remoteDigest, ignoredManifest);
});

test("Portabase preparation follows recovery and external preflight admission", async t => {
    const f = await fixture(t);
    const { portabaseFor } = await import("./integrations/portabase-manager");
    let prepared = 0;
    t.mock.method(portabaseFor(dataDir), "beforeUpdate", async () => {
        prepared++;
    });
    await fs.writeFile(path.join(root, "backup-busy"), "");
    await f.run();
    assert.equal(prepared, 0);
    await fs.rm(path.join(root, "backup-busy"));
    await f.run("2026-12-14T03:01:00Z");
    assert.equal(prepared, 1);
    await fs.writeFile(journal, JSON.stringify({ state: "failed" }));
    f.watcher.settings.pendingAutoUpdates = [ key("example/database:stable") ];
    imageStatusStore.set(key("example/database:stable"), status("example/database:stable"));
    await f.run();
    assert.equal(prepared, 1);
});

test("historical RepoDigest aliases do not override an approved immutable pull", async t => {
    const f = await fixture(t);
    f.watcher.settings.ignoredDigests[key("example/database:stable")] = [ ignoredManifest ];
    await fs.writeFile(path.join(root, "stale-digest-alias"), "");
    await f.run();
    assert.equal(f.watcher.settings.pendingAutoUpdates.length, 0);
    assert.ok(updateHistoryStore.every(entry => entry.newDigest === targetManifest));
});

test("manual workflows cannot recreate Dockge via another selected image", async t => {
    const f = await fixture(t);
    const changed = definition();
    changed.services.gateway.image = "ghcr.io/aerya/dockge-enhanced:latest";
    await fs.writeFile(watched.composePath, JSON.stringify(changed));
    assert.equal(await f.watcher.manualUpdate(key("example/database:stable")), false);
    assert.ok(!(await f.commands()).some(args => args.includes("pull") || args.includes("exec")));
    assert.deepEqual(f.retained, []);
});
