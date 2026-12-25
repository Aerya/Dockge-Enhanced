import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { parse } from "@vue/compiler-sfc";
import { validateUiPreferences } from "../../common/ui-preferences.ts";

const script = parse(readFileSync(new URL("./pages/Containers.vue", import.meta.url), "utf8")).descriptor.script.content;
const component = runInNewContext(script.replace(/^import[^\n]+/gm, "").replace("export default", "component ="), {
    ContainerLogTabs: {}, CONTAINER_SHELLS: [], crypto, setTimeout, clearTimeout
});
function fixture() {
    const state = { ...component.data.call({ $route: { query: { origin: "external" } } }),
        $t: key => key, $root: { userAccess: { role: "admin" }, agentList: { remote: {} }, endpointDisplayFunction: ep => ep || "local" } };
    for (const [key, fn] of Object.entries(component.methods)) state[key] = fn.bind(state);
    for (const [key, fn] of Object.entries(component.computed)) Object.defineProperty(state, key, { get: fn.bind(state) });
    return state;
}
test("external shortcut, search, state, instance and memory sort work together", async () => {
    const state = fixture();
    state.request = async endpoint => ({ ok: true, rows: [
        { id: "1", name: "app", origin: "managed", state: "running" },
        { id: "2", name: "db", origin: "external", stack: "db prod", state: "running", ram: "1GiB / 4GiB" },
        { id: "3", name: "cache", origin: "standalone", state: "exited", ram: "50MiB / 4GiB" },
    ] });
    await state.refresh();
    assert.equal(state.rows.length, 6);
    assert.equal(state.visible.length, 4);
    state.instance = "remote";
    state.order("ram");
    assert.equal(state.visible[0].name, "cache");
    state.state = "running";
    state.query = "PROD";
    assert.equal(state.visible.length, 1);
    assert.equal(state.stackPath(state.visible[0]), "/compose/db%20prod/remote");
    state.selected = state.visible[0];
    state.newSession();
    assert.match(state.session, /^container-exec-remote-inventory-[a-f0-9]{32}$/);
    assert.deepEqual([...state.actions({ protected: true, state: "running" })], ["inspect", "logs"]);
    assert.ok(validateUiPreferences({ hiddenNavigation: ["containers"], disabledCatalogSources: [] }));
});

test("late replies cannot erase new rows and unavailable agents lose their targets", async () => {
    const state = fixture();
    const pending = [];
    state.request = () => new Promise(resolve => pending.push(resolve));
    const first = state.refresh();
    state.request = async endpoint => endpoint ? { ok: false } : { ok: true, rows: [{ id: "new" }] };
    await state.refresh();
    for (const resolve of pending) resolve({ ok: true, rows: [{ id: "late" }] });
    await first;
    assert.equal(state.rows.length, 1);
    assert.equal(state.rows[0].id, "new");
    assert.deepEqual([...state.failed], ["remote"]);
    state.$root.userAccess.role = "restricted";
    await state.refresh();
    assert.equal(state.rows.length, 0);
});
