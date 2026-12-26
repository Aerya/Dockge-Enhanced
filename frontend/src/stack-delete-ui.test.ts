import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { parse } from "@vue/compiler-sfc";
import { deletionSummary, deletionTarget } from "../../common/stack-delete";

test("the stack dialog requires both confirmations for external files and rejects stale targets", () => {
    const source = readFileSync(new URL("./pages/Compose.vue", import.meta.url), "utf8");
    const script = parse(source).descriptor.script!.content;
    const methods = script.slice(script.indexOf("currentDeleteTarget() {"), script.indexOf("stackActionHelpItems() {"));
    const computed = vm.runInNewContext("({" + methods + "})", { deletionSummary,
        deletionTarget });
    const stack = { name: "demo",
        isExternal: true,
        externalPath: "/source" };
    const state = { stack,
        endpoint: "agent",
        deleteTarget: deletionTarget(stack, "agent"),
        showDeleteDialog: true,
        deleteRemoveFiles: false,
        deleteExternalConfirmed: false,
        deleteTypedName: "",
        deleteForce: false };
    for (const key of Object.keys(computed)) {
        Object.defineProperty(state, key, { get: computed[key] });
    }
    const allowed = () => computed.canConfirmDeletion.call(state);
    assert.ok(allowed());
    state.deleteForce = true;
    assert.ok(!allowed());
    state.deleteTypedName = "demo";
    assert.ok(allowed());
    state.deleteRemoveFiles = true;
    assert.ok(!allowed());
    state.deleteExternalConfirmed = true;
    assert.ok(allowed());
    for (const name of [ "DEMO", "demo ", "" ]) {
        state.deleteTypedName = name;
        assert.ok(!allowed());
    }
    state.deleteTypedName = "demo";
    state.endpoint = "other";
    assert.ok(!allowed());
    state.endpoint = "agent";
    stack.externalPath = "/different";
    assert.ok(!allowed());
});
