import test from "node:test";
import assert from "node:assert/strict";
import { externalEntries, type ExternalStackRegistration } from "./external-stacks";

function row(id: string, project = "", files = "", state = "running") {
    return { id,
        name: id,
        project,
        files,
        state,
        directory: "" };
}

test("external overview counts each Compose project once and retains independent containers", () => {
    const rows = [
        row("backend-1", "demo", "", "exited"), row("backend-2", "demo"), row("backend-3", "demo", "", "exited"),
        row("single"), row("offline", "", "", "exited"), row("dockge"),
    ];
    const entries = externalEntries(rows, "dockge", [ "/stacks" ], new Set(), []);
    assert.deepEqual(entries.map(item => [ item.name, item.project, item.running ]), [
        [ "demo", true, true ], [ "offline", false, false ], [ "single", false, true ],
    ]);
    assert.deepEqual(externalEntries(rows.reverse(), "dockge", [ "/stacks" ], new Set(), []), entries);
});

test("omit the management project, managed paths, project aliases and imported registrations", () => {
    const rows = [
        row("self", "management"), row("sidecar", "management"), row("one", "APP"),
        row("other", "custom"), row("two", "custom", "/stacks/managed/custom.yml"),
        row("three", "imported"), row("four", "alias", "/outside/compose.yaml"),
        row("five", "outside", "/stacks-other/compose.yml"),
    ];
    const imported = { project: "imported",
        composeFile: "/outside/compose.yaml" } as ExternalStackRegistration;
    const entries = externalEntries(rows, "self", [ "/stacks" ], new Set([ "app" ]), [ imported ]);
    assert.deepEqual(entries.map(entry => entry.name), [ "outside" ]);
});
