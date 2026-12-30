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

const post = workflow("dependabot-post-merge.yml");
const mergedSha = "c".repeat(40);
const merged = { ...pr, state: "closed", merged: true, merged_by: { login: "github-actions[bot]" }, merge_commit_sha: mergedSha };
const targets = ["codeql.yml", "security-trivy.yml", "build-publish.yml", "agent-image.yml"];

test("post-merge dispatch uses trusted CI metadata and never checks out the PR", () => {
    assert.deepEqual(post.on.workflow_run, {
        workflows: [workflow("ci.yml").name], types: ["completed"], branches: ["dependabot/**"],
    });
    const job = post.jobs.verify;
    assert.equal(job.steps.length, 1);
    assert.ok(!job.steps[0].uses);
    assert.match(job.if, /workflow_run\.conclusion == 'success'/);
    assert.match(job.if, /workflow_run\.head_repository\.full_name == github\.repository/);
    assert.deepEqual(job.permissions, { actions: "write", contents: "read", "pull-requests": "read" });
    for (const target of targets) {
        assert.ok(Object.hasOwn(workflow(target).on, "workflow_dispatch"));
    }
});

function dispatch({ changes = {}, main = mergedSha, pulls = [{ ...pr, number: 42 }], waiting = false, existing = {}, scheduled = false, armedAtStart = true } = {}) {
    const response = spawnSync("bash", ["-c", `
        sleep() { export WAITING=false; }
        gh() {
            case "$*" in
                "api repos/owner/repo/commits/$candidate/pulls") echo "$PULLS" ;;
                "api repos/owner/repo/pulls/42")
                    if [[ "$WAITING" == true ]]; then echo "$OPEN"; else echo "$PULL"; fi ;;
                "api repos/owner/repo/commits/main --jq .sha") echo "$MAIN" ;;
                "api repos/owner/repo/actions/workflows/"*"/runs?head_sha=$MERGE&branch=main")
                    jq -c --arg file "$(cut -d/ -f6 <<<"$2")" '{workflow_runs:(.[$file] // [])}' <<<"$EXISTING" ;;
                "workflow run "*) echo "$*" ;;
                *) return 99 ;;
            esac
        }
        ${post.jobs.verify.steps[0].run}
    `], {
        encoding: "utf8", timeout: 5000,
        env: {
            PATH: process.env.PATH, GITHUB_REPOSITORY: repo, HEAD_SHA: scheduled ? "" : sha, SCHEDULED_SHA: mergedSha,
            MAIN: main, MERGE: mergedSha,
            PULLS: JSON.stringify(pulls), PULL: JSON.stringify({ ...merged, ...changes }),
            WAITING: String(waiting), OPEN: JSON.stringify(armedAtStart ? { ...pr, ...armed } : pr), EXISTING: JSON.stringify(existing),
        },
    });
    assert.equal(response.status, 0, response.stderr);
    return response.stdout.split("\n").filter(Boolean);
}

const launch = name => `workflow run ${name} --repo owner/repo --ref main`;

test("dispatch the four main workflows after a bot merge, including a delayed one", () => {
    assert.deepEqual(dispatch(), targets.map(launch));
    assert.deepEqual(dispatch({ waiting: true }), targets.map(launch));
    assert.deepEqual(dispatch({ waiting: true, armedAtStart: false }), targets.map(launch));
});

test("do not duplicate a push or dispatch, even if an existing run failed", () => {
    assert.deepEqual(dispatch({ existing: {
        "codeql.yml": [{ event: "push", conclusion: "failure" }],
        "agent-image.yml": [{ event: "workflow_dispatch" }],
    } }), [launch("security-trivy.yml"), launch("build-publish.yml")]);
});

test("never dispatch for an ambiguous, obsolete, foreign, manual or unmerged PR", () => {
    const pull = { ...pr, number: 42 };
    for (const pulls of [[], [pull, pull], [{ ...pull, user: { login: "human" } }]]) {
        assert.deepEqual(dispatch({ pulls }), []);
    }
    assert.deepEqual(dispatch({ main: sha }), []);
    for (const changes of [
        { merged_by: { login: "human" } }, { merged: false }, { merge_commit_sha: null },
        { user: { login: "human" } }, { head: { ...pr.head, sha: mergedSha } },
        { head: { sha, repo: { full_name: "fork/repo" } } }, { base: { ref: "other" } },
        { ...pr, ...armed, merged: false, mergeable_state: "behind" },
    ]) {
        assert.deepEqual(dispatch({ changes }), []);
    }
});

test("reconcile a delayed bot merge on the scheduled main commit only", () => {
    assert.ok(post.on.schedule.length);
    const scheduled = { scheduled: true, pulls: [{ ...merged, number: 42 }] };
    assert.deepEqual(dispatch(scheduled), targets.map(launch));
    assert.deepEqual(dispatch({ ...scheduled, main: sha }), []);
    assert.deepEqual(dispatch({ ...scheduled, pulls: [{ ...merged, number: 42, merge_commit_sha: sha }] }), []);
    assert.deepEqual(dispatch({ ...scheduled, changes: { merged_by: { login: "human" } } }), []);
    const existing = Object.fromEntries(targets.map(name => [name, [{ event: "workflow_dispatch" }]]));
    assert.deepEqual(dispatch({ ...scheduled, existing }), []);
});
