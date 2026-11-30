import test from "node:test";
import assert from "node:assert/strict";
import { buildAppriseEndpoint } from "./apprise";

test("construit un endpoint Apprise HTTP explicite", () => {
    assert.equal(buildAppriseEndpoint("http://apprise:8000"), "http://apprise:8000/notify/");
    assert.equal(buildAppriseEndpoint("http://192.168.0.20:8000"), "http://192.168.0.20:8000/notify/");
    assert.equal(buildAppriseEndpoint("https://notify.example.test/base/"), "https://notify.example.test/base/notify/");
});

test("rejette les variantes d’URL Apprise ambiguës", () => {
    assert.throws(() => buildAppriseEndpoint("file:///etc/passwd"), /invalide/);
    assert.throws(() => buildAppriseEndpoint("https://user:secret@example.test"), /invalide/);
    assert.throws(() => buildAppriseEndpoint("https://example.test?next=http://127.0.0.1"), /invalide/);
    assert.equal(buildAppriseEndpoint("https://example.test/%2e%2e/admin"), "https://example.test/admin/notify/");
    assert.throws(() => buildAppriseEndpoint("https://-bad.example/path"), /invalide/);
});

// Exercise the real HTTP payload used by backup notifications, not a mocked serializer.
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AppriseNotifier } from "./apprise";
import { BackupManager } from "../watchers/backup-manager";

test("empty stateless channels never send a request", async () => {
    for (const urls of [[], [ "", "  ", "\n" ]]) {
        const notifier = new AppriseNotifier("http://127.0.0.1:1", urls);
        assert.equal(notifier.isConfigured, false);
        assert.equal(await notifier.send({ title: "backup",
            body: "completed" }), false);
    }
});

test("backup notifications use saved channel URLs and remain disabled when cleared", async t => {
    const requests: { url: string;
        payload: Record<string, unknown> }[] = [];
    const server = createServer(async (req, res) => {
        let body = "";
        for await (const chunk of req) {
            body += chunk;
        }
        requests.push({ url: req.url!,
            payload: JSON.parse(body) });
        res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const root = await mkdtemp(path.join(os.tmpdir(), "dockge-apprise-backup-"));
    t.after(async () => {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        await rm(root, { recursive: true,
            force: true });
    });
    const address = server.address() as { port: number };
    const serverUrl = `http://127.0.0.1:${address.port}`;
    await writeFile(path.join(root, "watcher-settings.json"), JSON.stringify({ appriseServerUrl: serverUrl,
        appriseUrls: [ "tgram://images-only/channel" ] }));
    const manager = new BackupManager(undefined, root);
    manager.restart = () => {};
    await manager.saveSettings({ appriseUrls: [ " tgram://backup-only/channel ", "ntfy://example.test/backup" ] });
    const recreated = new BackupManager(undefined, root);
    await recreated.loadSettings();
    const loader = recreated as unknown as { loadAppriseNotifier(): Promise<AppriseNotifier | null> };
    const notifier = await loader.loadAppriseNotifier();
    assert.ok(notifier);
    assert.equal(await notifier.send({ title: "Backup completed",
        body: "Snapshot created",
        type: "success" }), true);
    assert.deepEqual(requests, [{ url: "/notify/",
        payload: {
            title: "Backup completed",
            body: "Snapshot created",
            type: "success",
            format: "markdown",
            urls: "tgram://backup-only/channel,ntfy://example.test/backup",
        } }]);
    recreated.settings.appriseUrls = [];
    assert.equal(await loader.loadAppriseNotifier(), null, "image URLs must not enable backup notifications");
    assert.equal(requests.length, 1);
});

test("Apprise HTTP failures do not print provider responses or destination credentials", async t => {
    const errors: unknown[][] = [];
    t.mock.method(console, "error", (...args: unknown[]) => errors.push(args));
    const server = createServer((_req, res) => res.writeHead(400).end("tgram://private-token/chat"));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(async () => {
        server.closeAllConnections();
        await new Promise<void>(resolve => server.close(() => resolve()));
    });
    const { port } = server.address() as { port: number };
    const notifier = new AppriseNotifier(`http://127.0.0.1:${port}`, [ "tgram://private-token/chat" ]);
    assert.equal(await notifier.send({ title: "test",
        body: "test" }), false);
    assert.deepEqual(errors, [[ "[AppriseNotifier] HTTP error: 400" ]]);
});
