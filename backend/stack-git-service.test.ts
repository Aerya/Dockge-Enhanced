import assert from "node:assert/strict";
import test from "node:test";
import { promises as fs } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { Stack } from "./stack";
import { withStackMutation } from "./stack-mutation";
import { StackGitService, validateGitRemote } from "./stack-git-service";
import type { DockgeServer } from "./dockge-server";

const execute = promisify(execFile);
const git = (cwd: string, ...args: string[]) => execute("git", [
    "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args,
], { cwd });
const sensitiveFiles = [ ".env", ".env.production", "secrets/token", "secret/token", "tls.pem", "tls.key", "tls.p12", "tls.pfx", "TLS.KEY", ".ENV", "Secrets/token" ];

for (const location of [ ".", "fixture", "group/nested/fixture" ]) {
    test(`safe Git commit and diff in repository at ${location}`, async t => {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), "stack-git-"));
        const cwd = path.join(root, location);
        const files = sensitiveFiles.flatMap(file => [ file, `nested/${file}` ]);
        try {
            await fs.mkdir(cwd, { recursive: true });
            await git(root, "init");
            const ignore = files.join("\n") + "\n";
            await fs.writeFile(path.join(cwd, ".gitignore"), ignore);
            await fs.writeFile(path.join(cwd, "compose.yaml"), "services: {}\n");
            await git(root, "add", ".");
            await git(root, "commit", "-m", "Initial fixture");
            for (const file of files) {
                await fs.mkdir(path.dirname(path.join(cwd, file)), { recursive: true });
                await fs.writeFile(path.join(cwd, file), "PRIVATE_FIXTURE_ONLY\n");
            }
            t.mock.method(Stack, "getStack", async () => ({ operationProject: cwd } as Stack));
            const service = new StackGitService({} as DockgeServer);
            // Resolve a fixture directory without requiring Docker or a running server.
            Object.assign(service, { stackPath: async () => cwd });
            await fs.writeFile(path.join(cwd, "compose.yaml"), "services: {}\n# safe change\n");
            await fs.writeFile(path.join(cwd, "removed.yaml"), "remove me\n");
            await git(cwd, "add", "removed.yaml");
            await git(cwd, "commit", "-m", "File to delete");
            await fs.unlink(path.join(cwd, "removed.yaml"));
            if (location !== ".") {
                await fs.writeFile(path.join(root, "sibling.yaml"), "unrelated\n");
                await git(root, "add", "sibling.yaml");
            }
            await service.commit("fixture", "Safe change");
            const committed = (await git(root, "show", "--format=", "--name-only", "HEAD")).stdout;
            assert.match(committed, /compose.yaml/);
            assert.match(committed, /removed.yaml/);
            assert.doesNotMatch(committed, /sibling|\.env|secrets|tls/i);
            if (location !== ".") {
                assert.equal((await git(root, "diff", "--cached", "--name-only")).stdout.trim(), "sibling.yaml");
                await assert.rejects(service.commit("fixture", "No stack change"), /No safe Git change/);
                await git(root, "reset", "--", "sibling.yaml");
            }
            assert.equal(await fs.readFile(path.join(cwd, ".gitignore"), "utf8"), ignore);
            assert.equal((await git(root, "ls-files")).stdout.includes(".env"), false);
            // Simulate legacy tracked secrets: both staged and unstaged diffs must hide them.
            await git(cwd, "add", "-f", "--", ...files);
            await git(cwd, "commit", "-m", "Legacy fixture");
            for (const file of files) {
                await fs.writeFile(path.join(cwd, file), "PRIVATE_STAGED_ONLY\n");
            }
            await git(cwd, "add", "-u");
            for (const file of files) {
                await fs.writeFile(path.join(cwd, file), "PRIVATE_WORKTREE_ONLY\n");
            }
            await fs.writeFile(path.join(cwd, "compose.yaml"), "services: {}\n# staged safe diff\n");
            await git(cwd, "add", "compose.yaml");
            await fs.writeFile(path.join(cwd, "compose.yaml"), "services: {}\n# staged safe diff\n# visible diff\n");
            const diff = await service.diff("fixture");
            assert.match(diff, /visible diff/);
            assert.match(diff, /staged safe diff/);
            assert.doesNotMatch(diff, /PRIVATE_/);
            await assert.rejects(service.commit("fixture", "Must refuse"), /Sensitive files/);
        } finally {
            await fs.rm(root, { recursive: true,
                force: true });
        }
    });
}

test("standalone secret files stay hidden in diffs and cannot enter a partial commit", async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "stack-git-secret-"));
    try {
        await git(root, "init");
        await fs.writeFile(path.join(root, "compose.yaml"), "services: {}\n");
        const files = [ "secret", "secrets", "nested/SECRET", "nested/Secrets" ];
        for (const file of files) {
            await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
            await fs.writeFile(path.join(root, file), "PRIVATE_ORIGINAL\n");
        }
        await git(root, "add", ".");
        await git(root, "commit", "-m", "Legacy fixture");
        t.mock.method(Stack, "getStack", async () => ({ operationProject: root } as Stack));
        const service = new StackGitService({} as DockgeServer);
        Object.assign(service, { stackPath: async () => root });
        for (const file of files) {
            await fs.writeFile(path.join(root, file), "PRIVATE_STAGED\n");
        }
        await git(root, "add", "-u");
        for (const file of files) {
            await fs.writeFile(path.join(root, file), "PRIVATE_WORKTREE\n");
        }
        assert.doesNotMatch(await service.diff("fixture"), /PRIVATE_/);
        await git(root, "reset", "--hard", "HEAD");
        await fs.writeFile(path.join(root, "compose.yaml"), "services: {}\n# safe\n");
        // A separate writer adds sensitive entries after the service's preflight.
        const originalRun = (service as unknown as { run: (cwd: string, args: string[], allowFailure?: boolean) => Promise<{ stdout: string;
            stderr: string }> }).run.bind(service);
        Object.assign(service, { run: async (cwd: string, args: string[], allowFailure?: boolean) => {
            const result = await originalRun(cwd, args, allowFailure);
            if (args[0] === "add") {
                for (const file of files) {
                    await fs.writeFile(path.join(root, file), "PRIVATE_CONCURRENT\n");
                }
                await git(root, "add", "--", ...files);
            }
            return result;
        } });
        await service.commit("fixture", "Safe change");
        assert.equal((await git(root, "show", "--format=", "--name-only", "HEAD")).stdout.trim(), "compose.yaml");
        assert.match((await git(root, "diff", "--cached")).stdout, /PRIVATE_CONCURRENT/);
    } finally {
        await fs.rm(root, { recursive: true,
            force: true });
    }
});

test("commit shares the stack mutation lock and refuses repository operations before staging", async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "stack-git-lock-"));
    try {
        await git(root, "init");
        await fs.writeFile(path.join(root, "compose.yaml"), "services: {}\n");
        await git(root, "add", ".");
        await git(root, "commit", "-m", "Fixture");
        const head = (await git(root, "rev-parse", "HEAD")).stdout.trim();
        t.mock.method(Stack, "getStack", async () => ({ operationProject: root } as Stack));
        const service = new StackGitService({} as DockgeServer);
        Object.assign(service, { stackPath: async () => root });
        await fs.writeFile(path.join(root, "compose.yaml"), "services: {}\n# safe\n");
        for (const marker of [ "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer" ]) {
            const file = path.resolve(root, (await git(root, "rev-parse", "--git-path", marker)).stdout.trim());
            await fs.writeFile(file, head + "\n");
            await assert.rejects(service.commit("fixture", "Must refuse"), /in progress/);
            assert.equal((await git(root, "diff", "--cached", "--name-only")).stdout, "");
            assert.equal((await git(root, "rev-parse", "HEAD")).stdout.trim(), head);
            await fs.unlink(file);
        }
        let entered!: () => void;
        const started = new Promise<void>(resolve => {
            entered = resolve;
        });
        let release!: () => void;
        const waiting = new Promise<void>(resolve => {
            release = resolve;
        });
        Object.assign(service, { commitUnlocked: async () => {
            entered();
            await waiting;
        } });
        const commit = service.commit("fixture", "Hold lock");
        await started;
        try {
            await assert.rejects(withStackMutation(root, async () => {}, "save"), /Another operation/);
            await assert.rejects(service.commit("fixture", "Second commit"), /Another operation/);
        } finally {
            release();
            await commit;
        }
        await withStackMutation(root, async () => {}, "save");
    } finally {
        await fs.rm(root, { recursive: true,
            force: true });
    }
});

test("operation detection uses linked-worktree metadata and rejects relative metadata paths", async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "stack-git-worktree-"));
    const repository = path.join(root, "repo");
    const linked = path.join(root, "linked");
    try {
        await fs.mkdir(repository);
        await git(repository, "init");
        await fs.writeFile(path.join(repository, "compose.yaml"), "services: {}\n");
        await git(repository, "add", ".");
        await git(repository, "commit", "-m", "Fixture");
        await git(repository, "worktree", "add", "-b", "linked", linked);
        t.mock.method(Stack, "getStack", async () => ({ operationProject: linked } as Stack));
        const service = new StackGitService({} as DockgeServer);
        Object.assign(service, { stackPath: async () => linked });
        await fs.writeFile(path.join(linked, "compose.yaml"), "services: {}\n# linked change\n");
        const metadata = (await git(linked, "rev-parse", "--absolute-git-dir")).stdout.trim();
        const head = (await git(linked, "rev-parse", "HEAD")).stdout.trim();
        const marker = path.join(metadata, "MERGE_HEAD");
        await fs.writeFile(marker, head + "\n");
        await assert.rejects(service.commit("fixture", "Refused"), /in progress/);
        assert.equal((await git(linked, "diff", "--cached", "--name-only")).stdout, "");
        await fs.unlink(marker);
        await service.commit("fixture", "Linked change");
        assert.match((await git(linked, "show", "HEAD:compose.yaml")).stdout, /linked change/);
        assert.equal((await git(repository, "rev-parse", "HEAD")).stdout.trim(), head);
        const originalRun = (service as unknown as { run: (cwd: string, args: string[], allowFailure?: boolean) => Promise<{ stdout: string;
            stderr: string }> }).run.bind(service);
        for (const invalid of [ "../outside", "", "/tmp/invalid\npath" ]) {
            Object.assign(service, { run: async (cwd: string, args: string[], allowFailure?: boolean) => {
                if (args.includes("--absolute-git-dir")) {
                    return { stdout: invalid,
                        stderr: "" };
                }
                return originalRun(cwd, args, allowFailure);
            } });
            await assert.rejects(service.commit("fixture", "Invalid path"), /invalid metadata directory/);
        }
    } finally {
        await fs.rm(root, { recursive: true,
            force: true });
    }
});

test("the Git panel rejects URL credentials, queries and fragments and hides them on existing remotes", async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dockge-remote-"));
    t.after(() => fs.rm(dir, { recursive: true,
        force: true }));
    await git(dir, "init");
    const service = new StackGitService({} as DockgeServer);
    Object.assign(service, { stackPath: async () => dir });
    const https = "https://example.invalid/team/app.git";
    const ssh = "ssh://git@[::1]:2222/team/app.git";
    for (const url of [ https, ssh, "git@example.invalid:team/app.git" ]) {
        assert.equal(validateGitRemote(url), url);
        assert.equal((await service.setRemote("fixture", url)).remote, url);
    }
    for (const url of [
        https + "?token=private", https + "#private", ssh + "?key=private",
        "https://private@example.invalid/team/app.git", "ssh://git:private@example.invalid/team/app.git",
    ]) {
        await assert.rejects(service.setRemote("fixture", url), /Credentials|query or fragment/);
        assert.equal((await git(dir, "remote", "get-url", "origin")).stdout.trim(), "git@example.invalid:team/app.git");
    }
    await git(dir, "remote", "set-url", "origin", "https://user:private@example.invalid/team/app.git?token=private#private");
    assert.equal((await service.status("fixture")).remote, https);
});
