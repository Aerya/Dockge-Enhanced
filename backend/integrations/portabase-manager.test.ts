import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { PortabaseManager, portabaseOrigin } from "./portabase-manager";

const databaseId = "11111111-1111-4111-8111-111111111111";
const backupId = "22222222-2222-4222-8222-222222222222";
const secret = "private-test-api-key";
async function fixture(t: TestContext) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "portabase-test-"));
    const calls: string[] = [];
    const states = [ "waiting", "ongoing", "success" ];
    let status = 200;
    let wrongId = false;
    let redirect = false;
    let oversized = false;
    const server = http.createServer((req, res) => {
        calls.push(`${req.method} ${req.url}`);
        assert.equal(req.headers["x-api-key"], secret);
        assert.equal(req.url?.includes(secret), false);
        if (redirect) {
            res.writeHead(302, { Location: "/stolen" });
            res.end();
            return;
        }
        if (oversized) {
            res.end("x".repeat(2 * 1024 * 1024 + 1));
            return;
        }
        if (status !== 200) {
            res.writeHead(status);
            res.end(JSON.stringify({ error: secret }));
            return;
        }
        res.setHeader("Content-Type", "application/json");
        const row = { id: wrongId ? databaseId : backupId,
            databaseId,
            status: req.method === "POST" ? "waiting" : states.length > 1 ? states.shift() : states[0],
            createdAt: "2026-12-06T12:00:00Z",
            config: { password: secret } };
        const data = req.url === "/api/v1/databases" ? [{ id: databaseId,
            name: "Test DB",
            dbms: "postgresql",
            config: { password: secret } }] : req.url?.endsWith("/backup") && req.method === "GET" ? [ row ] : row;
        res.end(JSON.stringify({ data }));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
        server.closeAllConnections();
        await new Promise<void>(resolve => server.close(() => resolve()));
        await fs.rm(dir, { recursive: true,
            force: true });
    });
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const manager = new PortabaseManager(dir, 1);
    const config = { enabled: true,
        url,
        apiKey: secret,
        timeoutSeconds: 30,
        bindings: [{ stack: "app",
            databaseId,
            beforeUpdate: true }] };
    await manager.save(config);
    return { dir,
        manager,
        config,
        calls,
        states,
        setStatus: (value: number) => {
            status = value;
        },
        wrong: () => {
            wrongId = true;
        },
        redirect: () => {
            redirect = true;
        },
        oversized: () => {
            oversized = true;
        } };
}

test("origin rejects credential URLs, queries, paths and unsupported schemes", () => {
    for (const url of [ "ftp://host", "https://user:pass@host", "https://host/path", "https://host/?token=x", "https://host/#x" ]) {
        assert.throws(() => portabaseOrigin(url));
    }
    assert.equal(portabaseOrigin("http://localhost:3000/"), "http://localhost:3000");
});
test("private atomic config, sanitized inventory and backup history", async t => {
    const f = await fixture(t);
    assert.equal((await fs.stat(path.join(f.dir, "portabase-settings.json"))).mode & 0o777, 0o600);
    assert.equal(JSON.stringify(await f.manager.settings()).includes(secret), false);
    assert.equal(JSON.stringify(await f.manager.databases()).includes(secret), false);
    assert.equal(JSON.stringify(await f.manager.history(databaseId)).includes(secret), false);
    await f.manager.save({ ...f.config,
        apiKey: "" });
    assert.equal((await f.manager.databases()).length, 1);
    await assert.rejects(f.manager.save({ ...f.config,
        url: "http://localhost:12345",
        apiKey: "" }), /credentialsRequired/);
});
test("guard waits for the exact newly queued backup and unassociated stacks do nothing", async t => {
    const f = await fixture(t);
    await f.manager.beforeUpdate("other");
    assert.equal(f.calls.length, 0);
    await f.manager.beforeUpdate("app");
    assert.equal(f.calls.filter(call => call.startsWith("POST")).length, 1);
    assert.equal(f.calls.filter(call => call.endsWith(backupId)).length, 3);
});
test("failed backup blocks update and releases the operation lock", async t => {
    const f = await fixture(t);
    f.states.splice(0, f.states.length, "failed");
    await assert.rejects(f.manager.beforeUpdate("app"), /backupFailed/);
    assert.equal((await f.manager.settings()).busy, false);
});
test("disabled integration with retained bindings cannot silently bypass protection", async t => {
    const f = await fixture(t);
    await f.manager.save({ ...f.config,
        enabled: false });
    await assert.rejects(f.manager.beforeUpdate("app"), /disabled/);
    assert.equal(f.calls.length, 0);
});
test("HTTP failures never leak secrets or retry POST", async t => {
    const f = await fixture(t);
    for (const code of [ 401, 403, 409, 429, 500 ]) {
        f.setStatus(code);
        const before = f.calls.length;
        await assert.rejects(f.manager.beforeUpdate("app"), error => error instanceof Error && !JSON.stringify(error).includes(secret) && /^portabase\./.test(error.message));
        assert.equal(f.calls.length - before, 1);
    }
});
test("redirects are refused without forwarding the key and oversized bodies are bounded", async t => {
    const f = await fixture(t);
    f.redirect();
    await assert.rejects(f.manager.databases(), /requestFailed/);
    assert.deepEqual(f.calls, [ "GET /api/v1/databases" ]);
    const g = await fixture(t);
    g.oversized();
    await assert.rejects(g.manager.databases(), /invalidResponse/);
});
test("invalid bindings and timeouts are rejected", async t => {
    const f = await fixture(t);
    for (const timeoutSeconds of [ 0, 29, 3601, NaN ]) {
        await assert.rejects(f.manager.save({ ...f.config,
            timeoutSeconds }), /invalidSettings/);
    }
    await assert.rejects(f.manager.save({ ...f.config,
        bindings: [ ...f.config.bindings, ...f.config.bindings ] }), /invalidSettings/);
    await assert.rejects(f.manager.run("../secret"), /invalidId/);
});
test("corrupt saved configuration blocks updates", async t => {
    const f = await fixture(t);
    await fs.writeFile(path.join(f.dir, "portabase-settings.json"), secret);
    await assert.rejects(f.manager.beforeUpdate("app"), /configError/);
});
test("mismatched backup response never authorizes an update", async t => {
    const f = await fixture(t);
    // Change the returned identifier only after the POST has selected its backup.
    const originalFetch = globalThis.fetch;
    t.mock.method(globalThis, "fetch", async (...args: Parameters<typeof fetch>) => {
        const result = await originalFetch(...args);
        if (args[1]?.method === "POST") {
            f.wrong();
        }
        return result;
    });
    await assert.rejects(f.manager.beforeUpdate("app"), /invalidResponse/);
});
test("pending backup times out and concurrent config/backup mutations are rejected", async t => {
    const f = await fixture(t);
    f.states.splice(0, f.states.length, "ongoing");
    const running = f.manager.beforeUpdate("app");
    while (!f.calls.length) {
        await new Promise(resolve => setTimeout(resolve, 1));
    }
    await assert.rejects(f.manager.run(databaseId), /busy/);
    await assert.rejects(f.manager.save(f.config), /busy/);
    const realNow = Date.now;
    t.mock.method(Date, "now", () => realNow() + 31000);
    await assert.rejects(running, /timeout/);
    assert.equal((await f.manager.settings()).busy, false);
});
