import { test } from "node:test";
import assert from "node:assert/strict";
import { combinedConnectionRows, combinedConnectionGroups, connectionPoints, groupConnections, zoomMap, type DisplayConnection } from "./network-map";
const row = (stack: string): DisplayConnection => ({ protocol: "tcp",
    family: 4,
    localAddress: "10.0.0.2",
    localPort: 50000,
    remoteAddress: "8.8.8.8",
    remotePort: 443,
    state: "ESTABLISHED",
    scope: "public",
    firstSeen: 1,
    lastSeen: 1,
    geo: { city: "Paris",
        country: "FR",
        latitude: 48.8,
        longitude: 2.3 },
    key: stack,
    group: { key: stack,
        gluetun: false,
        status: "available",
        partial: false,
        containers: [{ id: stack,
            name: stack,
            stack,
            service: stack }],
        connections: [] } });
test("bubbles keep exact counts and stack attribution across country/city grouping", () => {
    const rows = [ row("agh"), row("vpn"), row("vpn") ];
    for (const country of [ true, false ]) {
        const points = connectionPoints(rows, country);
        assert.equal(points.length, 1);
        assert.equal(points[0].count, 3);
        assert.deepEqual(points[0].stacks, [[ "vpn", 2 ], [ "agh", 1 ]]);
    }
    const buckets = groupConnections(rows);
    assert.deepEqual(buckets.map(b => [ b.label, b.rows.length ]), [[ "agh", 1 ], [ "vpn", 2 ]]);
});
test("map zoom stays bounded and preserves its anchor", () => {
    const view = zoomMap({ x: 0,
        y: 0,
        zoom: 1 }, 2);
    assert.deepEqual(view, { x: 90,
        y: 45,
        zoom: 2 });
    assert.equal(zoomMap(view, 1000).zoom, 24);
    assert.deepEqual(zoomMap(view, 0.0001), { x: 0,
        y: 0,
        zoom: 1 });
});

test("same namespaces and stacks on two hosts retain separate identities on a shared map", () => {
    const group = row("demo").group;
    group.connections = [ row("demo") ];
    const snapshot = { groups: [ group, { ...group,
        key: "excluded",
        status: "excluded",
        connections: [] }],
    capturedAt: 1,
    unavailable: [],
    geoAvailable: true,
    mode: "live",
    samplingSeconds: 15,
    historySeconds: 3600 };
    const sources = [{ endpoint: "",
        label: "NAS",
        snapshot,
        containers: [],
        filterActive: false }, { endpoint: "remote",
        label: "Remote",
        snapshot,
        containers: [],
        filterActive: false }];
    const rows = combinedConnectionRows(sources);
    assert.equal(rows.length, 2);
    assert.equal(new Set(rows.map(r => r.key)).size, 2);
    assert.equal(new Set(rows.map(r => r.group.key)).size, 2);
    assert.equal(combinedConnectionGroups(sources).length, 4);
    assert.equal(groupConnections(rows).length, 2);
    const point = connectionPoints(rows, true)[0];
    assert.equal(point.count, 2);
    assert.deepEqual(point.stacks, [[ "NAS · demo", 1 ], [ "Remote · demo", 1 ]]);
    assert.equal(connectionPoints(combinedConnectionRows(sources.slice(1)), true)[0].count, 1);
    assert.equal(combinedConnectionRows([{ ...sources[0],
        filterActive: true,
        containers: [{ stack: "other" }] }]).length, 0);
    assert.equal(group.key, "demo");
});
