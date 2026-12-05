import { test } from "node:test";
import assert from "node:assert/strict";
import { connectionPoints, groupConnections, zoomMap, type DisplayConnection } from "./network-map";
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
    assert.deepEqual(buckets.map(b => [ b.key, b.rows.length ]), [[ "agh", 1 ], [ "vpn", 2 ]]);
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
