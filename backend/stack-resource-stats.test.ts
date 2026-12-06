import assert from "node:assert/strict";
import test from "node:test";
import { aggregateDockerStackResources, collectDockerResourceLimits, parseDockerBytes } from "./stack-resource-stats";

const container = (id: string, project: string, service = "web", state = "running") => JSON.stringify({ ID: id,
    Names: `/${project}-${service}-${id}`,
    Labels: `com.docker.compose.project=${project},com.docker.compose.service=${service}`,
    State: state });
const stat = (id: string, cpu: string, memory: string) => JSON.stringify({ ID: id,
    CPUPerc: cpu,
    MemUsage: `${memory} / 8GiB` });

test("Docker memory units include KiB without silently accepting unknown values", () => {
    assert.equal(parseDockerBytes("128KiB"), 128 * 1024);
    assert.equal(parseDockerBytes("1.5 MiB"), 1.5 * 1024 ** 2);
    assert.equal(parseDockerBytes("2GB"), 2 * 1000 ** 3);
    assert.equal(parseDockerBytes("0B"), 0);
    assert.equal(parseDockerBytes("N/A"), null);
    assert.equal(parseDockerBytes("128Unknown"), null);
});

test("sum services and replicas once, preserving CPU above 100 percent", () => {
    const ps = [ container("a".repeat(12), "custom-project"), container("b".repeat(12), "custom-project"), container("c".repeat(12), "custom-project", "db") ].join("\n");
    const first = stat("a".repeat(64), "120%", "128KiB");
    const stats = [ first, first, stat("b".repeat(12), "75%", "1MiB"), stat("c".repeat(12), "5%", "2MiB") ].join("\n");
    const result = aggregateDockerStackResources(stats, ps);
    assert.deepEqual(result.data["custom-project"], { cpu: 200,
        memUsed: 128 * 1024 + 3 * 1024 ** 2 });
    assert.equal(result.containerData["custom-project:web"].cpu, 195);
    assert.equal(result.containerData["custom-project:db"].cpu, 5);
    assert.equal(Object.keys(result.instances).length, 3);
    assert.equal(result.instances["a".repeat(12)].cpu, 120);
    assert.equal(result.instances["b".repeat(12)].cpu, 75);
});

test("an incomplete running stack is unavailable; stopped stacks are explicit zero", () => {
    const ps = [ container("a", "incomplete"), container("b", "incomplete"), container("c", "stopped", "web", "exited"), container("d", "complete") ].join("\n");
    const result = aggregateDockerStackResources([ stat("a", "1%", "1MiB"), stat("d", "2%", "2MiB") ].join("\n"), ps);
    assert.equal(result.data.incomplete, undefined);
    assert.equal(result.containerData["incomplete:web"], undefined);
    assert.deepEqual(result.data.stopped, { cpu: 0,
        memUsed: 0 });
    assert.equal(result.data.complete.cpu, 2);
});

test("missing or malformed readings never become invented zeros", () => {
    assert.deepEqual(aggregateDockerStackResources(stat("a", "N/A", "1MiB"), container("a", "app")).data, {});
    assert.deepEqual(aggregateDockerStackResources(stat("a", "1%", "N/A"), container("a", "app")).data, {});
    assert.throws(() => aggregateDockerStackResources("invalid json", ""));
    assert.deepEqual(aggregateDockerStackResources("", "").data, {});
});

test("hard limits use the same measured replicas as usage and exclude stopped services", () => {
    const ps = [ container("a", "app"), container("b", "app"), container("c", "app", "db", "exited") ].join("\n");
    const stats = [ stat("a", "100%", "256MiB"), stat("a", "100%", "256MiB"), stat("b", "50%", "64MiB") ].join("\n");
    const result = aggregateDockerStackResources(stats, ps, {
        a: { cpuLimit: 1.5,
            memLimit: 512 * 1024 ** 2 },
        b: { cpuLimit: 0.5,
            memLimit: 128 * 1024 ** 2 },
        c: { cpuLimit: 8,
            memLimit: 8 * 1024 ** 3 },
    });
    assert.deepEqual(result.data.app, { cpu: 150,
        memUsed: 320 * 1024 ** 2,
        cpuLimit: 2,
        memLimit: 640 * 1024 ** 2 });
    assert.deepEqual(result.containerData["app:web"], result.data.app);
});

test("partial CPU and memory limits fall back independently without hiding service limits", () => {
    const ps = [ container("a", "app"), container("b", "app", "db") ].join("\n");
    const stats = [ stat("a", "10%", "1MiB"), stat("b", "20%", "2MiB") ].join("\n");
    const result = aggregateDockerStackResources(stats, ps, { a: { cpuLimit: 2,
        memLimit: 1024 },
    b: { memLimit: 2048 } });
    assert.equal(result.data.app.cpuLimit, undefined);
    assert.equal(result.data.app.memLimit, 3072);
    assert.equal(result.containerData["app:web"].cpuLimit, 2);
    const next = aggregateDockerStackResources(stats, ps, { a: { cpuLimit: 1 },
        b: { cpuLimit: 2 } });
    assert.equal(next.data.app.cpuLimit, 3);
    assert.equal(next.data.app.memLimit, undefined);
    assert.equal(aggregateDockerStackResources(stats, ps).data.app.memLimit, undefined);
});

test("inspect reads applied NanoCpus, quota/period and memory; missing limits remain unknown", async () => {
    const ids = [ "a".repeat(64), "b".repeat(64), "c".repeat(64) ];
    const ps = [ ...ids.map(id => container(id, "app")), container("d".repeat(64), "app", "db", "exited") ].join("\n");
    const limits = await collectDockerResourceLimits(ps, async requested => {
        assert.deepEqual(requested, ids);
        return [
            { ID: ids[0],
                NanoCpus: 1.5e9,
                CpuQuota: 50000,
                CpuPeriod: 100000,
                Memory: 512 },
            { ID: ids[1],
                NanoCpus: 0,
                CpuQuota: 50000,
                CpuPeriod: 100000,
                Memory: 128 },
            { ID: ids[2],
                NanoCpus: 0,
                CpuQuota: -1,
                CpuPeriod: 0,
                Memory: 0 },
        ].map(row => JSON.stringify(row)).join("\n");
    });
    assert.deepEqual(limits[ids[0]], { cpuLimit: 1.5,
        memLimit: 512 });
    assert.deepEqual(limits[ids[1]], { cpuLimit: 0.5,
        memLimit: 128 });
    assert.deepEqual(limits[ids[2]], {});
    assert.deepEqual(await collectDockerResourceLimits(ps, async () => {
        throw new Error("container removed");
    }), {});
    assert.deepEqual(await collectDockerResourceLimits(ps, async () => "bad json"), {});
    await collectDockerResourceLimits("", async () => {
        assert.fail("empty inventory must not inspect");
    });
});

test("inspection batches are bounded and a failed batch does not poison other stacks", async () => {
    const ids = Array.from({ length: 101 }, (_, index) => index.toString(16).padStart(64, "0"));
    let calls = 0;
    const limits = await collectDockerResourceLimits(ids.map(id => container(id, "app")).join("\n"), async requested => {
        calls++;
        assert.ok(requested.length <= 100);
        if (calls === 1) {
            throw new Error("container removed");
        }
        return JSON.stringify({ ID: requested[0],
            NanoCpus: 1e9,
            Memory: 1024 });
    });
    assert.equal(calls, 2);
    assert.deepEqual(limits, { [ids[100]]: { cpuLimit: 1,
        memLimit: 1024 } });
});
