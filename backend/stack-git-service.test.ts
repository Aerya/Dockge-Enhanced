import assert from "node:assert/strict";
import test from "node:test";
import { promises as fs } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { StackGitService } from "./stack-git-service";
import type { DockgeServer } from "./dockge-server";

const execute = promisify(execFile);
const git = (cwd: string, ...args: string[]) => execute("git", [
    "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args,
], { cwd });
const sensitiveFiles = [ ".env", ".env.production", "secrets/token", "secret/token", "tls.pem", "tls.key", "tls.p12", "tls.pfx", "TLS.KEY", ".ENV", "Secrets/token" ];

for (const location of [ ".", "fixture", "group/nested/fixture" ]) {
    test(`safe Git commit and diff in repository at ${location}`, async () => {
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
