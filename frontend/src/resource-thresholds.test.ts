import assert from "node:assert/strict";
import test from "node:test";
import { resourceClass, resourcePercent } from "./resource-thresholds";

test("150 percent CPU on two cores uses 75 percent of its budget, memory is independent", () => {
    const stat = { cpu: 150,
        memUsed: 320 * 1024 ** 2,
        cpuLimit: 2,
        memLimit: 640 * 1024 ** 2 };
    assert.equal(resourcePercent(stat, "cpu"), 75);
    assert.equal(resourceClass(resourcePercent(stat, "cpu")), "stat-warning");
    assert.equal(resourcePercent(stat, "memory"), 50);
    assert.equal(resourceClass(resourcePercent(stat, "memory")), "stat-ok");
    assert.equal(stat.cpu, 150);
});

test("old agents and invalid limits retain legacy thresholds", () => {
    for (const limit of [ undefined, 0, -1, NaN, Infinity ]) {
        const stat = { cpu: 150,
            memUsed: 1024,
            cpuLimit: limit,
            memLimit: limit };
        assert.equal(resourcePercent(stat, "cpu"), 150);
        assert.equal(resourceClass(resourcePercent(stat, "cpu")), "stat-danger");
        assert.equal(resourceClass(resourcePercent(stat, "memory")), "");
    }
});

test("threshold boundaries and over-budget values", () => {
    for (const [ value, expected ] of [[ 0, "stat-ok" ], [ 69.9, "stat-ok" ], [ 70, "stat-warning" ], [ 84.9, "stat-warning" ], [ 85, "stat-danger" ], [ 150, "stat-danger" ]] as const) {
        assert.equal(resourceClass(value), expected);
    }
});
