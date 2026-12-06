import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import rateLimit from "express-rate-limit";
import http from "node:http";
import jwt from "jsonwebtoken";
import { R } from "redbean-node";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPortabaseRouter } from "./portabase-router";
import { requireHttpAuth } from "../auth";
import { passwordVersionFingerprint } from "../password-hash";
import { Stack } from "../stack";
import { AuditLogger } from "../audit-log";
import type { DockgeServer } from "../dockge-server";

test("Portabase routes require current administrator authentication and never disclose the key", async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "portabase-router-"));
    const oldMode = process.env.DOCKGE_AUTH_MODE;
    process.env.DOCKGE_AUTH_MODE = "local";
    t.after(async () => {
        if (oldMode === undefined) {
            delete process.env.DOCKGE_AUTH_MODE;
        } else {
            process.env.DOCKGE_AUTH_MODE = oldMode;
        }
        await fs.rm(dir, { recursive: true,
            force: true });
    });
    let role = "admin";
    t.mock.method(R, "findOne", async () => ({ username: "tester",
        password: "fixture-hash",
        role,
        twofa_version: 0 }));
    t.mock.method(Stack, "getStackList", async () => new Map([[ "app", {} as Stack ]]));
    t.mock.method(AuditLogger, "getInstance", () => ({ logFromRequest: async () => {} }));
    const secret = "jwt-test-secret";
    const token = jwt.sign({ username: "tester",
        h: passwordVersionFingerprint("fixture-hash", secret) }, secret);
    const app = express();
    app.use(express.json());
    app.use(rateLimit({ windowMs: 60000,
        limit: 100 }));
    app.use((req, res, next) => {
        requireHttpAuth(req, res, next, secret).catch(next);
    });
    app.use("/portabase", createPortabaseRouter({ config: { dataDir: dir } } as DockgeServer));
    const server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
        server.closeAllConnections();
        await new Promise<void>(resolve => server.close(() => resolve()));
    });
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/portabase`;
    const headers = { authorization: `Bearer ${token}`,
        "Content-Type": "application/json" };
    assert.equal((await fetch(url + "/settings")).status, 401);
    role = "restricted";
    assert.equal((await fetch(url + "/settings", { headers })).status, 401);
    assert.equal((await fetch(url + "/settings", { method: "POST",
        headers,
        body: "{}" })).status, 401);
    role = "admin";
    const config = { enabled: true,
        url: "https://portabase.example",
        apiKey: "private-api-key",
        timeoutSeconds: 30,
        bindings: [] };
    const saved = await fetch(url + "/settings", { method: "POST",
        headers,
        body: JSON.stringify(config) });
    assert.equal(saved.status, 200);
    assert.equal((await saved.text()).includes("private-api-key"), false);
    const read = await fetch(url + "/settings", { headers });
    assert.equal((await read.text()).includes("private-api-key"), false);
    const invalid = await fetch(url + "/settings", { method: "POST",
        headers,
        body: JSON.stringify({ ...config,
            bindings: [{ stack: "unknown" }] }) });
    assert.equal(invalid.status, 400);
    const noConfirmation = await fetch(url + "/databases/11111111-1111-4111-8111-111111111111/backups", { method: "POST",
        headers,
        body: "{}" });
    assert.equal(noConfirmation.status, 400);
    assert.equal((await noConfirmation.json()).message, "portabase.confirmationRequired");
});
