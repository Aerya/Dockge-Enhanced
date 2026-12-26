import test from "node:test";
import assert from "node:assert/strict";
import { deletionSummary, deletionTarget } from "./stack-delete";

test("deletion inventory follows the chosen directory, registration and force options", () => {
    for (const isExternal of [ true, false ]) {
        for (const remove of [ true, false ]) {
            for (const force of [ true, false ]) {
                const plan = deletionSummary({ name: "demo",
                    isExternal }, remove, force);
                assert.equal(plan.requiresName, remove || force);
                assert.equal(plan.requiresPath, isExternal && remove);
                assert.equal(plan.removed.includes("stackDelete.registration"), isExternal);
                assert.equal(plan.removed.includes("stackDelete.directory"), remove);
                assert.equal(plan.kept.includes("stackDelete.files"), !remove);
                assert.ok(plan.removed.includes("stackDelete.resources"));
                assert.ok(plan.kept.includes("stackDelete.preserved"));
            }
        }
    }
});

test("a deletion confirmation belongs to one stack, instance and external source", () => {
    const stack = { name: "demo",
        isExternal: true,
        externalPath: "/source",
        externalProject: "project" };
    const target = deletionTarget(stack, "agent");
    assert.notEqual(target, deletionTarget(stack, ""));
    for (const change of [{ name: "other" }, { externalPath: "/other" }, { externalProject: "other" }, { isExternal: false }]) {
        assert.notEqual(target, deletionTarget({ ...stack,
            ...change }, "agent"));
    }
});
