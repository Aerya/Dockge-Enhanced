import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { NetworkMapManager } from "./network-map-manager";
import type { ConnectionSnapshot } from "../common/network-map";
const snapshot = (at = Date.now() / 1000): ConnectionSnapshot => ({ capturedAt: at,
    unavailable: [],
    geoAvailable: false,
    mode: "socket-snapshot",
    samplingSeconds: 15,
    historySeconds: 900,
    groups: [{ key: "net:[1]",
        containers: [{ id: "a",
            name: "app",
            stack: "demo",
            service: "app" }],
        gluetun: false,
        status: "available",
        partial: false,
        connections: [{ protocol: "tcp",
            family: 4,
            localAddress: "10.0.0.2",
            localPort: 50000,
            remoteAddress: "8.8.8.8",
            remotePort: 443,
            state: "ESTABLISHED",
            scope: "public",
            firstSeen: at,
            lastSeen: at,
            geo: null }] }] });
test("durable opt-in collects without any browser, reads never scan, restart restores settings/history", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "network-map-"));
    let calls = 0;
    const manager = new NetworkMapManager(path.join(dir, "state.json"), () => true, async include => {
        assert.equal(include, true);
        calls++;
        return snapshot();
    }, 20);
    let restored: NetworkMapManager | undefined;
    try {
        await manager.start();
        await manager.state();
        assert.equal(calls, 0);
        await manager.configure({ enabled: true,
            includeGluetun: true });
        const deadline = Date.now() + 2000;
        while (calls < 2 && Date.now() < deadline) {
            await delay(10);
        }
        assert.ok(calls >= 2);
        await manager.sample();
        manager.stop();
        const old = await manager.state();
        assert.equal(old.historySnapshot.groups[0].connections[0].observations! >= 2, true);
        restored = new NetworkMapManager(path.join(dir, "state.json"), () => true, async () => {
            throw new Error("offline");
        }, 100000);
        await restored.start();
        const state = await restored.state();
        assert.deepEqual(state.settings, { enabled: true,
            includeGluetun: true });
        assert.ok(state.snapshot);
        await restored.sample();
        assert.equal((await restored.state()).lastError, true);
        assert.equal((await restored.state()).snapshot!.capturedAt, old.snapshot!.capturedAt);
        await restored.configure({ enabled: false,
            includeGluetun: true });
        assert.equal((await restored.state()).settings.enabled, false);
    } finally {
        manager.stop();
        restored?.stop();
        await rm(dir, { recursive: true,
            force: true });
    }
});
test("disable during an in-flight sample discards the result and does not restart polling", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "network-map-"));
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => {
        entered = resolve;
    });
    const barrier = new Promise<void>(resolve => {
        release = resolve;
    });
    const manager = new NetworkMapManager(path.join(dir, "state.json"), () => true, async () => {
        entered();
        await barrier;
        return snapshot();
    }, 20);
    try {
        await manager.configure({ enabled: true,
            includeGluetun: false });
        const pending = manager.sample();
        await started;
        await manager.configure({ enabled: false,
            includeGluetun: false });
        release();
        await pending;
        await delay(40);
        assert.equal((await manager.state()).snapshot, null);
        assert.equal((await manager.state()).collecting, false);
    } finally {
        manager.stop();
        await rm(dir, { recursive: true,
            force: true });
    }
});
test("history expires after 24 hours and enabling an unconfigured collector is rejected", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "network-map-"));
    let now = Date.now();
    const manager = new NetworkMapManager(path.join(dir, "state.json"), () => true, async () => snapshot(now / 1000), 100000, () => now);
    const missing = new NetworkMapManager(path.join(dir, "missing.json"), () => false, async () => snapshot());
    try {
        await manager.configure({ enabled: true,
            includeGluetun: false });
        await manager.sample();
        await manager.configure({ enabled: false,
            includeGluetun: false });
        now += 86401000;
        assert.equal((await manager.state()).historySnapshot.groups.length, 0);
        await assert.rejects(missing.configure({ enabled: true,
            includeGluetun: false }));
    } finally {
        manager.stop();
        missing.stop();
        await rm(dir, { recursive: true,
            force: true });
    }
});

test("history stays capped across successive snapshots", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "network-map-"));
    let generation = 0;
    const manager = new NetworkMapManager(path.join(dir, "state.json"), () => true, async () => {
        const next = snapshot();
        const firstPort = 10000 + generation++ * 5000;
        next.groups[0].connections = Array.from({ length: 5000 }, (_, i) => ({ ...next.groups[0].connections[0],
            remotePort: firstPort + i }));
        return next;
    }, 100000);
    try {
        await manager.configure({ enabled: true,
            includeGluetun: false });
        await manager.sample();
        await manager.sample();
        await manager.sample();
        const state = await manager.state();
        assert.equal(state.historySnapshot.groups[0].connections.length, 10000);
        assert.ok(state.historySnapshot.groups[0].connections.every(row => row.remotePort >= 15000));
    } finally {
        manager.stop();
        await rm(dir, { recursive: true,
            force: true });
    }
});
