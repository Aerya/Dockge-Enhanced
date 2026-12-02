import assert from "node:assert/strict";
import test from "node:test";
import { ManualUpdateQueue } from "./manual-update-queue";

function gate() {
    let release!: () => void;
    const promise = new Promise<void>(resolve => {
        release = resolve;
    });
    return { promise,
        release };
}

test("manual updates run FIFO, never overlap, and notify while waiting", async () => {
    const queue = new ManualUpdateQueue();
    const first = gate();
    const order: string[] = [];
    let active = 0;
    const run = (key: string) => queue.run(key, async queued => {
        assert.equal(active++, 0);
        assert.equal(queued, key !== "stack:a");
        order.push(key);
        if (key === "stack:a") {
            await first.promise;
        }
        active--;
        return key;
    }, () => order.push(`queued:${key}`));
    const a = run("stack:a");
    await Promise.resolve();
    const b = run("stack:b");
    const c = run("service:c");
    assert.deepEqual(order, [ "stack:a", "queued:stack:b", "queued:service:c" ]);
    await assert.rejects(run("stack:b"), /active or queued/);
    first.release();
    assert.deepEqual(await Promise.all([ a, b, c ]), [ "stack:a", "stack:b", "service:c" ]);
    assert.deepEqual(order.slice(-2), [ "stack:b", "service:c" ]);
    assert.equal(await queue.run("stack:a", async queued => !queued, () => {}), true);
});

test("failed updates and failed notifications release the queue without overtaking", async () => {
    const queue = new ManualUpdateQueue();
    const first = gate();
    const a = queue.run("a", async () => {
        await first.promise;
        throw new Error("pull failed");
    }, () => {});
    const failed = assert.rejects(a, /pull failed/);
    const b = queue.run("b", async () => assert.fail("notification failed"), () => {
        throw new Error("socket failed");
    });
    const notification = assert.rejects(b, /socket failed/);
    let ran = false;
    const c = queue.run("c", async () => {
        ran = true;
    }, () => {});
    await Promise.resolve();
    assert.equal(ran, false);
    first.release();
    await Promise.all([ failed, notification, c ]);
    assert.equal(ran, true);
});

test("queue is bounded and recovers after draining", async () => {
    const queue = new ManualUpdateQueue();
    const first = gate();
    const pending = Array.from({ length: 100 }, (_, index) => queue.run(String(index), () => first.promise, () => {}));
    await assert.rejects(queue.run("overflow", async () => {}, () => {}), /queue is full/);
    first.release();
    await Promise.all(pending);
    await queue.run("overflow", async () => {}, () => {});
});
