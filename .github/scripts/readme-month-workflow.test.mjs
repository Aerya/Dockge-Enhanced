import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { spawnSync } from "node:child_process";
import YAML from "yaml";

const workflow = file => YAML.parse(fs.readFileSync(new URL("../workflows/" + file, import.meta.url), "utf8"));
const config = workflow("readme-month.yml");
const job = config.jobs.rollover;
const checks = job.steps.find(step => step.id === "checks");
const publish = job.steps.find(step => step.id === "publish");
const sha = "a".repeat(40);

test("the schedule runs only on days 1 to 3 at 00:17 UTC and keeps manual preview available", () => {
    assert.deepEqual(Object.keys(config.on), ["schedule", "workflow_dispatch"]);
    assert.deepEqual(config.on.schedule, [{ cron: "17 0 1-3 * *" }]);
    assert.equal(config.on.workflow_dispatch.inputs.preview_next.type, "boolean");
    assert.equal(config.on.workflow_dispatch.inputs.preview_next.default, false);
    assert.equal(job.steps.find(step => step.id === "prepare").env.PREVIEW, "${{ inputs.preview_next }}");
});

test("only main can publish after successful checks and previews never publish", () => {
    assert.equal(job.if, "github.repository == 'Aerya/Dockge-Enhanced' && github.ref == 'refs/heads/main'");
    assert.equal(checks.if, "steps.stage.outputs.created == 'true'");
    assert.equal(publish.if, "steps.checks.outcome == 'success' && inputs.preview_next != true");
    assert.equal(publish.env.SHA, checks.env.SHA);
    assert.equal(publish.env.SHA, "${{ steps.prepare.outputs.sha }}");
    assert.equal(workflow("docker-pr.yml").concurrency.group, "docker-pr-${{ github.event.pull_request.number || github.ref }}");
});

// Run the workflow shell steps without credentials, network or a writable remote.
function run(step, mocks, env) {
    return spawnSync("bash", ["-e", "-c", mocks + "\n" + step.run], {
        encoding: "utf8",
        timeout: 5000,
        env: {
            PATH: process.env.PATH, GITHUB_REPOSITORY: "test/repo", GITHUB_STEP_SUMMARY: "/dev/null",
            GITHUB_SERVER_URL: "https://example.invalid", SHA: sha, BRANCH: "automation/test", ...env,
        },
    });
}

test("all four runs must succeed on the prepared commit", () => {
    const mocks = `
        gh() {
            case "$*" in
                */ci.yml/dispatches*) echo 1 ;;
                */docker-pr.yml/dispatches*) echo 2 ;;
                */security-trivy.yml/dispatches*) echo 3 ;;
                */codeql.yml/dispatches*) echo 4 ;;
                "api repos/test/repo/actions/runs/"[1-4])
                    echo "$2" >&2
                    printf '{"head_sha":"%s","status":"completed","conclusion":"%s"}' "$HEAD" "$RESULT" ;;
                *) return 99 ;;
            esac
        }
    `;
    const ok = run(checks, mocks, { HEAD: sha, RESULT: "success" });
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(ok.stderr.trim().split("\n").sort(), [1, 2, 3, 4].map(id => "repos/test/repo/actions/runs/" + id));
    for (const [head, result] of [[sha, "failure"], [sha, "cancelled"], ["other", "success"]]) {
        assert.equal(run(checks, mocks, { HEAD: head, RESULT: result }).status, 1);
    }
});

test("publish only the tested SHA without forcing and reject a stale base or month", () => {
    const mocks = `
        date() { [[ "$*" == "-u +%Y-%m" ]] && echo 2027-01; }
        git() {
            case "$*" in
                "ls-remote origin refs/heads/main") echo "$MAIN" ;;
                "rev-parse $SHA^") echo parent ;;
                push*) echo "$*" ;;
                *) return 99 ;;
            esac
        }
    `;
    for (const [main, month, ok] of [["parent", "2027-01", true], ["new", "2027-01", false], ["parent", "2027-02", false]]) {
        const result = run(publish, mocks, { MAIN: main, MONTH: month });
        assert.equal(result.status, ok ? 0 : 1, result.stderr);
        assert.equal(result.stdout.trim(), ok ? "push origin " + sha + ":refs/heads/main" : "");
    }
});
