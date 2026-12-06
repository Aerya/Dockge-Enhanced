/** Portabase API v1. Credentials and remote payloads never leave this client. */
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { resolveDataDir } from "../data-dir";

export interface PortabaseBinding { stack: string;
    databaseId: string;
    beforeUpdate: boolean }
interface Config { enabled: boolean;
    url: string;
    apiKey: string;
    timeoutSeconds: number;
    bindings: PortabaseBinding[] }
type ObjectValue = Record<string, unknown>;
const defaults = (): Config => ({ enabled: false,
    url: "",
    apiKey: "",
    timeoutSeconds: 900,
    bindings: [] });
const object = (value: unknown): ObjectValue => value !== null && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : {};
const uuid = (value: unknown): string => {
    if (typeof value !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) {
        throw new Error("portabase.invalidId");
    }
    return value;
};
export function portabaseOrigin(value: unknown): string {
    try {
        const url = new URL(String(value));
        if (![ "https:", "http:" ].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
            throw new Error();
        }
        return url.origin;
    } catch {
        throw new Error("portabase.invalidUrl");
    }
}
function backup(value: unknown, databaseId: string) {
    const row = object(value);
    if (row.databaseId !== databaseId || ![ "waiting", "ongoing", "success", "failed" ].includes(String(row.status))) {
        throw new Error("portabase.invalidResponse");
    }
    return { id: uuid(row.id),
        databaseId,
        status: String(row.status),
        createdAt: typeof row.createdAt === "string" ? row.createdAt : null };
}

export class PortabaseManager {
    private file: string;
    private busy = false;
    constructor(dataDir = resolveDataDir(), private pollMs = 2000) {
        this.file = path.join(dataDir, "portabase-settings.json");
    }

    private async read(): Promise<Config> {
        try {
            return JSON.parse(await fs.readFile(this.file, "utf8")) as Config;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                return defaults();
            }
            // Do not retain parse errors: they can contain credential file contents.
            // eslint-disable-next-line preserve-caught-error
            throw new Error("portabase.configError");
        }
    }

    async settings() {
        const { apiKey, ...config } = await this.read();
        return { ...config,
            hasApiKey: Boolean(apiKey),
            busy: this.busy };
    }

    async save(input: unknown) {
        if (this.busy) {
            throw new Error("portabase.busy");
        }
        this.busy = true;
        try {
            const previous = await this.read();
            const body = object(input);
            const url = body.url ? portabaseOrigin(body.url) : "";
            const key = typeof body.apiKey === "string" && body.apiKey ? body.apiKey : url === previous.url ? previous.apiKey : "";
            if (key.length > 4096 || /[\r\n]/.test(key)) {
                throw new Error("portabase.invalidKey");
            }
            const timeoutSeconds = Number(body.timeoutSeconds);
            if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 30 || timeoutSeconds > 3600 || !Array.isArray(body.bindings) || body.bindings.length > 100) {
                throw new Error("portabase.invalidSettings");
            }
            const bindings = body.bindings.map(value => {
                const row = object(value);
                if (typeof row.stack !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(row.stack) || typeof row.beforeUpdate !== "boolean") {
                    throw new Error("portabase.invalidSettings");
                }
                return { stack: row.stack,
                    databaseId: uuid(row.databaseId),
                    beforeUpdate: row.beforeUpdate };
            });
            if (new Set(bindings.map(row => `${row.stack}:${row.databaseId}`)).size !== bindings.length) {
                throw new Error("portabase.invalidSettings");
            }
            const config: Config = { enabled: body.enabled === true,
                url,
                apiKey: body.clearApiKey === true ? "" : key,
                timeoutSeconds,
                bindings };
            if (config.enabled && (!config.url || !config.apiKey)) {
                throw new Error("portabase.credentialsRequired");
            }
            await fs.mkdir(path.dirname(this.file), { recursive: true });
            const tmp = `${this.file}.${randomUUID()}.tmp`;
            try {
                await fs.writeFile(tmp, JSON.stringify(config), { mode: 0o600 });
                await fs.rename(tmp, this.file);
            } finally {
                await fs.rm(tmp, { force: true });
            }
            return await this.settings();
        } finally {
            this.busy = false;
        }
    }

    private async request(config: Config, route: string, method = "GET", timeoutMs = 15000): Promise<unknown> {
        if (!config.enabled || !config.apiKey) {
            throw new Error("portabase.disabled");
        }
        try {
            const response = await fetch(`${portabaseOrigin(config.url)}/api/v1${route}`, {
                method,
                redirect: "error",
                signal: AbortSignal.timeout(timeoutMs),
                headers: { "x-api-key": config.apiKey,
                    "Content-Type": "application/json" },
                ...(method === "POST" ? { body: "{}" } : {}),
            });
            if (!response.ok) {
                await response.body?.cancel();
                throw new Error(response.status === 401 || response.status === 403 ? "portabase.unauthorized" : response.status === 409 ? "portabase.conflict" : "portabase.requestFailed");
            }
            const reader = response.body?.getReader();
            if (!reader) {
                throw new Error("portabase.invalidResponse");
            }
            const chunks: Uint8Array[] = [];
            let size = 0;
            for (;;) {
                const chunk = await reader.read();
                if (chunk.done) {
                    break;
                }
                size += chunk.value.length;
                if (size > 2 * 1024 * 1024) {
                    await reader.cancel();
                    throw new Error("portabase.invalidResponse");
                }
                chunks.push(chunk.value);
            }
            const parsed = object(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            if (!("data" in parsed)) {
                throw new Error("portabase.invalidResponse");
            }
            return parsed.data;
        } catch (error) {
            if (error instanceof Error && error.message.startsWith("portabase.")) {
                throw error;
            }
            // Do not retain fetch causes or remote bodies containing credentials.
            // eslint-disable-next-line preserve-caught-error
            throw new Error("portabase.requestFailed");
        }
    }

    async databases() {
        const rows = await this.request(await this.read(), "/databases");
        if (!Array.isArray(rows) || rows.length > 2000) {
            throw new Error("portabase.invalidResponse");
        }
        return rows.map(value => {
            const row = object(value);
            return { id: uuid(row.id),
                name: String(row.name ?? "").slice(0, 256),
                dbms: String(row.dbms ?? "").slice(0, 40),
                projectId: typeof row.projectId === "string" ? uuid(row.projectId) : null };
        });
    }

    async history(databaseId: string) {
        const rows = await this.request(await this.read(), `/databases/${uuid(databaseId)}/backup`);
        if (!Array.isArray(rows)) {
            throw new Error("portabase.invalidResponse");
        }
        return rows.slice(0, 50).map(row => backup(row, databaseId));
    }

    /** A POST is never retried: a timeout may mean the server already queued it. */
    async run(databaseId: string) {
        if (this.busy) {
            throw new Error("portabase.busy");
        }
        this.busy = true;
        try {
            return backup(await this.request(await this.read(), `/databases/${uuid(databaseId)}/backup`, "POST"), databaseId);
        } finally {
            this.busy = false;
        }
    }

    /** Fail closed even when integration is disabled but a protection binding remains. */
    async beforeUpdate(stack: string) {
        if (this.busy) {
            throw new Error("portabase.busy");
        }
        this.busy = true;
        try {
            const config = await this.read();
            const bindings = config.bindings.filter(row => row.stack === stack && row.beforeUpdate);
            if (!bindings.length) {
                return;
            }
            const deadline = Date.now() + config.timeoutSeconds * 1000;
            const timeout = () => {
                const remaining = deadline - Date.now();
                if (remaining <= 0) {
                    throw new Error("portabase.timeout");
                }
                return Math.min(15000, remaining);
            };
            for (const binding of bindings) {
                const route = `/databases/${uuid(binding.databaseId)}/backup`;
                const started = backup(await this.request(config, route, "POST", timeout()), binding.databaseId);
                for (;;) {
                    const current = backup(await this.request(config, `${route}/${started.id}`, "GET", timeout()), binding.databaseId);
                    if (current.id !== started.id) {
                        throw new Error("portabase.invalidResponse");
                    }
                    if (current.status === "success") {
                        break;
                    }
                    if (current.status === "failed") {
                        throw new Error("portabase.backupFailed");
                    }
                    await new Promise(resolve => setTimeout(resolve, Math.min(this.pollMs, timeout())));
                }
            }
        } finally {
            this.busy = false;
        }
    }
}
const managers = new Map<string, PortabaseManager>();
export function portabaseFor(dataDir = resolveDataDir()) {
    const key = path.resolve(dataDir);
    if (!managers.has(key)) {
        managers.set(key, new PortabaseManager(key));
    }
    return managers.get(key)!;
}
