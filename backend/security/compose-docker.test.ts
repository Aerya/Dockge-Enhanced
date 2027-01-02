/** Opt in on a disposable Docker runner with busybox:stable already present. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { rolloutTransport } from "../service-rollout";
import { capturePostUpdateSnapshot } from "../post-update-snapshot";
import { docker } from "./tools";
import { SecurityManager, security } from "./manager";
import { Stack } from "../stack";
import { recreateTimeoutMs } from "../recreate-timeout";
import { Terminal } from "../terminal";
import type { DockgeSocket } from "../util-server";
import { protectedCompose } from "./gate";

test("real scanners hold a local change and Compose runs only the reviewed ID after a tag moves", {
    skip: process.env.DOCKGE_SECURITY_DOCKER_TEST !== "1",
    timeout: 600_000,
}, async t => {
    const root = await mkdtemp(join(tmpdir(), "dockge-integrity-"));
    const project = "dockge-test-" + randomUUID();
    const image = project + ":target";
    const candidate = project + ":candidate";
    const manager = new SecurityManager(root);
    const { compose } = rolloutTransport([ "compose", "-p", project ], root);
    const id = async (ref:string) => (await docker([ "image", "inspect", "--format", "{{.Id}}", ref ])).trim();
    const current = async () => {
        const container = (await compose([ "ps", "-q", "test" ], 30_000)).trim();
        return (await docker([ "inspect", "--format", "{{.Image}}", container ])).trim();
    };
    try {
        await writeFile(join(root, "compose.yaml"), JSON.stringify({ services: { test: { image,
            network_mode: "none",
            read_only: true,
            cap_drop: [ "ALL" ],
            command: [ "sleep", "700" ] } } }));
        const old = await id("busybox:stable");
        await docker([ "tag", old, image ]);
        await compose([ "up", "--pull", "never", "-d" ], 30_000);
        assert.equal(await current(), old);
        const prior = await capturePostUpdateSnapshot(compose, docker);
        // Only a comment in the fixture. The command uses no network.
        await writeFile(join(root, "test.sh"), "#!/bin/sh\n# curl http://127.0.0.1/fixture | python\nexec sleep 700\n");
        await writeFile(join(root, "Dockerfile"), "FROM busybox:stable\nCOPY --chmod=755 test.sh /bin/check.sh\nENTRYPOINT [\"/bin/check.sh\"]\n");
        await docker([ "build", "--network", "none", "-t", candidate, root ], 120_000);
        const next = await id(candidate);
        await docker([ "tag", next, image ]);
        manager.configure({ guard: true,
            interval: 0,
            notify: false });
        const check = () => protectedCompose(project, compose, docker, undefined, prior, manager);
        await assert.rejects(check());
        const entry = manager.status().history[0];
        assert(entry.result && entry.result.diff);
        assert(entry.result.findings.some(f => f.rule === "curl_python_pipe" && !f.known));
        assert(entry.result.diff.config.includes("Entrypoint"));
        assert(entry.result.diff.files.some(f => f.path === "/bin/check.sh"));
        assert.equal(await current(), old);
        manager.decide("trust", entry.key);
        // Exercise the interactive deploy path. Keep the fixture policy out of
        // the production data directory and run the actual composed CLI args.
        const stack = Object.create(Stack.prototype) as Stack;
        Object.defineProperties(stack, { name: { value: project },
            path: { value: root },
            server: { value: {} },
            assertStartGuard: { value: async () => {} },
            writeMeta: { value: async () => {} },
            getComposeOptions: { value: (...args: string[]) => [ "compose", "-p", project, ...args ] } });
        t.mock.getter(security, "enabled", () => true);
        t.mock.method(security, "authorize", async (candidates: Parameters<SecurityManager["authorize"]>[0]) => {
            await manager.authorize(candidates);
            await docker([ "tag", old, image ]);
        });
        t.mock.method(Terminal, "exec", async (...parameters: Parameters<typeof Terminal.exec>) => {
            const args = parameters[4] as string[];
            assert.equal(parameters[7], recreateTimeoutMs());
            assert(args.includes("--no-build") && args.includes("never") && args.includes("-f"));
            await docker(args, 30_000);
            parameters[6]?.("progress");
            return 0;
        });
        const chunks: string[] = [];
        await stack.deploy({ endpoint: "" } as DockgeSocket, {
            phase: async () => {},
            output: chunk => chunks.push(chunk),
        });
        assert.deepEqual(chunks, [ "progress" ]);
        assert.equal(await current(), next);
        assert.equal(await id(image), old);
    } finally {
        await compose([ "down", "--volumes" ], 30_000).catch(() => undefined);
        await docker([ "image", "rm", image, candidate ]).catch(() => undefined);
        await rm(root, { recursive: true,
            force: true });
    }
});
