import test from "node:test";
import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { composeHelperDockerArgs } from "./sidecar-docker";

const proxy = { DOCKER_HOST: "tcp://socket-proxy:2375",
    DOCKGE_DOCKER_SOCKET: "/absent/docker.sock" };
const inspected = { NetworkSettings: { Networks: { frontend: {},
    proxy: {} } } };

test("external Compose helper reaches a proxy on a secondary network without a socket", async () => {
    assert.deepEqual(await composeHelperDockerArgs(inspected, proxy), [
        "--network", "frontend", "--network", "proxy", "-e", "DOCKER_HOST=tcp://socket-proxy:2375",
    ]);
});

test("proxy configuration failures never fall back to a Unix socket", async () => {
    await assert.rejects(composeHelperDockerArgs({}, proxy), /network/);
    for (const DOCKER_HOST of [ "ssh://example", "tcp://localhost:2375", "tcp://[::1]:2375", "tcp://proxy", "tcp://user:pass@proxy:2375" ]) {
        await assert.rejects(composeHelperDockerArgs(inspected, { DOCKER_HOST }), /DOCKER_HOST/);
    }
    await assert.rejects(composeHelperDockerArgs({ NetworkSettings: { Networks: { none: {} } } }, proxy), /Unsupported/);
});

test("verified TLS requires mounted certificates and shares them read-only", async () => {
    const env = { ...proxy,
        DOCKER_TLS_VERIFY: "1",
        DOCKER_CERT_PATH: "/certs/client" };
    await assert.rejects(composeHelperDockerArgs(inspected, env), /DOCKER_CERT_PATH/);
    const args = await composeHelperDockerArgs({ ...inspected,
        Mounts: [{ Type: "bind",
            Destination: "/certs",
            Source: "/srv/certs" }] }, env);
    assert.deepEqual(args.slice(-6), [ "-v", "/srv/certs/client:/certs/client:ro", "-e", "DOCKER_TLS_VERIFY=1",
        "-e", "DOCKER_CERT_PATH=/certs/client" ]);
});

test("Unix helpers retain network isolation, group and socket mount", async () => {
    const socket = fileURLToPath(import.meta.url);
    for (const env of [{ DOCKGE_DOCKER_SOCKET: socket }, { DOCKER_HOST: `unix://${socket}` }]) {
        assert.deepEqual(await composeHelperDockerArgs({}, env), [
            "--network", "none", "--group-add", String((await stat(socket)).gid), "-v", `${socket}:/var/run/docker.sock`,
        ]);
    }
});

test("TLS keeps the Compose certificate variable including trailing separators", async () => {
    const mounts = [{ Type: "volume",
        Name: "client-certs",
        Destination: "/certs" }, { Type: "bind",
        Source: "/srv/certs",
        Destination: "/certs" }];
    for (const mount of mounts) {
        const args = await composeHelperDockerArgs({ ...inspected,
            Mounts: [ mount ] }, { ...proxy,
            DOCKER_TLS_VERIFY: "1",
            DOCKER_CERT_PATH: "/certs/" });
        assert.ok(args.includes(`${mount.Name ?? mount.Source}:/certs:ro`));
        assert.ok(args.includes("DOCKER_CERT_PATH=/certs/"));
    }
});

test("TLS rejects unsafe paths and unshareable volume subdirectories", async () => {
    for (const DOCKER_CERT_PATH of [ "/", "///", "certs/", "/other/../certs", "/certs/client/" ]) {
        await assert.rejects(composeHelperDockerArgs({ ...inspected,
            Mounts: [{ Type: "volume",
                Name: "client-certs",
                Destination: "/certs" }] }, { ...proxy,
            DOCKER_TLS_VERIFY: "1",
            DOCKER_CERT_PATH }), /DOCKER_CERT_PATH/);
    }
});

test("TLS cannot replace the state or caller-owned mounts", async () => {
    for (const dir of [ "/state", "/compose", "/data" ]) {
        await assert.rejects(composeHelperDockerArgs({ ...inspected,
            Mounts: [{ Type: "bind",
                Source: "/srv/certs",
                Destination: dir }] }, { ...proxy,
            DOCKER_TLS_VERIFY: "1",
            DOCKER_CERT_PATH: `${dir}/` }, [ "/compose/", "/data" ]), /conflicts with a reserved helper mount/);
    }
});
