import { execFile } from "node:child_process";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { promisify } from "node:util";
import test, { type TestContext } from "node:test";
import { gitBuildPlan, pullBuildRepositories, runBuildUpdate, validGitUpdateMode } from "./git-build-update";
import type { WorkflowModel } from "./update-workflow";

const exec = promisify(execFile);
const git = (cwd: string, ...args: string[]) => exec("git", [
    "-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args,
], { cwd });
async function fixture(t: TestContext) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "dockge-build-"));
    t.after(() => fs.rm(directory, { recursive: true,
        force: true }));
    const root = path.join(directory, "stack");
    const upstream = path.join(directory, "upstream");
    const app = path.join(root, "app");
    await fs.mkdir(root);
    await fs.mkdir(upstream);
    await git(upstream, "init");
    const commit = async (version: string) => {
        await fs.writeFile(path.join(upstream, "version"), version);
        await git(upstream, "add", "version");
        await git(upstream, "commit", "-m", version);
    };
    await commit("before");
    await git(root, "clone", upstream, "app");
    await commit("after");
    const model: WorkflowModel = { name: "test",
        services: {
            web: { build: { context: app },
                image: "local" },
            task: { image: "local:latest" },
            db: { image: "example/db" },
        } };
    const preview = await gitBuildPlan(root, model);
    const calls: string[][] = [];
    let running = "web\ntask\ndb";
    const options = {
        root,
        preview,
        compose: async (args: string[]) => args[0] === "config" ? JSON.stringify(model) : running,
        beforeGit: async () => {},
        beforeUp: async () => {},
        beforeUpdate: async () => {},
        execute: async (args: string[]) => {
            calls.push(args);
        },
    };
    return { root,
        app,
        model,
        options,
        calls,
        setRunning: (value: string) => {
            running = value;
        } };
}

test("deduplicate Git contexts and exclude local images, remote, parent and symlink contexts", async t => {
    const { root, model, app } = await fixture(t);
    await fs.mkdir(path.join(app, "sub"));
    model.services.worker = { build: { context: path.join(app, "sub") } };
    model.services.other = { build: { context: "https://example.invalid/repo" },
        image: "another" };
    model.services.helper = { image: "another:latest" };
    assert.deepEqual(await gitBuildPlan(root, model), {
        repos: [ "app" ],
        built: [ "web", "worker" ],
        consumers: [ "task" ],
        images: [ "db" ],
    });
    const outside = path.resolve(root, "../upstream");
    const link = path.join(root, "link");
    await fs.symlink(outside, link);
    for (const context of [ link, outside, root, "git@example.invalid:repo" ]) {
        assert.equal(await gitBuildPlan(root, { name: "test",
            services: { one: { build: { context } } } }), undefined);
    }
    await assert.rejects(pullBuildRepositories(root, [ "../upstream" ]), /dirty/);
    await assert.rejects(gitBuildPlan(root, { ...model,
        "x-dockge-update": {} }), /workflow/);
    model.services.web.labels = { "dockge.rollout.enabled": "true" };
    assert.equal(await gitBuildPlan(root, model), undefined);
});

for (const mode of [ "git", "all", "images" ] as const) {
    test(mode + " updates only the selected inputs and performs a single targeted up", async t => {
        const { options, calls, app } = await fixture(t);
        await runBuildUpdate({ ...options,
            mode });
        assert.equal(await fs.readFile(path.join(app, "version"), "utf8"), mode === "images" ? "before" : "after");
        assert.deepEqual(calls, [
            ...(mode === "images" ? [] : [[ "build", "web" ]]),
            ...(mode === "git" ? [] : [[ "pull", "db" ]]),
            [ "up", "-d", "--no-deps", "--no-build", "--pull", "never",
                ...(mode === "images" ? [] : [ "web", "task" ]), ...(mode === "git" ? [] : [ "db" ]) ],
        ]);
    });
}

test("never revive stopped services, including a stop during pull", async t => {
    const { options, calls, setRunning } = await fixture(t);
    setRunning("");
    await runBuildUpdate({ ...options,
        mode: "all" });
    assert.deepEqual(calls, [[ "build", "web" ], [ "pull", "db" ]]);
    setRunning("db");
    await runBuildUpdate({ ...options,
        mode: "images",
        execute: async args => {
            assert.equal(args[0], "pull");
            setRunning("");
        } });
});

test("reject a dirty or divergent checkout, a stale plan and invalid actions before any build", async t => {
    const { options, calls, app } = await fixture(t);
    await fs.writeFile(path.join(app, "version"), "local");
    await assert.rejects(runBuildUpdate({ ...options,
        mode: "all" }), /dirty/);
    await git(app, "commit", "-am", "local");
    await assert.rejects(runBuildUpdate({ ...options,
        mode: "git" }), /pullFailed/);
    await assert.rejects(runBuildUpdate({ ...options,
        mode: "images",
        preview: {} }), /changed/);
    assert.ok(!validGitUpdateMode("other"));
    assert.equal(calls.length, 0);
});

test("configuration changes and registry errors prevent recreation", async t => {
    const { options, model, calls } = await fixture(t);
    await assert.rejects(runBuildUpdate({ ...options,
        mode: "all",
        beforeGit: async () => {
            model.services.web.command = "new";
        } }), /changed/);
    assert.equal(calls.length, 0);
    await assert.rejects(runBuildUpdate({ ...options,
        mode: "all",
        execute: async args => {
            calls.push(args);
            if (args[0] === "pull") {
                throw new Error("registry unavailable");
            }
        } }), /registry unavailable/);
    assert.deepEqual(calls, [[ "build", "web" ], [ "pull", "db" ]]);
});

test("preflight every repository before pulling and support a clone at the stack root", async t => {
    const { root, app } = await fixture(t);
    const second = path.join(root, "second");
    await git(root, "clone", path.resolve(root, "../upstream"), "second");
    await fs.writeFile(path.join(second, "version"), "dirty");
    await assert.rejects(pullBuildRepositories(root, [ "app", "second" ]), /dirty/);
    assert.equal(await fs.readFile(path.join(app, "version"), "utf8"), "before");
    const plan = await gitBuildPlan(app, { name: "test",
        services: { web: { build: { context: app } } } });
    assert.deepEqual(plan?.repos, [ "." ]);
    await fs.writeFile(path.join(app, ".dockge-meta.json"), "{}");
    await pullBuildRepositories(app, [ "." ]);
    assert.equal(await fs.readFile(path.join(app, "version"), "utf8"), "after");
});
