import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { portabaseComposeDraft } from "./portabase-compose";

test("Portabase draft isolates metadata, requires secrets and exposes only the dashboard", () => {
    const draft = portabaseComposeDraft("http://192.168.1.10:8887", "a".repeat(64), "b".repeat(64));
    const doc = parse(draft.compose);
    assert.deepEqual(doc.services.portabase.ports, [ "8887:80" ]);
    assert.equal(doc.services.db.ports, undefined);
    assert.equal(doc.services.db.image, "postgres:17-alpine");
    assert.equal(doc.services.portabase.environment.API_ENABLED, "true");
    assert.equal(doc.services.portabase.depends_on.db.condition, "service_healthy");
    assert.equal(draft.compose.includes("docker.sock"), false);
    assert.equal(draft.compose.includes("a".repeat(64)), false);
    assert.match(draft.env, /PROJECT_URL=http:\/\/192.168.1.10:8887\n/);
    assert.deepEqual(Object.keys(doc.volumes), [ "portabase-data", "postgres-data" ]);
});
test("Portabase draft rejects unsafe origins and malformed secrets", () => {
    for (const address of [ "ftp://host:8887", "http://user:pass@host:8887", "http://host:8887/path", "http://host:8887?x=1", "http://host:8887#hash", "http://host", "http://host:22", "http://host:65536", "http://host:8887/\nPROJECT_SECRET=evil" ]) {
        assert.throws(() => portabaseComposeDraft(address, "a".repeat(64), "b".repeat(64)));
    }
    assert.throws(() => portabaseComposeDraft("http://host:8887", "weak", "b".repeat(64)));
});
