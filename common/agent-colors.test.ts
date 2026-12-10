import test from "node:test";
import assert from "node:assert/strict";
import { AGENT_COLORS, agentPalette, normalizeAgentColor } from "./agent-colors";

test("instance identity remains stable when order and labels change", () => {
    const endpoints = [ "", "192.0.2.10:5001", "192.0.2.20:5006", "example.test" ];
    const before = new Map(endpoints.map(endpoint => [ endpoint, agentPalette(endpoint) ]));
    for (const endpoint of endpoints.reverse()) {
        assert.deepEqual(agentPalette(endpoint), before.get(endpoint));
    }
    assert.deepEqual(agentPalette("https://example.test/"), agentPalette("example.test"));
});
test("saved colors override defaults and unknown legacy values fall back safely", () => {
    assert.equal(agentPalette("example.test", "teal").id, "teal");
    assert.deepEqual(agentPalette("example.test", "invalid"), agentPalette("example.test"));
    for (const color of AGENT_COLORS) {
        assert.equal(normalizeAgentColor(color.id), color.id);
    }
    assert.equal(normalizeAgentColor(undefined), "");
    assert.equal(normalizeAgentColor(""), "");
    for (const value of [ "red", "#ff0000", "url(javascript:bad)", null, 2, {}]) {
        assert.throws(() => normalizeAgentColor(value));
    }
});
test("identity palette excludes red and includes contrasting light and dark values", () => {
    assert.equal(AGENT_COLORS.length, new Set(AGENT_COLORS.map(c => c.id)).size);
    for (const color of AGENT_COLORS) {
        assert.match(color.light, /^#[0-9a-f]{6}$/);
        assert.match(color.dark, /^#[0-9a-f]{6}$/);
        assert.notEqual(color.light, color.dark);
        assert.ok(![ "#be123c", "#fb7185", "#ff0000" ].includes(color.light));
        assert.ok(![ "#be123c", "#fb7185", "#ff0000" ].includes(color.dark));
    }
});
