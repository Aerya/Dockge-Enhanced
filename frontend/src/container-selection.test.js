import { localizeServerMessage } from "./server-message.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { parse } from "@vue/compiler-sfc";

const script = parse(readFileSync(new URL("./components/ContainerSelection.vue", import.meta.url), "utf8")).descriptor.script.content;
const rows = [ "running", "running", "exited", "created", "paused" ].map((state, index) => ({
    id: String(index),
    name: "replica-" + index,
    state,
}));

function panel(handle, confirm = () => true) {
    const component = runInNewContext(script.replace(/^import[^\n]+/gm, "").replace("export default", "component ="), { localizeServerMessage, window: { confirm } });
    const calls = [];
    const socket = {
        connected: true,
        timeout() {
            return this;
        },
        async emitWithAck(...args) {
            calls.push(args);
            return handle(...args.slice(2));
        },
    };
    const vm = { ...component.data(),
        ...component.methods,
        endpoint: "remote",
        stackName: "demo",
        instances: rows,
        selected: rows.map(row => row.id),
        $root: { getSocket: () => socket },
        $t: key => key,
        $emit() {} };
    return { vm, calls, component, socket };
}

test("selection follows filters and excludes incompatible states and duplicate IDs", async () => {
    const { vm, calls, component } = panel(null, () => false);
    vm.instances = [ ...rows, rows[1] ];
    assert.deepEqual(vm.targets("stop").map(item => item.id), [ "0", "1" ]);
    assert.deepEqual(vm.targets("start").map(item => item.id), [ "2", "3" ]);
    component.watch.instances.call(vm, rows.slice(1));
    assert.deepEqual(vm.selected, [ "1", "2", "3", "4" ]);
    await vm.run("restart");
    await vm.run("delete");
    assert.equal(calls.length, 0);
});

test("recheck IDs on the same agent and never target a replacement by name", async () => {
    const { vm, calls } = panel(event => event === "containerInstances"
        ? { ok: true, instances: [ rows[0], { ...rows[1], id: "replacement" } ] }
        : { ok: true });
    await vm.run("stop");
    assert.deepEqual(calls, [
        [ "agent", "remote", "containerInstances", "demo" ],
        [ "agent", "remote", "containerInstanceAction", "demo", "0", "stop" ],
        [ "agent", "remote", "containerInstances", "demo" ],
    ]);
    assert.equal(vm.results[1].status, "selection.skipped");
});

test("actions run sequentially, report individual failures and prevent double submission", async () => {
    let active = 0;
    let overlap = false;
    const { vm, calls } = panel(async (event, stack, id) => {
        if (event === "containerInstances") {
            return { ok: true, instances: rows };
        }
        overlap ||= ++active > 1;
        await new Promise(resolve => setImmediate(resolve));
        active--;
        return { ok: id === "3" };
    });
    await Promise.all([ vm.run("start"), vm.run("start") ]);
    assert.equal(overlap, false);
    assert.equal(calls.length, 4);
    assert.equal(vm.results[0].status, "deployment.failed");
    assert.equal(vm.results[1].status, "watcher.audit.success");
    assert.equal(vm.busy, false);
});

test("lost acknowledgements halt the batch, without retrying", async () => {
    const { vm, calls } = panel(event => {
        if (event === "containerInstances") {
            return { ok: true, instances: rows };
        }
        throw new Error("timeout");
    });
    await vm.run("restart");
    assert.equal(calls.length, 2);
    assert.equal(vm.results[0].status, "selection.unknown");
    assert.equal(vm.results[1].status, "selection.skipped");
});

test("leaving the stack stops queued commands", async () => {
    const { vm, calls, component } = panel(() => {
        component.beforeUnmount.call(vm);
        return { ok: true, instances: rows };
    });
    await vm.run("restart");
    assert.equal(calls.length, 1);
});

test("do not restart a replica that stopped while the previous action ran", async () => {
    let changed = false;
    const { vm, calls } = panel(event => {
        if (event === "containerInstances") {
            return { ok: true, instances: changed ? [ rows[0], { ...rows[1], state: "exited" } ] : rows };
        }
        changed = true;
        return { ok: true };
    });
    await vm.run("restart");
    assert.equal(calls.length, 3);
    assert.equal(vm.results[1].status, "selection.skipped");
});

test("the latest inventory takes precedence over a stale state in the page", async () => {
    const { vm, calls } = panel(event => {
        vm.instances = [ rows[0], { ...rows[1], state: "restarting" } ];
        return event === "containerInstances" ? { ok: true, instances: rows } : { ok: true };
    });
    await vm.run("stop");
    assert.equal(calls.length, 4);
    assert.equal(vm.results[1].status, "watcher.audit.success");
});

test("disconnection before dispatch does not mark unissued commands as unknown", async () => {
    const { vm, socket, calls } = panel(() => {
        socket.connected = false;
        return { ok: true, instances: rows };
    });
    await vm.run("stop");
    assert.equal(calls.length, 1);
    assert.ok(vm.results.every(row => row.status === "selection.skipped"));
    assert.ok(vm.batchError);
});

test("display inventory errors and individual action reasons", async () => {
    const failed = panel(() => ({ ok: false, msg: "Unavailable" }));
    await failed.vm.run("restart");
    assert.equal(failed.vm.batchError, "Unavailable");
    assert.equal(failed.calls.length, 1);
    const denied = panel(event => event === "containerInstances"
        ? { ok: true, instances: rows }
        : { ok: false, msgi18n: true, msg: { key: "blocked" } });
    await denied.vm.run("restart");
    assert.equal(denied.vm.results[0].reason, "blocked");
});

test("all selection messages are translated", () => {
    for (const locale of [ "en", "fr", "es", "de", "ru", "zh-CN", "zh-TW" ]) {
        const messages = JSON.parse(readFileSync(new URL(`./lang/${locale}.json`, import.meta.url), "utf8"));
        for (const key of [ "selection.title", "selection.visible", "selection.confirm", "selection.skipped", "selection.unknown", "deployment.failed", "watcher.audit.success", "containerInstance.unavailable", "This container shares a network namespace with other services; use the service action instead" ]) {
            assert.ok(messages[key]?.trim(), locale + " " + key);
        }
    }
});
