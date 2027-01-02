import test from "node:test";
import assert from "node:assert/strict";
import { manualTrivyTarget, runningTrivyTargets, selectTrivyScanTarget } from "./trivy-scanner";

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

test("a manual retry retains its ID without treating a project named manuel as an image-only scan", () => {
    const image = "app:latest";
    const stack = "manuel";
    const imageId = "sha256:" + "a".repeat(64);
    assert(manualTrivyTarget([], image));
    assert(manualTrivyTarget([{ image,
        stack }], image, stack));
    const result = { image,
        stack,
        imageId,
        manual: true };
    assert(manualTrivyTarget([ result ], image, stack, imageId));
    assert(!manualTrivyTarget([ result ], image, stack, imageId.replaceAll("a", "b")));
    assert(!manualTrivyTarget([{ ...result,
        manual: false }], image, stack, imageId));
});

test("keeps a tagged image reference as the scan target", () => {
    assert.equal(
        selectTrivyScanTarget("ghcr.io/example/private-image:latest"),
        "ghcr.io/example/private-image:latest"
    );
});
