import path from "node:path";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { request } from "node:http";

export function managedMapPaths(dataDir: string) {
    const root = path.resolve(dataDir, "network-map");
    return { root,
        runtime: path.join(root, "runtime"),
        socket: path.join(root, "runtime", "collector.sock"),
        token: path.join(root, "runtime", "token"),
        ready: path.join(root, "ready") };
}

export function mapConfigured(dataDir: string): boolean {
    return !!(process.env.DOCKGE_NETWORK_MAP_URL && process.env.DOCKGE_NETWORK_MAP_TOKEN_FILE) || existsSync(managedMapPaths(dataDir).ready);
}

/** Fixed local socket only: the browser cannot select a destination or credential file. */
export async function managedMapRequest(dataDir: string, body: unknown): Promise<unknown> {
    const paths = managedMapPaths(dataDir);
    const token = (await readFile(paths.token, "utf8")).trim();
    if (token.length < 32) {
        throw new Error("Invalid collector token");
    }
    const raw = JSON.stringify(body);
    return new Promise((resolve, reject) => {
        const req = request({ socketPath: paths.socket,
            path: "/snapshot",
            method: "POST",
            headers: { Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(raw) } }, res => {
            const chunks: Buffer[] = [];
            let size = 0;
            res.on("data", chunk => {
                size += chunk.length;
                if (size > 16 * 1024 * 1024) {
                    req.destroy(new Error("Collector response exceeds limit"));
                } else {
                    chunks.push(chunk);
                }
            });
            res.on("error", reject);
            res.on("end", () => {
                try {
                    if (res.statusCode !== 200) {
                        throw new Error("Collector unavailable");
                    }
                    resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
                } catch (error) {
                    reject(error);
                }
            });
        });
        const deadline = setTimeout(() => req.destroy(new Error("Collector timeout")), 20000);
        req.on("close", () => clearTimeout(deadline));
        req.on("error", reject);
        req.end(raw);
    });
}
