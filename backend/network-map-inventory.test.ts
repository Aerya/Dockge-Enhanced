import { test } from "node:test";
import assert from "node:assert/strict";
import { collectConnectionInventory } from "./network-map-inventory";
import { connectionTargets } from "./network-connections";
test("periodic inventory only reads running containers once, never networks, ports or secrets", async () => {
    const calls: string[][] = [];
    const result = await collectConnectionInventory(new Map([[ "managed", { name: "Managed",
        external: false }]]), async args => {
        calls.push(args);
        if (args[0] === "ps") {
            return "a\nb";
        }
        assert.equal(args[0], "inspect");
        assert.equal(args[2].includes(".Config.Env"), false);
        return [{ id: "a",
            name: "/app",
            project: "managed",
            state: "running",
            mode: "bridge",
            pid: 12,
            image: "test:1" }, { id: "b",
            name: "/outside",
            project: "outside",
            state: "running",
            mode: "bridge",
            pid: 13 }].map(x => JSON.stringify(x)).join("\n");
    });
    const targets = await connectionTargets(result.snapshot, result.inspector);
    assert.equal(calls.length, 2);
    assert.equal(targets.length, 1);
    assert.equal(targets[0].stack, "Managed");
});
