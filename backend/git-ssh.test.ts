import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { promisify } from "node:util";
import { repositorySsh } from "./git-ssh";
import { pullBuildRepositories } from "./git-build-update";
import { StackGitService } from "./stack-git-service";
import type { DockgeServer } from "./dockge-server";

const exec = promisify(execFile);

async function fixture(t: TestContext) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "dockge-ssh-"));
    t.after(() => rm(dir, { recursive: true,
        force: true }));
    const keys = path.join(dir, "keys");
    const app = path.join(dir, "app");
    const remote = "git@example.invalid:team/app.git";
    const manifest = path.join(keys, "repositories.json");
    await mkdir(keys);
    await mkdir(app);
    const configure = (url: string, identity = "deploy") => writeFile(manifest, JSON.stringify({
        [app]: { identity,
            remote: url },
    }));
    await configure(remote);
    const key = path.join(keys, "deploy.key");
    const hosts = path.join(keys, "deploy.known_hosts");
    await writeFile(key, "PRIVATE_FIXTURE_ONLY", { mode: 0o600 });
    await writeFile(hosts, "fixture");
    return { dir,
        keys,
        app,
        remote,
        configure,
        key,
        hosts };
}

test("only map exact checkout roots with private, non-symlinked key files", async t => {
    const { dir, keys, app, remote, configure, key, hosts } = await fixture(t);
    await assert.rejects(repositorySsh(app, path.join(dir, "absent")), /gitBuild.pullFailed/);
    assert.equal(await repositorySsh(dir, keys), undefined);
    const env = await repositorySsh(app, keys + "/");
    assert.equal(env?.DOCKGE_SSH_IDENTITY, key);
    assert.equal(env?.DOCKGE_SSH_HOSTS, hosts);
    assert.equal(env?.GIT_ALLOW_PROTOCOL, "ssh");
    assert.ok(!JSON.stringify(env).includes("PRIVATE_FIXTURE_ONLY"));
    await configure(remote, "../keys/deploy");
    await assert.rejects(repositorySsh(app, keys), /gitBuild.pullFailed/);
    await configure(remote);
    await chmod(key, 0o644);
    await assert.rejects(repositorySsh(app, keys), /gitBuild.pullFailed/);
    await chmod(key, 0o600);
    await rm(hosts);
    await assert.rejects(repositorySsh(app, keys), /gitBuild.pullFailed/);
    await symlink(key, hosts);
    await assert.rejects(repositorySsh(app, keys), /gitBuild.pullFailed/);
});

async function localTransport(t: TestContext) {
    const { dir, keys, app, remote, configure, key, hosts } = await fixture(t);
    const git = (cwd: string, ...args: string[]) => exec("git", [
        "-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args,
    ], { cwd });
    const origin = path.join(dir, "origin");
    await git(dir, "init", "--bare", origin);
    await git(dir, "clone", origin, app);
    await git(app, "commit", "--allow-empty", "-m", "initial");
    await git(app, "push", "-u", "origin", "HEAD");
    await git(app, "remote", "set-url", "origin", remote);
    const log = path.join(dir, "ssh.log");
    // Run real Git transports locally without a network or access to any user key.
    await writeFile(path.join(dir, "ssh"), `#!/bin/sh
printf '%s\\n' "$@" >> "${log}"
for arg do
    case "$arg" in
        git-upload-pack*) exec git-upload-pack "${origin}" ;;
        git-receive-pack*) exec git-receive-pack "${origin}" ;;
    esac
done
exit 1
`, { mode: 0o700 });
    const previous = process.env;
    process.env = { ...previous,
        PATH: dir + path.delimiter + previous.PATH,
        DOCKGE_GIT_SSH_DIR: keys };
    t.after(() => {
        process.env = previous;
    });
    const service = new StackGitService({} as DockgeServer);
    Object.assign(service, { stackPath: async () => app });
    return { dir,
        app,
        git,
        configure,
        log,
        key,
        hosts,
        service };
}

test("Git build pull and stack push use the pinned endpoint and never follow a changed remote", async t => {
    const { dir, app, git, configure, log, key, hosts, service } = await localTransport(t);
    await pullBuildRepositories(dir, [ "app" ]);
    await service.push("app");
    const output = await readFile(log, "utf8");
    for (const arg of [ key, "UserKnownHostsFile=" + hosts, "IdentitiesOnly=yes", "IdentityAgent=none",
        "StrictHostKeyChecking=yes", "BatchMode=yes", "git-upload-pack 'team/app.git'", "git-receive-pack 'team/app.git'" ]) {
        assert.ok(output.split("\n").includes(arg), arg);
    }
    await git(app, "remote", "set-url", "--push", "origin", "git@example.invalid:team/other.git");
    await assert.rejects(service.push("app"), /^Error: gitBuild.pullFailed$/);
    const custom = "ssh://git@example.invalid:2222/team/app.git";
    await git(app, "remote", "set-url", "origin", custom);
    await assert.rejects(pullBuildRepositories(dir, [ "app" ]), /gitBuild.pullFailed/);
    assert.equal(await readFile(log, "utf8"), output);
    await configure(custom);
    await pullBuildRepositories(dir, [ "app" ]);
    assert.ok((await readFile(log, "utf8")).includes("-p\n2222\n--\ngit@example.invalid\n"));
});

test("Git strips IPv6 brackets but must match the pinned literal, port and repository", async t => {
    const { dir, app, git, configure, log, service } = await localTransport(t);
    const remote = "ssh://git@[::1]:2222/team/app.git";
    await configure(remote);
    await git(app, "remote", "set-url", "origin", remote);
    await pullBuildRepositories(dir, [ "app" ]);
    await service.push("app");
    const output = await readFile(log, "utf8");
    for (const command of [ "git-upload-pack", "git-receive-pack" ]) {
        assert.ok(output.includes(`-p\n2222\n--\ngit@::1\n${command} '/team/app.git'\n`));
    }
    for (const changed of [ remote.replace("::1", "::2"), remote.replace("2222", "2223"),
        remote.replace(":2222", ""), remote.replace("app.git", "other.git") ]) {
        await git(app, "remote", "set-url", "origin", changed);
        await assert.rejects(pullBuildRepositories(dir, [ "app" ]), /gitBuild.pullFailed/);
    }
    const invalid = remote.replace("::1", ":::1");
    await configure(invalid);
    await git(app, "remote", "set-url", "origin", invalid);
    await assert.rejects(pullBuildRepositories(dir, [ "app" ]), /gitBuild.pullFailed/);
    assert.equal(await readFile(log, "utf8"), output);
});
