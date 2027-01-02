import { execFile } from "../buffered-process";
import { promisify } from "node:util";
import { chmod, mkdtemp, rm, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

// Review upstream multi-architecture manifests when updating these tools.
// Only the database is refreshed at scan time. No mutable scanner tags.
// regclient/regctl:v0.12.1-alpine includes sh, sleep and tar. The scratch variant cannot run this workflow.
export const REGCTL = "regclient/regctl@sha256:bf2e879cfff70af635d958c9ad7b7026453f7316545dc358a05715fe9d47c017";
export const MALCONTENT = "cgr.dev/chainguard/malcontent@sha256:81d7d61bd53333f8ee62bc4a2a8dfb1b356b63f8c65564b33cce12ad7933c5b9";
export const TRIVY = "ghcr.io/aquasecurity/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36";
export const FALCO = "falcosecurity/falco@sha256:1562a643953f938e02f47319b5214d93a235f11f646d60e9b8a516fd5a64698e";
export const DIGEST = /^sha256:[a-f0-9]{64}$/;
export type Docker = (args: string[], timeout?: number) => Promise<string>;
const exec = promisify(execFile);

// Never forward raw process output, paths, image config or registry credentials to logs or clients.
export const docker: Docker = async (args, timeout = 30_000) => {
    try {
        return (await exec("docker", args, { timeout,
            maxBuffer: 64 * 1024 ** 2,
            encoding: "utf8" })).stdout;
    } catch {
        throw new Error("Docker security operation failed: " + args[0]);
    }
};

export const sandbox = [ "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "2g", "--log-driver", "none", "--label", "io.dockge.security=helper" ];

export async function temporaryTool<T>(args: string[], run: (id: string) => Promise<T>, command = docker): Promise<T> {
    const name = "dockge-scan-" + randomUUID();
    try {
        await command([ "create", "--name", name, ...sandbox, ...args ], 300_000);
        return await run(name);
    } finally {
        await command([ "rm", "-f", name ]).catch(() => undefined);
    }
}

export async function withArchive<T>(id: string, size: number, run: (file: string, dir: string) => Promise<T>, command = docker): Promise<T> {
    if (!DIGEST.test(id) || !Number.isSafeInteger(size) || size < 0 || size > 16 * 1024 ** 3) {
        throw new Error("Invalid or oversized local image");
    }
    const dir = await mkdtemp(join(tmpdir(), "dockge-archive-"));
    try {
        const free = await statfs(dir);
        if (free.bavail * free.bsize < size * 2 + 1024 ** 3) {
            throw new Error("Insufficient temporary storage");
        }
        const file = join(dir, "image.tar");
        await command([ "image", "save", "--output", file, id ], 600_000);
        // mkdtemp parent is private. Non-root scanners read a copy in their own namespace.
        await chmod(file, 0o644);
        return await run(file, dir);
    } finally {
        await rm(dir, { recursive: true,
            force: true });
    }
}
