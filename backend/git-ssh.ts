import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ValidationError } from "./util-server";

// Administrator-provided mount outside the stacks, their backups and Docker build contexts.
export async function repositorySsh(checkout: string, configured = process.env.DOCKGE_GIT_SSH_DIR) {
    try {
        const directory = (configured || "/run/dockge-git-ssh").replace(/\/+$/, "");
        if (!/^\/[a-zA-Z0-9_./-]+$/.test(directory)) {
            throw new Error();
        }
        const mount = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
            if (configured || error.code !== "ENOENT") {
                throw error;
            }
        });
        if (!mount) {
            return;
        }
        if (!mount.isDirectory() || await realpath(directory) !== directory) {
            throw new Error();
        }
        const manifest = path.join(directory, "repositories.json");
        const info = await lstat(manifest);
        if (!info.isFile() || info.size > 256 * 1024) {
            throw new Error();
        }
        const entries = JSON.parse(await readFile(manifest, "utf8"));
        if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
            throw new Error();
        }
        const root = await realpath(checkout);
        if (!Object.hasOwn(entries, root)) {
            return;
        }
        const { identity, remote } = entries[root];
        if (typeof identity !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(identity)
            || typeof remote !== "string" || !remote || remote.length > 2048) {
            throw new Error();
        }
        const key = path.join(directory, identity + ".key");
        const hosts = path.join(directory, identity + ".known_hosts");
        const privateKey = await lstat(key);
        if (!privateKey.isFile() || (privateKey.mode & 0o077) || !(await lstat(hosts)).isFile()) {
            throw new Error();
        }
        // Only pass paths, never key contents. Git supplies the actual target to
        // the helper after applying pushurl, insteadOf and branch configuration.
        const helper = fileURLToPath(new URL("../extra/git-ssh.cjs", import.meta.url));
        return {
            GIT_SSH_COMMAND: "node '" + helper.replaceAll("'", "'\\''") + "'",
            GIT_SSH_VARIANT: "ssh",
            GIT_ALLOW_PROTOCOL: "ssh",
            DOCKGE_SSH_IDENTITY: key,
            DOCKGE_SSH_HOSTS: hosts,
            DOCKGE_SSH_REMOTE: remote,
        };
    } catch {
        throw new ValidationError("gitBuild.pullFailed");
    }
}
