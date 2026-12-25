import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function fixture() {
    const script = readFileSync(new URL("./components/ContainerLogTabs.vue", import.meta.url), "utf8").split("<script>")[1].split("</script>")[0];
    const component = vm.runInNewContext(script.replace("export default", "globalThis.component ="), { setTimeout, clearTimeout, setInterval, clearInterval });
    const calls = [];
    const state = { ...component.data(), enabled: true, endpoint: "remote", stackName: "demo", containers: [], $refs: {},
        $t: key => key, $emit() {}, $nextTick: fn => fn(), $root: { emitAgent: (...args) => calls.push(args) } };
    for (const [key, method] of Object.entries(component.methods)) state[key] = method.bind(state);
    for (const [key, getter] of Object.entries(component.computed)) Object.defineProperty(state, key, { get: getter.bind(state) });
    return { state, calls, component };
}

test("container tabs ignore late replies, preserve independent views and reset on permission failure", () => {
    const { state, calls } = fixture();
    state.select("one");
    const old = calls[0].at(-1);
    state.select("two");
    old({ ok: true, logs: "wrong container" });
    assert.equal(state.view.logs, "");
    calls[1].at(-1)({ ok: true, logs: "second\nERROR two" });
    state.view.search = "error";
    state.view.paused = true;
    state.view.scroll = 80;
    assert.equal(state.filteredLogs, "ERROR two");
    state.select("one");
    calls[2].at(-1)({ ok: true, logs: "first" });
    state.select("two");
    assert.equal(calls.length, 3, "paused tab does not refresh on return");
    assert.equal(state.view.search, "error");
    assert.equal(state.view.scroll, 80);
    state.refresh();
    calls[3].at(-1)({ ok: false, msg: "access denied" });
    assert.equal(state.view.logs, "");
    assert.equal(state.error, "logTabs.unavailable");
    state.cancel();
});

test("tabs bound cached snapshots and discard callbacks after instance change or unmount", () => {
    const { state, calls, component } = fixture();
    for (let i = 0; i < 25; i++) state.select(String(i));
    assert.equal(Object.keys(state.views).length, 20);
    state.endpoint = "other";
    component.watch.endpoint.call(state);
    calls.at(-1).at(-1)({ ok: true, logs: "old instance secret" });
    assert.equal(state.selected, "");
    assert.equal(Object.keys(state.views).length, 0);
    state.select("new");
    component.beforeUnmount.call(state);
    calls.at(-1).at(-1)({ ok: true, logs: "late" });
    assert.equal(state.view.logs, "");
});

test("clearing a snapshot pauses only that tab and ignores in-flight replies", () => {
    const { state, calls, component } = fixture();
    state.select("one");
    state.view.search = "old";
    state.view.logs = "old";
    state.clearDisplay();
    calls[0].at(-1)({ ok: true, logs: "late" });
    assert.equal(state.view.logs, "");
    assert.equal(state.view.search, "");
    assert.equal(state.view.paused, true);
    component.watch.enabled.call(state, true);
    assert.equal(calls.length, 1);
    state.select("two");
    assert.equal(state.view.paused, false);
    state.select("one");
    assert.equal(state.view.cleared, true);
    state.refresh();
    calls.at(-1).at(-1)({ ok: true, logs: "snapshot" });
    assert.equal(state.filteredLogs, "snapshot");
    assert.equal(state.view.paused, true);
    const beforeResume = calls.length;
    state.togglePause();
    assert.equal(calls.length, beforeResume + 1);
    assert.equal(state.view.paused, false);
    calls[beforeResume].at(-1)({ ok: true, logs: "reloaded" });
    assert.equal(state.filteredLogs, "reloaded");
    assert.equal(state.view.cleared, false);
    state.cancel();
});

test("show a boundary for each timestamped stream without editing the snapshot", () => {
    const { state, calls } = fixture();
    state.containers = [ { id: "one", startedAt: "2026-12-19T10:00:00Z" } ];
    state.select("one");
    const logs = "2026-12-19T09:00:00Z old\n2026-12-19T10:00:00.123456789Z new\n2026-12-19T09:00:00Z old error\n2026-12-19T10:01:00Z new error";
    calls[0].at(-1)({ ok: true, logs });
    assert.equal(state.filteredLogs.split("--- logStartMarker ---").length, 3);
    assert.equal(state.view.logs, logs);
    state.view.search = "old";
    assert.ok(!state.filteredLogs.includes("logStartMarker"));
    state.containers[0].startedAt = "unknown";
    state.view.search = "";
    assert.equal(state.filteredLogs, logs);
    state.cancel();
});

test("inventory resumes a quiet stream with a full snapshot after clearing the display", () => {
    const { state, calls } = fixture();
    state.inventory = true;
    state.stream = "session";
    state.select("one");
    calls[0].at(-1)({ ok: true, logs: "quiet" });
    state.refresh();
    assert.equal(calls[1][2], "logs");
    calls[1].at(-1)({ ok: true, unchanged: true });
    assert.equal(state.filteredLogs, "quiet");
    state.clearDisplay();
    state.togglePause();
    assert.deepEqual(calls[2].slice(0, 5), ["remote", "containerManager", "snapshot", "one", "session"]);
    calls[2].at(-1)({ ok: true, logs: "quiet" });
    assert.equal(state.filteredLogs, "quiet");
    state.cancel();
});

test("resuming after an in-flight reply was discarded restores missed lines", () => {
    const { state, calls } = fixture();
    state.inventory = true;
    state.select("one");
    calls[0].at(-1)({ ok: true, logs: "A" });
    state.refresh();
    assert.equal(calls[1][2], "logs");
    state.togglePause();
    calls[1].at(-1)({ ok: true, logs: "A\nB" });
    assert.equal(state.filteredLogs, "A");
    state.togglePause();
    assert.equal(calls[2][2], "snapshot");
    calls[2].at(-1)({ ok: true, logs: "A\nB" });
    assert.equal(state.filteredLogs, "A\nB");
    state.refresh();
    assert.equal(calls[3][2], "logs");
    state.cancel();
});
