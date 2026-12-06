/**
 * MonitoringWatcher - crash-loop detection and optional Docker health auto-heal.
 * Notifications via Discord + Apprise.
 */

import { spawn } from "child_process";
import childProcessAsync from "../buffered-process";
import * as path from "path";
import * as fs from "fs/promises";
import { R } from "redbean-node";
import { MonitoringHistoryCollector } from "../monitoring-history";
import { StackResourceHistoryCollector } from "../stack-resource-history";
import { DiscordNotifier } from "../notification/discord";
import { AppriseNotifier } from "../notification/apprise";
import { getNotificationLang, getNotificationLocale, notificationText, NotificationLang } from "../notification/notification-lang";
import { Settings } from "../settings";
import { DockgeServer } from "../dockge-server";
import { Stack } from "../stack";
import { isRolloutDraining, hasPendingRollout, withStackMutation } from "../stack-mutation";
import { log } from "../log";
import { resolveDataDir } from "../data-dir";

const DATA_DIR              = resolveDataDir();
const SETTINGS_PATH         = path.join(DATA_DIR, "monitoring-settings.json");
const CRASH_EVENTS_PATH     = path.join(DATA_DIR, "crash-events.json");
const HEALTH_EVENTS_PATH    = path.join(DATA_DIR, "health-events.json");
const WATCHER_SETTINGS_PATH = path.join(DATA_DIR, "watcher-settings.json");

export type HealthAutoHealMode = "notify" | "restart_container" | "restart_service" | "stack_aware";
type HealthActionStatus = "notified" | "success" | "failed" | "skipped";

export interface CrashExclusion {
    containerName: string;
    expiresAt: string | null;
}

export interface MonitoringSettings {
    crashLoopEnabled: boolean;
    crashLoopThreshold: number;
    crashLoopWindowMinutes: number;
    crashLoopCooldownMinutes: number;
    healthcheckEnabled: boolean;
    healthcheckAutoHealMode: HealthAutoHealMode;
    healthcheckCooldownMinutes: number;
    discordWebhooks: string[];
    appriseUrls: string[];
    notificationLang: NotificationLang;
    lowPowerMode: boolean;
    historyEnabled: boolean;
    stackHistoryEnabled: boolean;
    historyPreset: "24h" | "7d" | "1m" | "custom";
    historyAmount: number;
    historyUnit: "days" | "weeks" | "months" | "years";
}

export interface CrashEvent {
    containerName: string;
    containerId: string;
    restartCount: number;
    windowMinutes: number;
    timestamp: string;
}

export interface HealthEvent {
    containerName: string;
    containerId: string;
    stackName: string | null;
    serviceName: string | null;
    healthStatus: string;
    action: HealthAutoHealMode;
    actionStatus: HealthActionStatus;
    message: string;
    timestamp: string;
}

interface DockerEvent {
    Action?: string;
    status?: string;
    id?: string;
    Actor?: {
        ID?: string;
        Attributes?: Record<string, string | undefined>;
    };
}

const DEFAULT_SETTINGS: MonitoringSettings = {
    crashLoopEnabled: false,
    crashLoopThreshold: 5,
    crashLoopWindowMinutes: 10,
    crashLoopCooldownMinutes: 60,
    healthcheckEnabled: false,
    healthcheckAutoHealMode: "notify",
    healthcheckCooldownMinutes: 30,
    discordWebhooks: [],
    appriseUrls: [],
    notificationLang: "fr",
    lowPowerMode: false,
    historyEnabled: false,
    stackHistoryEnabled: false,
    historyPreset: "24h",
    historyAmount: 7,
    historyUnit: "days",
};

export class MonitoringWatcher {
    private static _instance: MonitoringWatcher;

    settings: MonitoringSettings = { ...DEFAULT_SETTINGS };

    private server: DockgeServer | null = null;
    private crashTimestamps:   Map<string, number[]> = new Map();
    private crashCooldowns:    Map<string, number>   = new Map();
    private healthCooldowns:   Map<string, number>   = new Map();
    private recentCrashEvents: CrashEvent[]          = [];
    private recentHealthEvents: HealthEvent[]        = [];
    private exclusionsCache:   CrashExclusion[]      = [];
    private dockerEventProc: ReturnType<typeof spawn> | null = null;
    private dockerEventBuffer = "";

    static getInstance(): MonitoringWatcher {
        if (!MonitoringWatcher._instance) {
            MonitoringWatcher._instance = new MonitoringWatcher();
        }
        return MonitoringWatcher._instance;
    }

    setServer(server: DockgeServer): void {
        this.server = server;
    }

    async loadSettings(): Promise<void> {
        try {
            const raw = await fs.readFile(SETTINGS_PATH, "utf8");
            this.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) as Partial<MonitoringSettings> };
            this.settings.stackHistoryEnabled = this.settings.stackHistoryEnabled === true;
            if (!["notify", "restart_container", "restart_service", "stack_aware"].includes(this.settings.healthcheckAutoHealMode)) {
                this.settings.healthcheckAutoHealMode = "notify";
            }
            if (![ "24h", "7d", "1m", "custom" ].includes(this.settings.historyPreset)) {
                this.settings.historyPreset = "24h";
            }
            if (![ "days", "weeks", "months", "years" ].includes(this.settings.historyUnit)) {
                this.settings.historyUnit = "days";
            }
            if (!Number.isSafeInteger(this.settings.historyAmount) || this.settings.historyAmount < 1) {
                this.settings.historyAmount = 7;
            }
        } catch {
            this.settings = { ...DEFAULT_SETTINGS };
        }
    }

    async saveSettings(partial: Partial<MonitoringSettings>): Promise<void> {
        const safePartial = { ...partial };
        const changedKeys = Object.keys(partial) as Array<keyof MonitoringSettings>;
        if (
            safePartial.healthcheckAutoHealMode !== undefined &&
            !["notify", "restart_container", "restart_service", "stack_aware"].includes(safePartial.healthcheckAutoHealMode)
        ) {
            safePartial.healthcheckAutoHealMode = "notify";
        }
        if (safePartial.historyPreset !== undefined && ![ "24h", "7d", "1m", "custom" ].includes(safePartial.historyPreset)) {
            safePartial.historyPreset = "24h";
        }
        if (safePartial.historyUnit !== undefined && ![ "days", "weeks", "months", "years" ].includes(safePartial.historyUnit)) {
            safePartial.historyUnit = "days";
        }
        if (safePartial.historyAmount !== undefined) {
            const amount = Number(safePartial.historyAmount);
            safePartial.historyAmount = Number.isSafeInteger(amount) && amount > 0 ? amount : 7;
        }
        this.settings = { ...this.settings, ...safePartial };
        await this.persistSettings();
        if (changedKeys.length > 0 && changedKeys.every(key => [ "historyPreset", "historyAmount", "historyUnit" ].includes(key))) {
            // Préférences d'affichage uniquement : ne pas redémarrer le watcher
            // ni réinitialiser le compteur CPU de l'échantillonneur.
            return;
        }
        await this.startIfEnabled();
    }

    private async persistSettings(): Promise<void> {
        await fs.mkdir(DATA_DIR, { recursive: true });
        await fs.writeFile(SETTINGS_PATH, JSON.stringify(this.settings, null, 2));
    }

    async startIfEnabled(): Promise<void> {
        await this.loadSettings();
        await this.loadCrashEvents();
        await this.loadHealthEvents();
        await this.loadExclusionsFromDb();
        this.stop();
        await MonitoringHistoryCollector.getInstance().setEnabled(this.settings.historyEnabled);
        await StackResourceHistoryCollector.getInstance().setEnabled(this.settings.stackHistoryEnabled);
        if (this.settings.crashLoopEnabled || this.settings.healthcheckEnabled) {
            this.startDockerEvents();
        }
    }

    private async loadExclusionsFromDb(): Promise<void> {
        try {
            const rows = await R.getAll("SELECT container_name, expires_at FROM crash_exclusion") as { container_name: string; expires_at: string | null }[];
            this.exclusionsCache = rows.map(r => ({
                containerName: r.container_name,
                expiresAt:     r.expires_at ?? null,
            }));
        } catch {
            this.exclusionsCache = [];
        }
    }

    private async loadCrashEvents(): Promise<void> {
        try {
            const raw = await fs.readFile(CRASH_EVENTS_PATH, "utf8");
            const events = JSON.parse(raw) as CrashEvent[];
            const cutoff = Date.now() - 86_400_000;
            this.recentCrashEvents = events.filter(e => new Date(e.timestamp).getTime() > cutoff);
        } catch {
            this.recentCrashEvents = [];
        }
    }

    private async loadHealthEvents(): Promise<void> {
        try {
            const raw = await fs.readFile(HEALTH_EVENTS_PATH, "utf8");
            const events = JSON.parse(raw) as HealthEvent[];
            const cutoff = Date.now() - 86_400_000;
            this.recentHealthEvents = events.filter(e => new Date(e.timestamp).getTime() > cutoff);
        } catch {
            this.recentHealthEvents = [];
        }
    }

    private async saveCrashEvents(): Promise<void> {
        try {
            await fs.mkdir(DATA_DIR, { recursive: true });
            await fs.writeFile(CRASH_EVENTS_PATH, JSON.stringify(this.recentCrashEvents, null, 2));
        } catch { /* ignore */ }
    }

    private async saveHealthEvents(): Promise<void> {
        try {
            await fs.mkdir(DATA_DIR, { recursive: true });
            await fs.writeFile(HEALTH_EVENTS_PATH, JSON.stringify(this.recentHealthEvents, null, 2));
        } catch { /* ignore */ }
    }

    private stop(): void {
        if (this.dockerEventProc) {
            try { this.dockerEventProc.kill(); } catch { /* ignore */ }
            this.dockerEventProc = null;
        }
    }

    private startDockerEvents(): void {
        this.dockerEventBuffer = "";
        const filters = [];
        if (this.settings.crashLoopEnabled) {
            filters.push("--filter", "event=die", "--filter", "event=destroy");
        }
        if (this.settings.healthcheckEnabled) {
            filters.push("--filter", "event=health_status");
        }

        this.dockerEventProc = spawn("docker", [
            "events", "--format", "{{json .}}", ...filters,
        ]);

        this.dockerEventProc.stdout?.on("data", (chunk: Buffer) => {
            this.dockerEventBuffer += chunk.toString();
            const lines = this.dockerEventBuffer.split("\n");
            this.dockerEventBuffer = lines.pop() ?? "";
            for (const line of lines.filter(Boolean)) {
                this.handleDockerEventLine(line);
            }
        });

        this.dockerEventProc.on("close", () => {
            this.dockerEventProc = null;
            if (this.settings.crashLoopEnabled || this.settings.healthcheckEnabled) {
                setTimeout(() => this.startDockerEvents(), 5_000);
            }
        });
    }

    private handleDockerEventLine(line: string): void {
        try {
            const ev = JSON.parse(line) as DockerEvent;
            const attrs = ev.Actor?.Attributes ?? {};
            const eventId = ev.Actor?.ID ?? ev.id;
            const name = attrs.name ?? eventId?.slice(0, 12) ?? "unknown";
            const id = eventId ?? name;
            const status = ev.Action ?? ev.status ?? "";

            // A replacement with the same name is a different container.
            if (status === "destroy") {
                this.crashTimestamps.delete(id);
                this.crashCooldowns.delete(id);
            }

            if (this.settings.crashLoopEnabled && status === "die") {
                this.onContainerDie(name, id);
            }

            const healthStatus = attrs.health_status ?? status.replace(/^health_status:\s*/, "");
            if (this.settings.healthcheckEnabled && status.startsWith("health_status") && healthStatus === "unhealthy") {
                this.onContainerUnhealthy(ev, name, id).catch(e => {
                    log.warn("monitoring", `Health event handling failed for ${name}: ${e instanceof Error ? e.message : String(e)}`);
                });
            }
        } catch {
            /* ignore malformed line */
        }
    }

    private onContainerDie(name: string, id: string): void {
        if (this.isExcluded(name)) return;

        const now       = Date.now();
        const windowMs  = this.settings.crashLoopWindowMinutes * 60_000;

        const ts = (this.crashTimestamps.get(id) ?? []).concat(now)
            .filter(t => now - t < windowMs);
        this.crashTimestamps.set(id, ts);

        if (ts.length >= this.settings.crashLoopThreshold) {
            const lastAlert  = this.crashCooldowns.get(id) ?? 0;
            const cooldownMs = this.settings.crashLoopCooldownMinutes * 60_000;
            if (now - lastAlert >= cooldownMs) {
                this.crashCooldowns.set(id, now);
                this.crashTimestamps.set(id, []);

                const event: CrashEvent = {
                    containerName: name,
                    containerId:   id,
                    restartCount:  ts.length,
                    windowMinutes: this.settings.crashLoopWindowMinutes,
                    timestamp:     new Date().toISOString(),
                };

                this.recentCrashEvents.unshift(event);
                this.trimCrashEvents();
                this.saveCrashEvents().catch(() => { /* ignore */ });
                this.sendCrashAlert(event).catch(() => { /* ignore */ });
            }
        }
    }

    private async onContainerUnhealthy(ev: DockerEvent, name: string, id: string): Promise<void> {
        if (isRolloutDraining(id)) {
            return;
        }
        const now = Date.now();
        const cooldownMs = Math.max(1, this.settings.healthcheckCooldownMinutes) * 60_000;
        const lastAction = this.healthCooldowns.get(name) ?? 0;
        if (now - lastAction < cooldownMs) {
            return;
        }
        this.healthCooldowns.set(name, now);

        const attrs = ev.Actor?.Attributes ?? {};
        const composeProject = attrs["com.docker.compose.project"] ?? null;
        const external = composeProject && this.server ? await this.server.externalStacks.getByProject(composeProject) : undefined;
        const stackName = external?.name ?? composeProject;
        const serviceName = attrs["com.docker.compose.service"] ?? null;
        const directory = attrs["com.docker.compose.project.working_dir"];
        const projectDirectory = directory && path.isAbsolute(directory) ? path.resolve(directory) : undefined;
        const action = this.settings.healthcheckAutoHealMode;
        const event: HealthEvent = {
            containerName: name,
            containerId: id,
            stackName,
            serviceName,
            healthStatus: "unhealthy",
            action,
            actionStatus: "notified",
            message: "Notification only",
            timestamp: new Date().toISOString(),
        };

        if (projectDirectory && hasPendingRollout(projectDirectory)) {
            event.actionStatus = "skipped";
            event.message = "Rolling update recovery owns this service; failure reported without concurrent auto-healing";
        } else if (action !== "notify") {
            const result = await this.applyHealthAction(action, name, id, stackName, serviceName, projectDirectory);
            event.actionStatus = result.ok ? "success" : "failed";
            event.message = result.message;
        }

        this.recentHealthEvents.unshift(event);
        this.trimHealthEvents();
        this.saveHealthEvents().catch(() => { /* ignore */ });
        await this.sendHealthAlert(event);
    }

    private async applyHealthAction(
        action: HealthAutoHealMode,
        containerName: string,
        containerId: string,
        stackName: string | null,
        serviceName: string | null,
        projectDirectory?: string
    ): Promise<{ ok: boolean; message: string }> {
        try {
            if (action === "restart_container") {
                const restart = async () => {
                    await childProcessAsync.spawn("docker", [ "restart", containerId || containerName ], { encoding: "utf-8" });
                };
                await (projectDirectory ? withStackMutation(projectDirectory, restart, "auto-heal") : restart());
                return { ok: true, message: "Container restarted" };
            }

            if (!stackName || !serviceName || !this.server) {
                const restart = async () => {
                    await childProcessAsync.spawn("docker", [ "restart", containerId || containerName ], { encoding: "utf-8" });
                };
                await (projectDirectory ? withStackMutation(projectDirectory, restart, "auto-heal") : restart());
                return { ok: true, message: "No managed compose service found, container restarted" };
            }

            const stack = await Stack.getStack(this.server, stackName);

            if (action === "restart_service") {
                await stack.restartService(serviceName);
                return { ok: true, message: `Compose service restarted: ${serviceName}` };
            }

            const affectedServices = await stack.getServiceActionTargets(serviceName);
            if (affectedServices.length > 1) {
                await stack.recreateServiceInBackground(serviceName);
                return { ok: true, message: `Compose services recreated with their shared network namespace: ${affectedServices.join(", ")}` };
            }

            await stack.restartService(serviceName);
            return { ok: true, message: `Compose service restarted: ${serviceName}` };
        } catch (e) {
            return { ok: false, message: e instanceof Error ? e.message : String(e) };
        }
    }

    private trimCrashEvents(): void {
        if (this.recentCrashEvents.length > 50) this.recentCrashEvents.splice(50);
        const cutoff = Date.now() - 86_400_000;
        this.recentCrashEvents = this.recentCrashEvents.filter(e => new Date(e.timestamp).getTime() > cutoff);
    }

    private trimHealthEvents(): void {
        if (this.recentHealthEvents.length > 50) this.recentHealthEvents.splice(50);
        const cutoff = Date.now() - 86_400_000;
        this.recentHealthEvents = this.recentHealthEvents.filter(e => new Date(e.timestamp).getTime() > cutoff);
    }

    private async loadAppriseNotifier(): Promise<AppriseNotifier | null> {
        try {
            const raw  = await fs.readFile(WATCHER_SETTINGS_PATH, "utf8");
            const data = JSON.parse(raw) as Record<string, unknown>;
            const serverUrl = typeof data.appriseServerUrl === "string" ? data.appriseServerUrl : "";
            if (!serverUrl) return null;
            const urls = this.settings.appriseUrls ?? [];
            if (urls.length === 0) return null;
            return new AppriseNotifier(serverUrl, urls);
        } catch { return null; }
    }

    private async sendCrashAlert(event: CrashEvent): Promise<void> {
        const discord = this.settings.discordWebhooks.length > 0
            ? new DiscordNotifier(this.settings.discordWebhooks)
            : null;
        const apprise = await this.loadAppriseNotifier();
        if (!discord && !apprise) return;

        const hostname       = (await Settings.get("primaryHostname")) || "";
        const hostnamePrefix = hostname ? `[${hostname}] ` : "";
        const footerHost     = hostname ? ` - ${hostname}` : "";

        const lang = await getNotificationLang();
        const locale = getNotificationLocale(lang);
        const tr = (fr: string, en: string, es: string, zhCN: string) => notificationText(lang, fr, en, es, zhCN);

        const title = `${hostnamePrefix}` + tr(
            `Boucle de crash - ${event.containerName}`,
            `Crash loop - ${event.containerName}`,
            `Bucle de fallos - ${event.containerName}`,
            `崩溃循环 - ${event.containerName}`,
        );
        const desc = tr(
            `Le conteneur **${event.containerName}** a redémarré **${event.restartCount} fois** en ${event.windowMinutes} min.`,
            `Container **${event.containerName}** restarted **${event.restartCount} times** in ${event.windowMinutes} min.`,
            `El contenedor **${event.containerName}** se reinició **${event.restartCount} veces** en ${event.windowMinutes} min.`,
            `容器 **${event.containerName}** 在 ${event.windowMinutes} 分钟内重启了 **${event.restartCount} 次**。`,
        );

        if (discord) {
            await discord.sendEmbed({
                title, color: 0xef4444, description: desc, fields: [],
                footer: `Dockge Enhanced - Monitoring${footerHost} - ${new Date().toLocaleString(locale)}`,
            });
        }
        if (apprise) await apprise.send({ title, body: desc, type: "failure" });
    }

    private async sendHealthAlert(event: HealthEvent): Promise<void> {
        const discord = this.settings.discordWebhooks.length > 0
            ? new DiscordNotifier(this.settings.discordWebhooks)
            : null;
        const apprise = await this.loadAppriseNotifier();
        if (!discord && !apprise) return;

        const hostname       = (await Settings.get("primaryHostname")) || "";
        const hostnamePrefix = hostname ? `[${hostname}] ` : "";
        const footerHost     = hostname ? ` - ${hostname}` : "";

        const lang = await getNotificationLang();
        const locale = getNotificationLocale(lang);
        const tr = (fr: string, en: string, es: string, zhCN: string) => notificationText(lang, fr, en, es, zhCN);
        const actionLabel = this.healthActionLabel(event.action, lang);
        const statusLabel = event.actionStatus === "success"
            ? tr("action réussie", "action succeeded", "acción correcta", "操作成功")
            : event.actionStatus === "failed"
                ? tr("action échouée", "action failed", "acción fallida", "操作失败")
                : tr("notification seule", "notification only", "solo notificación", "仅通知");

        const title = `${hostnamePrefix}` + tr(
            `Healthcheck unhealthy - ${event.containerName}`,
            `Healthcheck unhealthy - ${event.containerName}`,
            `Healthcheck unhealthy - ${event.containerName}`,
            `健康检查异常 - ${event.containerName}`,
        );
        const desc = tr(
            `Le conteneur **${event.containerName}** est passé en **unhealthy**. Mode: **${actionLabel}** (${statusLabel}). ${event.message}`,
            `Container **${event.containerName}** became **unhealthy**. Mode: **${actionLabel}** (${statusLabel}). ${event.message}`,
            `El contenedor **${event.containerName}** pasó a **unhealthy**. Modo: **${actionLabel}** (${statusLabel}). ${event.message}`,
            `容器 **${event.containerName}** 变为 **unhealthy**。模式：**${actionLabel}**（${statusLabel}）。${event.message}`,
        );

        if (discord) {
            await discord.sendEmbed({
                title,
                color: event.actionStatus === "failed" ? 0xef4444 : 0xf59e0b,
                description: desc,
                fields: [
                    { name: tr("Stack", "Stack", "Stack", "堆栈"), value: event.stackName ?? "-", inline: true },
                    { name: tr("Service", "Service", "Servicio", "服务"), value: event.serviceName ?? "-", inline: true },
                ],
                footer: `Dockge Enhanced - Monitoring${footerHost} - ${new Date().toLocaleString(locale)}`,
            });
        }
        if (apprise) await apprise.send({ title, body: desc, type: event.actionStatus === "failed" ? "failure" : "warning" });
    }

    private healthActionLabel(action: HealthAutoHealMode, lang: NotificationLang): string {
        const labels: Record<HealthAutoHealMode, [string, string, string, string]> = {
            notify: [ "Notification seule", "Notify only", "Solo notificación", "仅通知" ],
            restart_container: [ "Redémarrer le conteneur", "Restart container", "Reiniciar contenedor", "重启容器" ],
            restart_service: [ "Redémarrer le service Compose", "Restart Compose service", "Reiniciar servicio Compose", "重启 Compose 服务" ],
            stack_aware: [ "Intelligent stack/network", "Stack/network aware", "Inteligente stack/red", "智能堆栈/网络" ],
        };
        return notificationText(lang, ...labels[action]);
    }

    getRecentCrashEvents(): CrashEvent[] {
        return this.recentCrashEvents.filter(e => !this.isExcluded(e.containerName));
    }

    getRecentHealthEvents(): HealthEvent[] {
        return [...this.recentHealthEvents];
    }

    clearCrashEvents(): void {
        this.recentCrashEvents = [];
        this.saveCrashEvents().catch(() => { /* ignore */ });
    }

    clearHealthEvents(): void {
        this.recentHealthEvents = [];
        this.saveHealthEvents().catch(() => { /* ignore */ });
    }

    getSettingsSafe(): MonitoringSettings {
        return { ...this.settings };
    }

    isExcluded(containerName: string): boolean {
        const now  = Date.now();
        const excl = this.exclusionsCache.find(e => e.containerName === containerName);
        if (!excl) return false;
        if (excl.expiresAt === null) return true;
        return new Date(excl.expiresAt).getTime() > now;
    }

    async getExclusions(): Promise<CrashExclusion[]> {
        const now     = Date.now();
        const expired = this.exclusionsCache.filter(
            e => e.expiresAt !== null && new Date(e.expiresAt).getTime() <= now,
        );
        for (const e of expired) {
            await R.exec("DELETE FROM crash_exclusion WHERE container_name = ?", [e.containerName]);
        }
        this.exclusionsCache = this.exclusionsCache.filter(
            e => e.expiresAt === null || new Date(e.expiresAt).getTime() > now,
        );
        return [...this.exclusionsCache];
    }

    async addExclusion(containerName: string, durationHours: number | null): Promise<void> {
        const expiresAt = durationHours === null
            ? null
            : new Date(Date.now() + durationHours * 3_600_000).toISOString();

        await R.exec(
            `INSERT INTO crash_exclusion (container_name, expires_at)
             VALUES (?, ?)
             ON CONFLICT(container_name) DO UPDATE SET expires_at = excluded.expires_at`,
            [containerName, expiresAt],
        );

        const idx = this.exclusionsCache.findIndex(e => e.containerName === containerName);
        if (idx >= 0) {
            this.exclusionsCache[idx] = { containerName, expiresAt };
        } else {
            this.exclusionsCache.push({ containerName, expiresAt });
        }
    }

    async removeExclusion(containerName: string): Promise<void> {
        await R.exec("DELETE FROM crash_exclusion WHERE container_name = ?", [containerName]);
        this.exclusionsCache = this.exclusionsCache.filter(e => e.containerName !== containerName);
    }

    async clearExclusions(): Promise<void> {
        await R.exec("DELETE FROM crash_exclusion");
        this.exclusionsCache = [];
    }
}
