import test from "node:test";
import assert from "node:assert/strict";
import { runningTrivyTargets, selectTrivyScanTarget } from "./trivy-scanner";

test("scans an untagged image through its local Docker hash", () => {
    assert.equal(
        selectTrivyScanTarget("63618bccfd9f", "ghcr.io/example/private-image:latest"),
        "63618bccfd9f"
    );
});

test("a rescan stays on the selected running ID and stack when tags or replicas differ", () => {
    const image = "app:latest";
    const first = { image,
        stack: "one",
        scanTarget: "sha256:" + "a".repeat(64) };
    const second = { ...first,
        scanTarget: "sha256:" + "b".repeat(64) };
    const instances = [ first, second, { ...first,
        stack: "two" }];
    assert.deepEqual(runningTrivyTargets(instances, image, "one", first.scanTarget), [ first ]);
    assert.deepEqual(runningTrivyTargets(instances, image, "one"), [ first, second ]);
    assert.throws(() => runningTrivyTargets([ second ], image, "one", first.scanTarget));
});

test("keeps a tagged image reference as the scan target", () => {
    assert.equal(
        selectTrivyScanTarget("ghcr.io/example/private-image:latest"),
        "ghcr.io/example/private-image:latest"
    );
});
