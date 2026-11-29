/** Exercise the real Update handler and CLI transport without a Docker daemon. */
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { Stack } from "./stack";
import type { DockgeServer } from "./dockge-server";
import type { DockgeSocket } from "./util-server";
import { AuditLogger } from "./audit-log";
import { ImageWatcher } from "./watchers/image-watcher";
import { AutomationManager } from "./automation/automation-manager";
import { activeDockerUpdateOperation, tryReserveDockerUpdate } from "./self-update/operation-coordinator";
import { workflowJournalPath } from "./update-workflow";

test("Update uses the workflow under existing reservations; all other update paths refuse bypass", async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "dockge-workflow-handler-"));
    const bin = path.join(root, "bin");
    const dataDir = path.join(root, "data");
    const directory = path.join(root, "example");
    for (const item of [ bin, dataDir, directory ]) {
        await mkdir(item);
    }
    const previousPath = process.env.PATH;
    process.env.PATH = bin + path.delimiter + previousPath;
    t.after(async () => {
        process.env.PATH = previousPath;
        await rm(root, { recursive: true,
            force: true });
    });
    const h = (command: string) => ({ service: "app",
        command: [ command ],
        timeoutSeconds: 5 });
    const model = { name: "example",
        services: { app: { image: "fixture/app:stable" },
            cron: { image: "fixture/app:stable" } },
        "x-dockge-update": { version: 1,
            services: [ "app", "cron" ],
            stop: [ "cron" ],
            before: [ h("before") ],
            readiness: { app: h("ready"),
                cron: { ...h("ready"),
                    service: "cron" } },
            after: [ h("after") ] } };
    await writeFile(path.join(root, "model.json"), JSON.stringify(model));
    await writeFile(path.join(directory, "compose.yaml"), JSON.stringify(model));
    await writeFile(path.join(bin, "docker"), `#!${process.execPath} --
const fs = require("node:fs"), path = require("node:path");
const root = ${JSON.stringify(root)}, args = process.argv.slice(2);
fs.appendFileSync(path.join(root, "commands"), JSON.stringify(args)+"\\n");
const model = JSON.parse(fs.readFileSync(path.join(root,"model.json"),"utf8"));
const stateFile = path.join(root,"runtime.json");
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile,"utf8")) : {updated:[], stopped:[]};
const ids = {app:"1".repeat(64),cron:"2".repeat(64)};
const target = "sha256:"+"a".repeat(64), old = "sha256:"+"b".repeat(64);
const container = id => {
  const service = Object.keys(ids).find(s=>ids[s]===id);
  if (!service) process.exit(9);
  return {Id:id,Image:state.updated.includes(service)?target:old,State:{Running:!state.stopped.includes(service)},Config:{Labels:{"com.docker.compose.project":"example","com.docker.compose.service":service}}};
};
if (args[0]==="compose") {
  if (args.includes("config")) { console.log(args.includes("--environment")?"":JSON.stringify(model)); }
  else if (args.includes("ps")) console.log(ids[args.at(-1)]||"");
  else if (args.includes("stop")) state.stopped=["cron"];
  else if (args.includes("up")) {
    const fileArgs=args.flatMap((arg,i)=>arg==="-f"?[args[i+1]]:[]);
    const override=JSON.parse(fs.readFileSync(fileArgs.at(-1),"utf8"));
    const service=args.at(-1);
    if(override.services[service].image!==target || !args.includes("--no-deps")) process.exit(8);
    state.updated.push(service); state.stopped=state.stopped.filter(s=>s!==service);
  }
  else if (!args.includes("pull")) process.exit(3);
} else if(args[0]==="image") console.log(target);
else if(args[0]==="container") console.log(JSON.stringify(container(args.at(-1))));
else if(args[0]==="inspect") console.log(JSON.stringify([container(args[1])]));
else if(args[0]==="exec") {
  if(args.at(-1)==="before" && fs.existsSync(path.join(root,"fail"))) {
    console.log("sensitive-output-must-not-escape"); process.exit(1);
  }
  if(args.at(-1)==="before" && fs.existsSync(path.join(root,"block"))) {
    fs.writeFileSync(path.join(root,"entered"),"");
    const deadline=Date.now()+4000;
    while(!fs.existsSync(path.join(root,"release"))) {
      if(Date.now()>deadline) process.exit(7);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);
    }
  }
} else process.exit(4);
fs.writeFileSync(stateFile,JSON.stringify(state));
`, { mode: 0o700 });
    const server = { stacksDir: root,
        config: { dataDir } } as DockgeServer;
    const stack = new Stack(server, "example", JSON.stringify(model), "", true);
    const progress: string[] = [];
    const socket = { endpoint: "",
        emitAgent: (_event: string, _terminal: string, text: string) => progress.push(text) } as unknown as DockgeSocket;
    const retention: boolean[] = [];
    const audit: unknown[] = [];
    t.mock.method(AuditLogger, "getInstance", () => ({ logFromSocket: async (_socket: unknown, event: unknown) => {
        audit.push(event);
    } }));
    t.mock.method(ImageWatcher, "getInstance", () => ({ retainPostUpdateImages: async (_snapshots: unknown, _config: unknown, completed: boolean) => {
        retention.push(completed);
    } }));

    const reservation = tryReserveDockerUpdate("self-update")!;
    await assert.rejects(stack.update(socket), /Another Docker update/);
    reservation.release();
    assert.ok(!(await readFile(path.join(root, "commands"), "utf8")).includes("\"pull\""));

    await writeFile(path.join(root, "block"), "");
    const pending = stack.update(socket);
    let entered = false;
    for (let attempt = 0; attempt < 300; attempt++) {
        try {
            await readFile(path.join(root, "entered"));
            entered = true;
            break;
        } catch {
            await new Promise(resolve => setTimeout(resolve, 10));
        }
    }
    assert.ok(entered, "workflow reached before hook");
    assert.equal(activeDockerUpdateOperation(), "image-update");
    await assert.rejects(stack.update(socket), /Another operation is active/);
    await writeFile(path.join(root, "release"), "");
    assert.equal(await pending, 0);
    assert.equal(activeDockerUpdateOperation(), null);
    assert.deepEqual(retention, [ false, true ]);
    assert.equal(JSON.parse(await readFile(workflowJournalPath(dataDir, directory), "utf8")).state, "completed");
    assert.ok(progress.some(line => line.includes("readiness:app")));
    assert.ok(progress.every(line => !line.includes("sensitive-output")));
    assert.ok(audit.length > 2);
    const commands = (await readFile(path.join(root, "commands"), "utf8")).trim().split("\n").map(line => JSON.parse(line) as string[]);
    assert.deepEqual(commands.filter(args => args.includes("pull")).map(args => args.slice(-2)), [[ "app", "cron" ]]);
    assert.deepEqual(commands.filter(args => args.includes("up")).map(args => args.at(-1)), [ "app", "cron" ]);

    await assert.rejects(stack.serviceAction(socket, "app", "update"), /stack Update button/);
    const automation = AutomationManager.prototype as unknown as { runComposeAction(stack: Stack, action: string): Promise<string> };
    await assert.rejects(automation.runComposeAction(stack, "update"), /stack Update button/);
    const watcher = new ImageWatcher(dataDir) as unknown as { resolveImageUpdatePlan(file: string, image: string): Promise<unknown> };
    await assert.rejects(watcher.resolveImageUpdatePlan(path.join(directory, "compose.yaml"), "fixture/app:stable"), /stack Update button/);

    await rm(path.join(root, "block"));
    await writeFile(path.join(root, "fail"), "");
    await assert.rejects(stack.update(socket), error => error instanceof Error && /before/.test(error.message) && !error.message.includes("sensitive-output"));
    assert.equal(activeDockerUpdateOperation(), null, "reservation released on failure");
    assert.equal(JSON.parse(await readFile(workflowJournalPath(dataDir, directory), "utf8")).state, "failed");
    await assert.rejects(stack.update(socket), /failed or was interrupted/);
});
