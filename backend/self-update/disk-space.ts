import { execFile } from "../buffered-process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const GIB = 1024 ** 3;

export function requiredSelfUpdateFreeBytes(currentImageBytes: number): number {
    if (!Number.isSafeInteger(currentImageBytes) || currentImageBytes <= 0) {
        throw new Error("Current image size is unavailable");
    }
    // Pulling the replacement can temporarily retain both images and unpacked layers.
    return Math.max(2 * GIB, 2 * currentImageBytes + GIB);
}

export function parseDockerFilesystemFreeBytes(output: string): number {
    const row = output.trim().split("\n").at(-1)?.trim().split(/\s+/);
    const availableKib = Number(row?.[3]);
    if (!row || row.length < 6 || !Number.isSafeInteger(availableKib) || availableKib < 0) {
        throw new Error("Docker storage free space could not be read");
    }
    return availableKib * 1024;
}

/** Inspect the Docker daemon's storage filesystem, not the Enhanced container's filesystem. */
export async function checkSelfUpdateDiskSpace(currentImageId: string,
    dockerCommand: (args: string[], timeout?: number) => Promise<string> = async (args, timeout = 30_000) => (await execFileAsync("docker", args, { timeout })).stdout,
): Promise<{ freeBytes: number;
    requiredBytes: number }> {
    if (!/^sha256:[a-f0-9]{64}$/i.test(currentImageId)) {
        throw new Error("Current Docker image ID is invalid");
    }
    const [ rootResult, imageResult ] = await Promise.all([
        dockerCommand([ "info", "--format", "{{.DockerRootDir}}" ]),
        dockerCommand([ "image", "inspect", currentImageId, "--format", "{{.Size}}" ]),
    ]);
    const dockerRoot = rootResult.trim();
    if (!dockerRoot.startsWith("/") || dockerRoot.includes("\n")) {
        throw new Error("Docker storage path is unavailable");
    }
    const imageBytes = Number(imageResult.trim());
    const requiredBytes = requiredSelfUpdateFreeBytes(imageBytes);
    const probeName = `dockge-disk-check-${randomUUID()}`;
    try {
        // NAS engines can spend minutes creating/removing a helper even when df is fast.
        // Avoid inherited database log drivers and image health checks for this one-shot probe.
        const stdout = await dockerCommand([
            "run", "--rm", "--name", probeName, "--pull=never", "--network=none", "--read-only",
            "--no-healthcheck", "--log-driver", "none",
            "-v", `${dockerRoot}:/dockge-docker-root:ro`,
            "--entrypoint", "df", currentImageId, "-Pk", "/dockge-docker-root",
        ], 5 * 60_000);
        return { freeBytes: parseDockerFilesystemFreeBytes(stdout),
            requiredBytes };
    } finally {
        // A timed-out CLI can leave its helper running. Only remove our uniquely named probe.
        try {
            await dockerCommand([ "rm", "-f", probeName ]);
        } catch { /* --rm normally already removed it; never mask the measurement error. */ }
    }
}
