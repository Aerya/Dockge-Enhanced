import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import YAML from "yaml";

const workflow = file => YAML.parse(fs.readFileSync(path.join(import.meta.dirname, "../workflows", file), "utf8"));
const read = workflow("dependabot-metadata.yml");
const write = workflow("dependabot-auto-merge.yml");
const marker = read.jobs.metadata.steps.at(-1);
const step = write.jobs.dependabot.steps[0];
const repo = "owner/repo";
const sha = "a".repeat(40);
const bot = { login: "dependabot[bot]" };
const pr = {
    user: bot, head: { sha, repo: { full_name: repo } }, base: { ref: "main" },
    state: "open", draft: false, commits: 1, auto_merge: null,
};

test("only the trusted workflow can write, without checking out PR code", () => {
    assert.deepEqual(Object.keys(read.on), ["pull_request"]);
    assert.deepEqual(read.permissions, { contents: "read", "pull-requests": "read" });
    assert.deepEqual(Object.keys(write.on), ["workflow_run"]);
    assert.deepEqual(write.on.workflow_run.workflows, [read.name]);
    assert.deepEqual(write.on.workflow_run.types, ["completed"]);
    assert.equal(write.jobs.dependabot.steps.length, 1);
    assert.match(write.jobs.dependabot.if, /head_repository.full_name == github.repository/);
    assert.doesNotMatch(write.jobs.dependabot.if, /conclusion/);
    assert.match(read.jobs.metadata.steps[0].uses, /^dependabot\/fetch-metadata@/);
    assert.deepEqual([...marker.if.matchAll(/== '([^']+)'/g)].map(m => m[1]).sort(),
        ["version-update:semver-minor", "version-update:semver-patch"]);
});

// Run the actual shell step with a stand-in for gh. No token, checkout or network.
function decide({ changes = {}, result = "success", verified = true, author = bot, run = "success" } = {}) {
    const jobs = [{ conclusion: "success", steps: [{ name: marker.name, conclusion: result }] }];
    const response = spawnSync("bash", ["-e", "-c", `
        gh() {
            case "$*" in
                "api repos/owner/repo/actions/runs/321/attempts/2/jobs") echo "$JOBS" ;;
                "api repos/owner/repo/pulls/42") echo "$PULL" ;;
                "api repos/owner/repo/commits/$HEAD_SHA") echo "$COMMIT" ;;
                "pr merge "*) echo "$*" ;;
                *) return 99 ;;
            esac
        }
        ${step.run}
    `], {
        encoding: "utf8",
        env: {
            PATH: process.env.PATH, RESULT: run, GITHUB_REPOSITORY: repo, HEAD_SHA: sha, PR: "42", RUN_ID: "321", ATTEMPT: "2",
            JOBS: JSON.stringify({ jobs }), PULL: JSON.stringify({ ...pr, ...changes }),
            COMMIT: JSON.stringify({ author, commit: { verification: { verified } } }),
        },
    });
    assert.equal(response.status, 0, response.stderr);
    return response.stdout.split("\n").filter(line => line.startsWith("pr merge "));
}

test("enable squash auto-merge only for the verified head", () => {
    assert.deepEqual(decide(), [`pr merge 42 --repo owner/repo --auto --squash --match-head-commit ${sha}`]);
});

test("major, unknown or failed metadata never enables a merge", () => {
    for (const result of ["skipped", "failure", null]) {
        assert.deepEqual(decide({ result }), []);
    }
});

test("reject a changed, foreign, draft, closed or already handled PR", () => {
    for (const changes of [
        { head: { ...pr.head, sha: "b".repeat(40) } }, { head: { sha, repo: { full_name: "fork/repo" } } },
        { user: { login: "human" } }, { commits: 2 }, { base: { ref: "other" } },
        { state: "closed" }, { draft: true }, { auto_merge: {} },
    ]) {
        assert.deepEqual(decide({ changes }), []);
    }
});

test("reject unsigned or non-Dependabot commits", () => {
    assert.deepEqual(decide({ verified: false }), []);
    assert.deepEqual(decide({ author: { login: "human" } }), []);
});

const armed = { auto_merge: { enabled_by: { login: "github-actions[bot]" } } };

test("revoke a bot request on the current head even if verification did not run", () => {
    for (const options of [
        { changes: { commits: 2 } }, { changes: { draft: true } }, { result: "skipped" },
        { run: "skipped" }, { run: "failure" }, { verified: false },
    ]) {
        assert.deepEqual(decide({ ...options, changes: { ...armed, ...options.changes } }),
            ["pr merge 42 --repo owner/repo --disable-auto"]);
    }
});

test("preserve a valid request, a different head and a manual decision", () => {
    assert.deepEqual(decide({ changes: armed }), []);
    assert.deepEqual(decide({ changes: { ...armed, head: { ...pr.head, sha: "b".repeat(40) } }, run: "failure" }), []);
    assert.deepEqual(decide({ changes: { auto_merge: { enabled_by: { login: "human" } }, commits: 2 } }), []);
});
