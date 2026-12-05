import { test } from "node:test";
import assert from "node:assert/strict";
import { collectConnections, connectionTargets, isolatedNetwork } from "./network-connections";
import type { TopologySnapshot } from "../common/docker-topology";
const id = "a".repeat(64);
const base = { id,
    external: false,
    state: "running",
    mode: "bridge",
    name: "vpn",
    stack: "managed",
    service: "vpn" };
const snapshot = { containers: [ base, { ...base,
    id: "b".repeat(64),
    external: true }, { ...base,
    id: "c".repeat(64),
    mode: "host" }, { ...base,
    id: "d".repeat(64),
    state: "exited" }] } as TopologySnapshot;
test("only managed running isolated containers are inspected; Gluetun detection uses image, not container name", async () => {
    const targets = await connectionTargets(snapshot, async ids => {
        assert.deepEqual(ids, [ id ]);
        return JSON.stringify({ id,
            pid: 123,
            image: "qmcgaw/gluetun@sha256:abc" });
    });
    assert.equal(targets[0].gluetun, true);
    assert.equal(targets[0].pid, 123);
    const normal = await connectionTargets(snapshot, async () => JSON.stringify({ id,
        pid: 123,
        image: "untrusted/gluetun:latest" }));
    assert.equal(normal[0].gluetun, false);
});
test("invalid/missing PIDs and unexpected inspect identities are rejected", async () => {
    assert.deepEqual(await connectionTargets(snapshot, async () => JSON.stringify({ id,
        pid: 0 })), []);
    assert.deepEqual(await connectionTargets(snapshot, async () => JSON.stringify({ id: "unknown",
        pid: 42 })), []);
});
test("explicit observer exclusion label is respected", async () => {
    assert.deepEqual(await connectionTargets(snapshot, async () => JSON.stringify({ id,
        pid: 123,
        exclude: "true" })), []);
});
test("unconfigured integration is inert", async () => {
    delete process.env.DOCKGE_NETWORK_MAP_URL;
    delete process.env.DOCKGE_NETWORK_MAP_TOKEN_FILE;
    assert.deepEqual(await collectConnections(snapshot, false), { enabled: false });
});

test("shared host networking, unresolved owners and cycles are excluded", () => {
    const host = { ...base,
        id: "h",
        mode: "host" };
    const peer = { ...base,
        id: "p",
        mode: "container:h" };
    const cycle = { ...base,
        id: "z",
        mode: "container:z" };
    const s = { containers: [ host, peer, cycle ] } as TopologySnapshot;
    assert.equal(isolatedNetwork(peer as never, s), false);
    assert.equal(isolatedNetwork(cycle as never, s), false);
    assert.equal(isolatedNetwork({ ...base,
        mode: "container:missing" } as never, s), false);
});
