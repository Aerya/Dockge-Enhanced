import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { collectorCompose, collectorHostRoot } from "./network-map-install";

test("collector mount resolves the most specific bind and never exposes Dockge data", () => {
    const host = collectorHostRoot({ Mounts: [{ Type: "bind",
        Source: "/srv",
        Destination: "/app" }, { Type: "bind",
        Source: "/srv/private dockge",
        Destination: "/app/data" }] }, "/app/data");
    assert.equal(host, "/srv/private dockge/network-map");
    const config = parse(collectorCompose(host)).services.collector;
    assert.equal(config.network_mode, "none");
    assert.equal(config.read_only, true);
    assert.equal(config.ports, undefined);
    assert.equal(config.privileged, undefined);
    assert.deepEqual(config.cap_drop, [ "ALL" ]);
    assert.deepEqual(config.cap_add, [ "SYS_PTRACE" ]);
    assert.deepEqual(config.volumes.map((v: { source: string }) => v.source), [ "/proc", host + "/runtime", host + "/geo" ]);
    assert.equal(config.volumes[0].read_only, true);
    assert.equal(config.volumes[2].read_only, true);
});
test("nested data directories resolve correctly; unsupported storage fails closed", () => {
    assert.equal(collectorHostRoot({ Mounts: [{ Type: "bind",
        Source: "/srv/dockge",
        Destination: "/app" }] }, "/app/custom/data"), "/srv/dockge/custom/data/network-map");
    assert.throws(() => collectorHostRoot({ Mounts: [{ Type: "volume",
        Source: "/var/lib/docker/volumes/private/_data",
        Destination: "/app/data" }] }, "/app/data"), /unsupportedStorage/);
    assert.throws(() => collectorHostRoot({ Mounts: [{ Type: "bind",
        Source: "/srv/private",
        Destination: "/app/data-other" }] }, "/app/data"), /unsupportedStorage/);
    assert.throws(() => collectorHostRoot({}, "/app/data"), /unsupportedStorage/);
});

import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DockgeServer } from "./dockge-server";
import type { DockgeSocket } from "./util-server";
import { installMapCollector, mapInstallState } from "./network-map-install";
import { managedMapPaths } from "./network-map-transport";

test("installation is coalesced, deployed on the selected server, verified before readiness, and retriable", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "map-install-"));
    const server = { config: { dataDir: path.join(root, "data") },
        stacksDir: path.join(root, "stacks"),
        sendStackList: async () => {} } as unknown as DockgeServer;
    const socket = {} as DockgeSocket;
    let deployments = 0;
    let saves = 0;
    let capabilities = { cpuQuota: true,
        cpuShares: true,
        pidsLimit: true };
    let authorized = true;
    let allowProbe = false;
    let release!: () => void;
    const wait = new Promise<void>(resolve => {
        release = resolve;
    });
    let composeText = "";
    const stack = {
        get composeYAML() {
            return composeText;
        },
        composeENV: "KEEP=original-value",
        setComposeContent: (value: string, env: string) => {
            assert.equal(env, "KEEP=original-value");
            composeText = value;
        },
        getComposeConfigTexts: () => [ composeText ],
        save: async () => {
            saves++;
            await mkdir(path.join(server.stacksDir, "dockge-network-map"), { recursive: true });
        },
        deploy: async (target: DockgeSocket) => {
            assert.equal(target, socket);
            deployments++;
            return 0;
        },
    };
    const runtime = {
        capabilities: async () => capabilities,
        inspect: async () => ({ Mounts: [{ Type: "bind",
            Source: "/host/data",
            Destination: server.config.dataDir }] }),
        createStack: (target: DockgeServer, name: string, compose: string) => {
            assert.equal(target, server);
            assert.equal(name, "dockge-network-map");
            composeText = compose;
            return stack;
        },
        getStack: async () => stack,
        projectExists: async () => false,
        download: async () => {
            await wait;
        },
        probe: async (_dir: string, body: unknown) => {
            assert.deepEqual(body, { containers: [],
                includeGluetun: false });
            if (!allowProbe) {
                throw new Error("Unavailable");
            }
            return { groups: [] };
        },
        pause: async () => {},
    };
    const authorize = async () => {
        if (!authorized) {
            throw new Error("Revoked");
        }
    };
    const finish = async () => {
        for (let i = 0; i < 200; i++) {
            if ([ "ready", "failed" ].includes(mapInstallState(server).phase)) {
                return;
            }
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        assert.fail("Installation did not finish");
    };
    try {
        installMapCollector(server, socket, authorize, runtime);
        installMapCollector(server, socket, authorize, runtime);
        await assert.rejects(readFile(managedMapPaths(server.config.dataDir).ready));
        release();
        await finish();
        assert.equal(deployments, 1);
        assert.equal(mapInstallState(server).reason, "healthFailed");
        await assert.rejects(readFile(managedMapPaths(server.config.dataDir).ready));
        // Retry must not deploy after the administrator has been revoked.
        authorized = false;
        installMapCollector(server, socket, authorize, runtime);
        await finish();
        assert.equal(deployments, 1);
        authorized = true;
        capabilities = { cpuQuota: false,
            cpuShares: true,
            pidsLimit: false };
        allowProbe = true;
        installMapCollector(server, socket, authorize, runtime);
        await finish();
        assert.equal(deployments, 2);
        assert.equal(saves, 2);
        const migrated = parse(composeText).services.collector;
        assert.equal(migrated.cpus, undefined);
        assert.equal(migrated.cpu_shares, 512);
        assert.equal(migrated.pids_limit, undefined);
        assert.equal(mapInstallState(server).phase, "ready");
        assert.equal(await readFile(managedMapPaths(server.config.dataDir).ready, "utf8"), "1\n");
        installMapCollector(server, socket, authorize, runtime);
        assert.equal(deployments, 2);
        await rm(managedMapPaths(server.config.dataDir).ready);
        composeText += "# user modification\n";
        installMapCollector(server, socket, authorize, runtime);
        await finish();
        assert.equal(mapInstallState(server).reason, "stackConflict");
        assert.equal(saves, 2);
        assert.equal(deployments, 2);
    } finally {
        await rm(root, { recursive: true,
            force: true });
    }
});

test("unsupported kernel limits are omitted without widening collector privileges", () => {
    const config = parse(collectorCompose("/srv/map", { cpuQuota: false,
        cpuShares: false,
        pidsLimit: false })).services.collector;
    assert.equal(config.cpus, undefined);
    assert.equal(config.cpu_shares, undefined);
    assert.equal(config.pids_limit, undefined);
    assert.equal(config.mem_limit, "192m");
    assert.equal(config.network_mode, "none");
    assert.equal(config.read_only, true);
    assert.deepEqual(config.cap_drop, [ "ALL" ]);
    assert.deepEqual(config.cap_add, [ "SYS_PTRACE" ]);
});
