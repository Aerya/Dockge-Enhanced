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
    assert(manualTrivyTarget([], [], image));
    const legacy = [{ image,
        stack }];
    const running = [{ image,
        stack,
        scanTarget: imageId }];
    assert.equal(manualTrivyTarget(legacy, undefined, image, stack), undefined);
    assert.equal(manualTrivyTarget([{ ...legacy[0],
        manual: true }], undefined, image, stack), true);
    assert.equal(manualTrivyTarget([{ ...legacy[0],
        manual: false }], undefined, image, stack), false);
    assert(manualTrivyTarget(legacy, [], image, stack));
    assert(!manualTrivyTarget(legacy, running, image, stack));
    assert.deepEqual(runningTrivyTargets(running, image, stack), running);
    const result = { image,
        stack,
        imageId,
        manual: true };
    assert(manualTrivyTarget([ result ], running, image, stack, imageId));
    assert(!manualTrivyTarget([ result ], running, image, stack, imageId.replaceAll("a", "b")));
    assert(!manualTrivyTarget([{ ...result,
        manual: false }], running, image, stack, imageId));
});

test("keeps a tagged image reference as the scan target", () => {
    assert.equal(
        selectTrivyScanTarget("ghcr.io/example/private-image:latest"),
        "ghcr.io/example/private-image:latest"
    );
});
