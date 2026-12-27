import test, { mock } from "node:test";
import assert from "node:assert/strict";
import yaml from "yaml";
import { applyStackTransferMappings, listTransferJobs, markRunningTransferJobsInterrupted, registryAccessIssueForError, StackTransferMount, suggestTargetSource, transferSpaceIssue } from "./stack-transfer";
import { Settings } from "../settings";

function mount(overrides: Partial<StackTransferMount> = {}): StackTransferMount {
    return {
        id: "0-app-/data",
        service: "app",
        type: "bind",
        source: "/srv/apps/demo/data",
        target: "/data",
        readOnly: false,
        external: false,
        size: null,
        targetSource: "/mnt/apps/demo/data",
        confidence: "high",
        reason: "path-rule",
        ...overrides,
    };
}

test("uses the longest matching path rule", () => {
    assert.deepEqual(suggestTargetSource({ type: "bind",
        source: "/srv/apps/demo/data" }, [
        { sourcePrefix: "/srv",
            targetPrefix: "/storage" },
        { sourcePrefix: "/srv/apps",
            targetPrefix: "/mnt/apps" },
    ]), {
        targetSource: "/mnt/apps/demo/data",
        confidence: "high",
        reason: "path-rule",
    });
});

test("requires manual review for an unmapped absolute bind", () => {
    assert.equal(suggestTargetSource({ type: "bind",
        source: "/unknown/data" }, []).confidence, "manual");
});

test("offers a planned credential transfer only for a matching source registry", () => {
    const transferable = registryAccessIssueForError("ghcr.io/aerya/private:latest", "unauthorized", new Set([ "ghcr.io" ]), new Set([ "ghcr.io" ]));
    assert.equal(transferable.code, "registry-auth-transfer-planned");
    assert.equal(transferable.severity, "warning");
    assert.equal(transferable.params?.transferable, "true");

    const unavailable = registryAccessIssueForError("ghcr.io/aerya/private:latest", "authentication required", new Set(), new Set());
    assert.equal(unavailable.code, "registry-auth-required");
    assert.equal(unavailable.severity, "error");
    assert.equal(unavailable.params?.transferable, "false");
});

test("offers a source image copy when any registry retrieval fails", () => {
    const available = registryAccessIssueForError("postgres:15-alpine", "429 Too Many Requests", new Set(), new Set(), new Set([ "postgres:15-alpine" ]), new Set());
    assert.equal(available.code, "image-transfer-available");
    assert.equal(available.severity, "error");
    assert.equal(available.params?.imageTransferable, "true");

    const planned = registryAccessIssueForError("local/app:dev", "manifest unknown", new Set(), new Set(), new Set([ "local/app:dev" ]), new Set([ "local/app:dev" ]));
    assert.equal(planned.code, "image-transfer-planned");
    assert.equal(planned.severity, "warning");
});

test("blocks a registry rate limit when the source has no image copy", () => {
    const issue = registryAccessIssueForError("redis:7-alpine", "429 Too Many Requests", new Set(), new Set());
    assert.equal(issue.code, "registry-rate-limited");
    assert.equal(issue.severity, "error");
});

test("supports a root path mapping rule", () => {
    assert.equal(suggestTargetSource({ type: "bind",
        source: "/srv/app/data" }, [{
        sourcePrefix: "/",
        targetPrefix: "/mnt/host",
    }]).targetSource, "/mnt/host/srv/app/data");
});

test("adds bind overrides without replacing existing override settings", () => {
    const result = yaml.parse(applyStackTransferMappings("services:\n  app:\n    environment:\n      MODE: prod\n", [ mount() ]));
    assert.equal(result.services.app.environment.MODE, "prod");
    assert.deepEqual(result.services.app.volumes, [ "/mnt/apps/demo/data:/data" ]);
});

test("maps a custom named volume to an explicit Docker volume name", () => {
    const result = yaml.parse(applyStackTransferMappings("", [ mount({
        type: "volume",
        source: "database",
        targetSource: "restored_database",
    }) ]));
    assert.deepEqual(result.services.app.volumes, [ "dockge_transfer_0:/data" ]);
    assert.equal(result.volumes.dockge_transfer_0.name, "restored_database");
});

test("preserves external volume semantics when its Docker name is remapped", () => {
    const result = yaml.parse(applyStackTransferMappings("", [ mount({
        type: "volume",
        source: "database",
        targetSource: "shared_database",
        external: true,
    }) ]));
    assert.deepEqual(result.volumes.dockge_transfer_0, {
        name: "shared_database",
        external: true,
    });
});

test("keeps the original override byte-for-byte when no mapping changes", () => {
    const original = "# keep this comment\nservices: {}\n";
    assert.equal(applyStackTransferMappings(original, [ mount({ targetSource: "/srv/apps/demo/data" }) ]), original);
});

test("persists interrupted jobs as automatically resumable after restart", async () => {
    const now = new Date().toISOString();
    const memory = new Map<string, unknown>([[ "stackTransferJobs", [{
        id: "transfer-resume-1",
        operation: "copy",
        sourceEndpoint: "",
        sourceStackName: "source",
        targetName: "target",
        status: "running",
        phase: "restoring-initial-data",
        progress: 65,
        logs: [],
        resumable: true,
        createdAt: now,
        updatedAt: now,
    }]]]);
    mock.method(Settings, "get", async (key: string) => memory.get(key));
    mock.method(Settings, "set", async (key: string, value: unknown) => {
        memory.set(key, value);
    });
    try {
        assert.equal(await markRunningTransferJobsInterrupted(), 1);
        const [ job ] = await listTransferJobs();
        assert.equal(job.status, "interrupted");
        assert.equal(job.resumable, true);
        assert.equal(job.progress, 65);
        assert.match(job.error || "", /retry with the same transfer id/);
    } finally {
        mock.restoreAll();
    }
});

test("unknown transfer sizes warn without hiding a known space shortage", () => {
    const mb = 1024 * 1024;
    const known = mount({ transferData: true,
        size: 2 * mb });
    const unknown = mount({ transferData: true });
    const request = { dataTransfer: true,
        mappings: [ known, unknown ] };
    const partial = transferSpaceIssue(request, 4 * mb);
    assert.equal(partial.code, "space-incomplete");
    assert.equal(partial.severity, "warning");
    assert.equal(transferSpaceIssue(request, 2 * mb).code, "space-insufficient");
    assert.equal(transferSpaceIssue({ ...request,
        overwriteExisting: true }, 4 * mb).severity, "error");
    assert.equal(transferSpaceIssue({ ...request,
        dataTransfer: false }, 4 * mb).code, "space-available");
    assert.equal(transferSpaceIssue({ ...request,
        mappings: [ known, mount() ] }, 4 * mb).code, "space-available");
});
