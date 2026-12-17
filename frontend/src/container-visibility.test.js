import test from "node:test";
import assert from "node:assert/strict";
import { containerVisibility } from "./container-visibility.js";

const inventory = [
    { service: "web", state: "exited" },
    { service: "web", state: "running" },
    { service: "job", state: "created" },
    { service: "job", state: "dead" },
    { service: "included", state: "exited" },
];

test("keep active replicas and leave the source inventory intact", () => {
    const original = structuredClone(inventory);
    const view = containerVisibility(inventory, true, false);
    assert.deepEqual(view.instances, [ inventory[1] ]);
    assert.deepEqual(view.hiddenServices, new Set([ "job", "included" ]));
    assert.deepEqual(inventory, original);
    assert.equal(view.hiddenServices.has("unreported"), false);
});

test("show everything by default and while editing", () => {
    for (const [ hide, edit ] of [ [ false, false ], [ true, true ] ]) {
        const view = containerVisibility(inventory, hide, edit);
        assert.equal(view.instances, inventory);
        assert.equal(view.hiddenServices.size, 0);
    }
});

test("preserve paused, restarting, unhealthy and unknown instances after refresh", () => {
    const updated = [ "paused", "restarting", "running", "" ].map(state => ({ service: "job", state, health: "unhealthy" }));
    const view = containerVisibility([ ...inventory.slice(2, 4), ...updated ], true, false);
    assert.deepEqual(view.instances, updated);
    assert.equal(view.hiddenServices.size, 0);
    assert.equal(containerVisibility([], true, false).hiddenServices.size, 0);
});
