import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { connectionKey, type ConnectionGroup, type ConnectionRow, type ConnectionSnapshot, type NetworkMapSettings } from "../common/network-map";
const RETENTION_SECONDS = 86400;
const MAX_HISTORY = 10000;
interface HistoricalRow { group: Omit<ConnectionGroup, "connections">;
    row: ConnectionRow }
export class NetworkMapManager {
    private settings: NetworkMapSettings = { enabled: false,
        includeGluetun: false };

    private snapshot: ConnectionSnapshot | null = null;
    private history = new Map<string, HistoricalRow>();
    private ready?: Promise<void>;
    private timer?: ReturnType<typeof setTimeout>;
    private pending?: Promise<void>;
    private writes = Promise.resolve();
    private configurations = Promise.resolve();
    private generation = 0;
    private stopped = false;
    private lastError = false;
    private lastAttemptAt: number | null = null;
    constructor(private file: string, private configured: () => boolean, private collect: (includeGluetun: boolean) => Promise<ConnectionSnapshot>, private intervalMs = 15000, private now = Date.now) {}
    start(): Promise<void> {
        this.ready ??= this.initialize();
        return this.ready;
    }

    private async initialize() {
        try {
            const raw = await readFile(this.file, "utf8");
            if (raw.length > 32 * 1024 * 1024) {
                throw new Error("Network map state exceeds limit");
            }
            const saved = JSON.parse(raw);
            this.settings = { enabled: saved.settings?.enabled === true,
                includeGluetun: saved.settings?.includeGluetun === true };
            if (saved.snapshot?.groups && Array.isArray(saved.snapshot.groups)) {
                this.snapshot = saved.snapshot;
            }
            if (Array.isArray(saved.history)) {
                for (const [ key, record ] of saved.history.slice(-MAX_HISTORY)) {
                    if (typeof key === "string" && record?.row?.lastSeen > this.now() / 1000 - RETENTION_SECONDS && record?.group?.containers?.length) {
                        this.history.set(key, record);
                    }
                }
            }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                this.settings.enabled = false;
                this.lastError = true;
            }
        }
        this.schedule(0);
    }

    private schedule(delay = this.intervalMs) {
        clearTimeout(this.timer);
        if (!this.stopped && this.settings.enabled && this.configured()) {
            this.timer = setTimeout(() => {
                void this.sample();
            }, delay);
            this.timer.unref();
        }
    }

    private prune() {
        const oldest = this.now() / 1000 - RETENTION_SECONDS;
        for (const [ key, item ] of this.history) {
            if (item.row.lastSeen < oldest) {
                this.history.delete(key);
            }
        }
        while (this.history.size > MAX_HISTORY) {
            this.history.delete(this.history.keys().next().value!);
        }
    }

    private persist(): Promise<void> {
        this.writes = this.writes.catch(() => {}).then(async () => {
            await mkdir(path.dirname(this.file), { recursive: true });
            const temp = this.file + ".tmp";
            await writeFile(temp, JSON.stringify({ settings: this.settings,
                snapshot: this.snapshot,
                history: [ ...this.history ] }), { mode: 0o600 });
            await rename(temp, this.file);
        });
        return this.writes;
    }

    configure(value: unknown) {
        const result = this.configurations.then(() => this.applySettings(value));
        this.configurations = result.then(() => {}, () => {});
        return result;
    }

    private async applySettings(value: unknown) {
        await this.start();
        if (!value || typeof value !== "object" || !("enabled" in value) || !("includeGluetun" in value) || typeof value.enabled !== "boolean" || typeof value.includeGluetun !== "boolean") {
            throw new Error("Invalid network map settings");
        }
        if (value.enabled && !this.configured()) {
            throw new Error("Network map collector is not configured");
        }
        const previous = this.settings;
        this.settings = { enabled: value.enabled,
            includeGluetun: value.includeGluetun };
        this.generation++;
        clearTimeout(this.timer);
        try {
            await this.persist();
        } catch (error) {
            this.settings = previous;
            this.schedule();
            throw error;
        }
        this.schedule(0);
        return this.state();
    }

    /** A timer owns collection. Reading this state never starts a scan. */
    async state() {
        await this.start();
        this.prune();
        const groups = new Map<string, ConnectionGroup>();
        for (const { group, row } of this.history.values()) {
            const key = group.key + "|" + group.containers.map(c => c.id).join("|");
            const g = groups.get(key) || { ...group,
                key,
                connections: [] };
            g.connections.push(row);
            groups.set(key, g);
        }
        return { enabled: this.configured(),
            settings: this.settings,
            snapshot: this.snapshot,
            historySnapshot: { ...(this.snapshot || { capturedAt: 0,
                unavailable: [],
                geoAvailable: false,
                mode: "socket-history",
                samplingSeconds: this.intervalMs / 1000 }),
            groups: [ ...groups.values() ],
            historySeconds: RETENTION_SECONDS },
            collecting: !!this.pending,
            lastError: this.lastError,
            lastAttemptAt: this.lastAttemptAt,
            historyLimit: MAX_HISTORY };
    }

    sample(): Promise<void> {
        if (this.pending) {
            return this.pending;
        }
        const generation = this.generation;
        this.pending = (async () => {
            if (!this.settings.enabled || !this.configured()) {
                return;
            }
            this.lastAttemptAt = this.now() / 1000;
            try {
                const next = await this.collect(this.settings.includeGluetun);
                if (generation !== this.generation || !this.settings.enabled) {
                    return;
                }
                this.snapshot = next;
                for (const group of next.groups) {
                    for (const row of group.connections) {
                        const key = connectionKey(group, row);
                        const old = this.history.get(key);
                        const metadata = { key: group.key,
                            containers: group.containers,
                            gluetun: group.gluetun,
                            status: group.status,
                            partial: group.partial };
                        this.history.delete(key);
                        this.history.set(key, { group: metadata,
                            row: { ...row,
                                firstSeen: old?.row.firstSeen ?? row.firstSeen,
                                lastSeen: next.capturedAt,
                                observations: (old?.row.observations || 0) + 1 } });
                    }
                }
                this.prune();
                await this.persist();
                this.lastError = false;
            } catch {
                // Preserve the last successful snapshot and history on transient errors.
                this.lastError = true;
            }
        })().finally(() => {
            this.pending = undefined;
            this.schedule();
        });
        return this.pending;
    }

    stop() {
        this.stopped = true;
        this.generation++;
        clearTimeout(this.timer);
    }
}
