/**
 * TrivyScanner — Scanne les images Docker avec Trivy et notifie Discord selon la sévérité.
 * Fichier : backend/watchers/trivy-scanner.ts
 */

import { scheduleInTimezone } from "../scheduling-cron";
import { docker, DIGEST, temporaryTool, TRIVY, withArchive } from "../security/tools";
import { runningImages } from "../security/manager";
import * as path from "path";
import { DiscordNotifier } from "../notification/discord";
import { AppriseNotifier } from "../notification/apprise";
import { getNotificationLang, getNotificationLocale, notificationText, NotificationLang } from "../notification/notification-lang";
import { Settings } from "../settings";
import { log } from "../log";
import { resolveDataDir } from "../data-dir";
import { comparisonRunning } from "./trivy-comparison-runner";

const DATA_DIR = resolveDataDir();
const SETTINGS_PATH = path.join(DATA_DIR, "trivy-settings.json");
const WATCHER_SETTINGS_PATH = path.join(DATA_DIR, "watcher-settings.json");
const STATUS_PATH = path.join(DATA_DIR, "trivy-status.json");

type Severity = "UNKNOWN" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

const SEVERITY_LEVELS: Record<Severity, number> = {
    UNKNOWN: 0,
    LOW: 1,
    MEDIUM: 2,
    HIGH: 3,
    CRITICAL: 4,
};

const SEVERITY_COLORS: Record<Severity, number> = {
    UNKNOWN: 0x6b7280,
    LOW: 0x3b82f6,
    MEDIUM: 0xf59e0b,
    HIGH: 0xf97316,
    CRITICAL: 0xef4444,
};

const SEVERITY_EMOJI: Record<Severity, string> = {
    UNKNOWN: "⚪",
    LOW: "🔵",
    MEDIUM: "🟡",
    HIGH: "🟠",
    CRITICAL: "🔴",
};

function sanitizeIntervalHours(value: unknown, fallback = 24): number {
    const interval = Number(value);
    if (!Number.isFinite(interval)) {
        return fallback;
    }
    return Math.min(168, Math.max(1, Math.floor(interval)));
}

function sanitizeTimeoutMinutes(value: unknown, fallback = 10): number {
    const timeout = Number(value);
    if (!Number.isFinite(timeout)) {
        return fallback;
    }
    return Math.min(120, Math.max(1, Math.floor(timeout)));
}

export function selectTrivyScanTarget(reportedImage: string, originalImage?: string): string {
    if (/^[a-f0-9]{6,64}$/.test(reportedImage)) {
        return reportedImage;
    }
    return originalImage || reportedImage;
}

// Older single-image results stored only the display label "manuel".
// Mark new ones explicitly because a real Compose project can have that name.
export function manualTrivyTarget(previous: Array<{ image: string;
    stack: string;
    manual?: boolean;
    imageId?: string }>, running: Array<{ image: string;
        stack: string }> | undefined, image: string, stack?: string, imageId?: string) {
    if (!stack) {
        return true;
    }
    if (stack !== "manuel" || !Array.isArray(previous)) {
        return false;
    }
    const row = previous.find(r => r.stack === stack && r.image === image && r.imageId === imageId);
    if (!row || row.manual !== undefined || imageId) {
        return row?.manual === true;
    }
    // A legacy row has no origin marker and no immutable ID. Prefer the
    // running project when present, even if its image tag has since moved.
    // Undefined keeps an unresolved legacy origin retryable after a Docker outage.
    return running ? !running.some(c => c.stack === stack && c.image === image) : undefined;
}

export function runningTrivyTargets(images: Array<{ image: string;
    stack: string;
    scanTarget: string }>, image: string, stack: string, imageId?: string) {
    const targets = images.filter(c => c.stack === stack && c.image === image && (!imageId || c.scanTarget === imageId));
    if (!targets.length || targets.some(c => !DIGEST.test(c.scanTarget))) {
        throw new Error("Requested container image is no longer running");
    }
    return targets;
}

interface ScannerSettings {
    enabled: boolean;
    intervalHours: number;
    discordWebhooks: string[];    // liste de webhooks (migration auto depuis discordWebhook)
    appriseUrls: string[];        // URLs Apprise propres au scanner Trivy
    minSeverityAlert: Severity;
    ignoreUnfixed: boolean;
    scanTimeoutMinutes: number;
    notificationLang: NotificationLang;
    ignoredCVEs: string[];        // CVE IDs ignorés globalement (pas de notif, masqués dans l'UI)
}

interface Vulnerability {
    VulnerabilityID: string;
    PkgName: string;
    InstalledVersion: string;
    FixedVersion?: string;
    Severity: Severity;
    Title?: string;
    Description?: string;
    PrimaryURL?: string;
}

interface TrivyResult {
    Target: string;
    Type: string;
    Vulnerabilities?: Vulnerability[];
}

interface ScanResult {
    image: string;
    imageId?: string;
    stack: string;
    results: TrivyResult[];
    counts: Record<Severity, number>;
    maxSeverity: Severity;
    error?: string;
}

interface ScanSummary {
    image: string;
    manual?: boolean;
    imageId?: string;
    stack: string;
    maxSeverity: Severity;
    counts: Record<Severity, number>;
    error?: string;
}

interface ScanDetailEntry {
    image: string;
    imageId?: string;
    stack: string;
    vulns: Array<{
        id: string;
        pkg: string;
        installed: string;
        fixed: string;
        severity: Severity;
        url: string;
        title: string;
    }>;
    error?: string;
}

interface ScanStatus {
    running: boolean;
    lastScanAt: string | null;
    scannedCount: number;
    lastResults: ScanSummary[];
    lastFullResults: ScanDetailEntry[];
}

export class TrivyScanner {
    private static instance: TrivyScanner;
    private cronJob: ReturnType<typeof scheduleInTimezone> | null = null;
    private baseUrl: string = "";

    private scanStatus: ScanStatus = {
        running: false,
        lastScanAt: null,
        scannedCount: 0,
        lastResults: [],
        lastFullResults: [],
    };

    setBaseUrl(url: string): void {
        this.baseUrl = url;
    }

    getStatus(): ScanStatus {
        return { ...this.scanStatus,
            running: this.scanStatus.running || comparisonRunning() };
    }

    settings: ScannerSettings = {
        enabled: false,
        intervalHours: 24,
        discordWebhooks: [],
        appriseUrls: [],
        minSeverityAlert: "HIGH",
        ignoreUnfixed: false,
        scanTimeoutMinutes: 10,
        notificationLang: "fr",
        ignoredCVEs: [],
    };

    static getInstance(): TrivyScanner {
        if (!TrivyScanner.instance) {
            TrivyScanner.instance = new TrivyScanner();
        }
        return TrivyScanner.instance;
    }

    async loadSettings(): Promise<void> {
        try {
            const fs = await import("fs/promises");
            const raw = await fs.readFile(SETTINGS_PATH, "utf8");
            const data = JSON.parse(raw) as Record<string, unknown>;
            // Migration : ancien champ discordWebhook (string) → discordWebhooks (string[])
            if (typeof data.discordWebhook === "string" && !data.discordWebhooks) {
                data.discordWebhooks = data.discordWebhook ? [ data.discordWebhook ] : [];
                delete data.discordWebhook;
            }
            this.settings = { ...this.settings,
                ...data as Partial<ScannerSettings> };
            this.settings.intervalHours = sanitizeIntervalHours(this.settings.intervalHours);
        } catch { /* config absente ou première utilisation */ }
        await this.loadStatus();
    }

    private async loadStatus(): Promise<void> {
        try {
            const fs = await import("fs/promises");
            const raw = await fs.readFile(STATUS_PATH, "utf8");
            const data = JSON.parse(raw) as Partial<ScanStatus>;
            this.scanStatus = {
                running: false, // jamais "en cours" au démarrage
                lastScanAt: data.lastScanAt ?? null,
                scannedCount: data.scannedCount ?? 0,
                lastResults: data.lastResults ?? [],
                lastFullResults: data.lastFullResults ?? [],
            };
        } catch { /* pas encore de fichier de statut */ }
    }

    private async saveStatus(): Promise<void> {
        try {
            const fs = await import("fs/promises");
            await fs.mkdir(DATA_DIR, { recursive: true });
            await fs.writeFile(STATUS_PATH, JSON.stringify(this.scanStatus, null, 2));
        } catch { /* silencieux */ }
    }

    async saveSettings(partial: Partial<ScannerSettings>): Promise<void> {
        this.settings = { ...this.settings,
            ...partial };
        this.settings.intervalHours = sanitizeIntervalHours(this.settings.intervalHours);
        const fs = await import("fs/promises");
        await fs.mkdir(DATA_DIR, { recursive: true });
        await fs.writeFile(SETTINGS_PATH, JSON.stringify(this.settings, null, 2));
        this.restart();
    }

    getSettings(): ScannerSettings {
        return { ...this.settings };
    }

    async startIfEnabled(): Promise<void> {
        await this.loadSettings();
        if (this.settings.enabled) {
            this.start();
        }
    }

    start(): void {
        this.stop();
        const intervalHours = sanitizeIntervalHours(this.settings.intervalHours);
        this.settings.intervalHours = intervalHours;
        // Long intervals use elapsed time, not day-of-month cron steps (which reset each month).
        const cronExpr = intervalHours > 24 ? "* * * * *" : `0 */${intervalHours} * * *`;
        log.info("trivy", `Starting — scan every ${intervalHours}h`);
        this.cronJob = scheduleInTimezone(cronExpr, () => {
            const lastScanAt = Date.parse(this.scanStatus.lastScanAt ?? "");
            if (intervalHours > 24 && Number.isFinite(lastScanAt) && Date.now() - lastScanAt < intervalHours * 3_600_000) {
                return;
            }
            // lastScanAt is persisted after manual and automatic scans. Without a previous
            // scan, the first tick is due; runScan also prevents overlapping scans.
            return this.runScan();
        });
    }

    stop(): void {
        if (this.cronJob) {
            this.cronJob.stop();
            this.cronJob = null;
            console.log("[TrivyScanner] Stopped");
        }
    }

    restart(): void {
        if (this.settings.enabled) {
            this.start();
        } else {
            this.stop();
        }
    }

    /** Lance un scan manuel immédiat */
    async runScan(targetImage?: string, targetStack?: string, imageId?: string): Promise<ScanResult[]> {
        if (this.getStatus().running) {
            return [];
        }
        console.log("[TrivyScanner] Starting security scan...");
        this.scanStatus.running = true;
        const scanResults: ScanResult[] = [];
        let manual: boolean | undefined = false;

        try {
            let images: Array<{ image: string;
                stack: string;
                scanTarget?: string }>;

            const previous = this.scanStatus.lastResults;
            manual = !!targetImage && manualTrivyTarget(previous, undefined, targetImage, targetStack, imageId);
            const running = manual === true ? undefined : await this.getAllRunningImages();
            if (targetImage && targetStack && running) {
                manual ??= manualTrivyTarget(previous, running, targetImage, targetStack, imageId);
            }
            if (targetImage && targetStack && !manual) {
                images = runningTrivyTargets(running ?? [], targetImage, targetStack, imageId);
            } else if (targetImage) {
                images = [{ image: targetImage,
                    scanTarget: imageId || targetImage,
                    stack: "manuel" }];
            } else {
                images = running ?? [];
            }

            let next = 0;
            while (next < images.length) {
                await temporaryTool([ "--entrypoint", "sh", TRIVY, "-c", "sleep 86400" ], async tool => {
                    await docker([ "start", tool ]);
                    while (next < images.length) {
                        const { image, stack, scanTarget } = images[next++];
                        const result = await this.scanImage(tool, image, stack, scanTarget);
                        scanResults.push(result);
                        // A timed-out docker exec may still be reading its input.
                        // Remove the helper before copying another archive.
                        if (result.error) {
                            break;
                        }
                    }
                });
            }
            await this.sendDiscordNotifications(scanResults).catch(() => console.warn("[TrivyScanner] Notification failed"));
        } catch {
            console.error("[TrivyScanner] Scan failed");
            scanResults.push({ image: targetImage ?? "Trivy",
                stack: manual ? "manuel" : targetStack ?? "-",
                imageId,
                results: [],
                counts: { UNKNOWN: 0,
                    LOW: 0,
                    MEDIUM: 0,
                    HIGH: 0,
                    CRITICAL: 0 },
                maxSeverity: "UNKNOWN",
                error: "Trivy unavailable" });
        }

        const minLevel = SEVERITY_LEVELS[this.settings.minSeverityAlert];

        // Mise à jour du statut
        this.scanStatus = {
            running: false,
            lastScanAt: new Date().toISOString(),
            scannedCount: scanResults.length,
            lastResults: scanResults.map(r => ({
                image: r.image,
                manual,
                imageId: r.imageId,
                stack: r.stack,
                maxSeverity: r.maxSeverity,
                counts: r.counts,
                error: r.error,
            })),
            lastFullResults: scanResults.map(r => ({
                image: r.image,
                imageId: r.imageId,
                stack: r.stack,
                error: r.error,
                vulns: r.results
                    .flatMap(t => t.Vulnerabilities || [])
                    .filter(v => SEVERITY_LEVELS[v.Severity] >= minLevel)
                    .sort((a, b) => SEVERITY_LEVELS[b.Severity] - SEVERITY_LEVELS[a.Severity])
                    .filter((v, i, arr) => arr.findIndex(x => x.VulnerabilityID === v.VulnerabilityID) === i)
                    .map(v => ({
                        id: v.VulnerabilityID,
                        pkg: v.PkgName,
                        installed: v.InstalledVersion,
                        fixed: v.FixedVersion ?? "",
                        severity: v.Severity,
                        url: v.PrimaryURL ?? `https://nvd.nist.gov/vuln/detail/${v.VulnerabilityID}`,
                        title: v.Title ?? "",
                    })),
            })),
        };

        await this.saveStatus();
        return scanResults;
    }

    private async scanImage(tool: string, image: string, stack: string, scanTarget = image): Promise<ScanResult> {
        const result: ScanResult = {
            image,
            imageId: DIGEST.test(scanTarget) ? scanTarget : undefined,
            stack,
            results: [],
            counts: { UNKNOWN: 0,
                LOW: 0,
                MEDIUM: 0,
                HIGH: 0,
                CRITICAL: 0 },
            maxSeverity: "UNKNOWN",
        };

        try {
            if (!/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]*$/.test(scanTarget)) {
                throw new Error("Invalid image");
            }
            const info = JSON.parse(await docker([ "image", "inspect", "--format", "{{json .}}", scanTarget ]));
            result.imageId = info.Id;
            const stdout = await withArchive(info.Id, info.Size, async file => {
                await docker([ "cp", file, tool + ":/tmp/image.tar" ], 600_000);
                return docker([ "exec", tool, "trivy", "image", "--scanners", "vuln", "--format", "json", "--quiet",
                    "--disable-telemetry", ...(this.settings.ignoreUnfixed ? [ "--ignore-unfixed" ] : []), "--input", "/tmp/image.tar" ],
                sanitizeTimeoutMinutes(this.settings.scanTimeoutMinutes) * 60_000);
            });
            if (!stdout.trim()) {
                throw new Error("Empty vulnerability report");
            }

            const parsed = JSON.parse(stdout);
            result.results = parsed.Results || [];

            // Compte les vulnérabilités par sévérité
            for (const r of result.results) {
                for (const vuln of r.Vulnerabilities || []) {
                    const sev = (vuln.Severity as Severity) || "UNKNOWN";
                    result.counts[sev] = (result.counts[sev] || 0) + 1;

                    if (SEVERITY_LEVELS[sev] > SEVERITY_LEVELS[result.maxSeverity]) {
                        result.maxSeverity = sev;
                    }
                }
            }
        } catch {
            result.error = "Trivy scan incomplete";
            console.error("[TrivyScanner] Scan incomplete");
        }

        return result;
    }

    private async getAllRunningImages() {
        // Scan the container's actual ID even when a local tag has moved since launch.
        return (await runningImages()).filter(c => !c.image.includes("dockge-enhanced")).map(c => ({
            image: c.image,
            stack: c.stack,
            scanTarget: c.id,
        }));
    }

    /** Charge l'AppriseNotifier : serverUrl partagé (watcher-settings) + URLs propres à Trivy */
    private async loadAppriseNotifier(): Promise<AppriseNotifier | null> {
        try {
            const fsp = await import("fs/promises");
            const raw = await fsp.readFile(WATCHER_SETTINGS_PATH, "utf8");
            const data = JSON.parse(raw) as Record<string, unknown>;
            const serverUrl = typeof data.appriseServerUrl === "string" ? data.appriseServerUrl : "";
            if (!serverUrl) {
                return null;
            }
            // URLs spécifiques à Trivy (pas les URLs globales images)
            const urls = this.settings.appriseUrls.filter(Boolean);
            const notifier = new AppriseNotifier(serverUrl, urls);
            return notifier.isConfigured ? notifier : null;
        } catch {
            return null;
        }
    }

    async sendSecurityEvent(kind: string, detail: string) {
        const lang = this.settings.notificationLang;
        const title = kind === "falco" ? "Dockge / Falco" : "Dockge / " + (kind === "review"
            ? notificationText(lang, "Image à vérifier", "Review image", "Revisar imagen", "需要检查镜像")
            : notificationText(lang, "Analyse incomplète", "Incomplete scan", "Análisis incompleto", "扫描未完成"));
        const apprise = await this.loadAppriseNotifier();
        const body = detail.replace(/[^a-zA-Z0-9_./: ()-]/g, "_").slice(0, 512);
        await Promise.all([
            new DiscordNotifier(this.settings.discordWebhooks).sendEmbed({ title,
                description: body,
                color: 0xf59e0b }),
            apprise?.send({ title,
                body,
                type: "warning" }),
        ]);
    }

    private async sendDiscordNotifications(scanResults: ScanResult[]): Promise<void> {
        const appriseNotifier = await this.loadAppriseNotifier();
        if (this.settings.discordWebhooks.length === 0 && !appriseNotifier) {
            return;
        }

        const minLevel = SEVERITY_LEVELS[this.settings.minSeverityAlert];

        // Filtre les résultats qui dépassent le seuil d'alerte
        const alertResults = scanResults.filter(
            r => SEVERITY_LEVELS[r.maxSeverity] >= minLevel
        );

        if (alertResults.length === 0) {
            console.log("[TrivyScanner] No vulnerabilities above threshold, notification skipped.");
            return;
        }

        const discordNotifier = this.settings.discordWebhooks.length > 0
            ? new DiscordNotifier(this.settings.discordWebhooks)
            : null;

        // Envoie une notification par image (pour ne pas dépasser les limites Discord)
        for (const result of alertResults) {
            await this.sendImageAlert(discordNotifier, appriseNotifier, result);
            // Petite pause pour éviter le rate-limiting Discord
            await new Promise(res => setTimeout(res, 500));
        }

        // Message récapitulatif global
        await this.sendSummary(discordNotifier, appriseNotifier, scanResults);
    }

    private async sendImageAlert(discord: DiscordNotifier | null, apprise: AppriseNotifier | null, result: ScanResult): Promise<void> {
        const lang = await getNotificationLang();
        const locale = getNotificationLocale(lang);
        const t = (fr: string, en: string, es: string, zhCN: string) => notificationText(lang, fr, en, es, zhCN);
        const hostname: string = await Settings.get("primaryHostname") || "";
        const hostnamePrefix = hostname ? `[${hostname}] ` : "";
        const footerHost = hostname ? ` · ${hostname}` : "";

        const fields = [];
        const minLevel = SEVERITY_LEVELS[this.settings.minSeverityAlert];
        const ignoredSet = new Set(this.settings.ignoredCVEs ?? []);

        // Recompute counts excluding ignored CVEs
        const filteredCounts: Record<Severity, number> = { UNKNOWN: 0,
            LOW: 0,
            MEDIUM: 0,
            HIGH: 0,
            CRITICAL: 0 };
        for (const scanTarget of result.results) {
            for (const v of scanTarget.Vulnerabilities ?? []) {
                if (!ignoredSet.has(v.VulnerabilityID) && SEVERITY_LEVELS[v.Severity] >= minLevel) {
                    filteredCounts[v.Severity] = (filteredCounts[v.Severity] || 0) + 1;
                }
            }
        }

        const countLines = (Object.entries(filteredCounts) as [Severity, number][])
            .filter(([ sev, count ]) => count > 0 && SEVERITY_LEVELS[sev as Severity] >= minLevel)
            .map(([ sev, count ]) => `${SEVERITY_EMOJI[sev as Severity]} ${sev}: **${count}**`)
            .join("\n");

        if (countLines) {
            fields.push({ name: t("Résumé", "Summary", "Resumen", "摘要"),
                value: countLines,
                inline: true });
        }

        const allVulns: Vulnerability[] = result.results.flatMap(r => r.Vulnerabilities || []);
        const topVulns = allVulns
            .filter(v => SEVERITY_LEVELS[v.Severity] >= SEVERITY_LEVELS[this.settings.minSeverityAlert])
            .filter(v => !ignoredSet.has(v.VulnerabilityID))
            .sort((a, b) => SEVERITY_LEVELS[b.Severity] - SEVERITY_LEVELS[a.Severity])
            .filter((v, i, arr) => arr.findIndex(x => x.VulnerabilityID === v.VulnerabilityID) === i)
            .slice(0, 5);

        if (topVulns.length > 0) {
            const vulnLines = topVulns.map(v => {
                const fix = v.FixedVersion
                    ? `→ ${t("correctif", "fix", "corrección", "修复")}: ${v.FixedVersion}`
                    : t("→ pas de fix", "→ no fix", "→ sin corrección", "→ 暂无修复");
                const url = v.PrimaryURL ?? `https://nvd.nist.gov/vuln/detail/${v.VulnerabilityID}`;
                return `${SEVERITY_EMOJI[v.Severity]} [${v.VulnerabilityID}](${url}) **${v.PkgName}** ${v.InstalledVersion} ${fix}`;
            }).join("\n");
            fields.push({ name: t("Top vulnérabilités", "Top vulnerabilities", "Principales vulnerabilidades", "主要漏洞"),
                value: vulnLines,
                inline: false });
        }

        const uiUrl = this.baseUrl || null;
        const title = `${hostnamePrefix}${SEVERITY_EMOJI[result.maxSeverity]} ${t("Alerte sécurité", "Security alert", "Alerta de seguridad", "安全警报")} — ${result.image}`;
        const description =
            `${t("Stack", "Stack", "Stack", "堆栈")} : **${result.stack}**\n${t("Sévérité max", "Max severity", "Severidad máxima", "最高严重级别")} : **${result.maxSeverity}**` +
            (uiUrl ? `\n\n[${t("Ouvrir Dockge", "Open Dockge", "Abrir Dockge", "打开 Dockge")}](${uiUrl})` : "");

        if (discord) {
            await discord.sendEmbed({
                title,
                color: SEVERITY_COLORS[result.maxSeverity],
                url: uiUrl ?? undefined,
                description,
                fields,
                footer: `Dockge Enhanced — Trivy Scanner${footerHost} • ${new Date().toLocaleString(locale)}`,
            });
        }

        if (apprise) {
            const vulnBody = fields.map(f => `**${f.name}**\n${f.value}`).join("\n\n");
            await apprise.send({
                title,
                body: `${description}\n\n${vulnBody}`.trim(),
                type: result.maxSeverity === "CRITICAL" ? "failure" : "warning",
            });
        }
    }

    private async sendSummary(discord: DiscordNotifier | null, apprise: AppriseNotifier | null, results: ScanResult[]): Promise<void> {
        const lang = await getNotificationLang();
        const locale = getNotificationLocale(lang);
        const t = (fr: string, en: string, es: string, zhCN: string) => notificationText(lang, fr, en, es, zhCN);
        const hostname: string = await Settings.get("primaryHostname") || "";
        const hostnamePrefix = hostname ? `[${hostname}] ` : "";
        const footerHost = hostname ? ` · ${hostname}` : "";

        const minLevel = SEVERITY_LEVELS[this.settings.minSeverityAlert];
        const ignoredSet = new Set(this.settings.ignoredCVEs ?? []);

        const totalCounts: Record<Severity, number> = {
            UNKNOWN: 0,
            LOW: 0,
            MEDIUM: 0,
            HIGH: 0,
            CRITICAL: 0
        };

        // Recompute counts excluding ignored CVEs
        for (const r of results) {
            for (const scanTarget of r.results) {
                for (const v of scanTarget.Vulnerabilities ?? []) {
                    if (!ignoredSet.has(v.VulnerabilityID) && SEVERITY_LEVELS[v.Severity] >= minLevel) {
                        totalCounts[v.Severity] = (totalCounts[v.Severity] || 0) + 1;
                    }
                }
            }
        }

        const summaryLines = (Object.entries(totalCounts) as [Severity, number][])
            .filter(([ , count ]) => count > 0)
            .map(([ sev, count ]) => `${SEVERITY_EMOJI[sev as Severity]} ${sev}: **${count}**`)
            .join(" | ");

        const hasCritical = totalCounts.CRITICAL > 0 || totalCounts.HIGH > 0;
        const uiUrl = this.baseUrl || null;
        const imageLines = results.map(r => {
            const header = `${SEVERITY_EMOJI[r.maxSeverity]} \`${r.image}\` (${r.stack})`;
            if (r.error) {
                return `${header}\n  ${t("⚠️ Erreur de scan", "⚠️ Scan error", "⚠️ Error de análisis", "⚠️ 扫描错误")}`;
            }

            const topVulns = r.results
                .flatMap(res => res.Vulnerabilities || [])
                .filter(v => SEVERITY_LEVELS[v.Severity] >= minLevel)
                .filter(v => !ignoredSet.has(v.VulnerabilityID))
                .sort((a, b) => SEVERITY_LEVELS[b.Severity] - SEVERITY_LEVELS[a.Severity])
                .slice(0, 2);

            if (topVulns.length === 0) {
                return header;
            }

            const vulnLine = topVulns
                .map(v => `${SEVERITY_EMOJI[v.Severity]} \`${v.VulnerabilityID}\` ${v.PkgName}`)
                .join("  |  ");
            return `${header}\n  ${vulnLine}`;
        });

        // Discord field value limit = 1024 chars — truncate gracefully
        let imagesValue = "";
        let truncatedCount = 0;
        for (const line of imageLines) {
            const addition = (imagesValue ? "\n" : "") + line;
            if (imagesValue.length + addition.length > 980) {
                truncatedCount = imageLines.length - imageLines.indexOf(line);
                break;
            }
            imagesValue += addition;
        }
        if (truncatedCount > 0) {
            imagesValue += `\n_+${truncatedCount} ${t("autre(s) image(s)", "more image(s)", "imagen(es) más", "个其他镜像")}_`;
        }

        const title = hasCritical
            ? `${hostnamePrefix}🚨 ${t("Rapport de sécurité — Vulnérabilités détectées", "Security report — Vulnerabilities detected", "Informe de seguridad — Vulnerabilidades detectadas", "安全报告 — 检测到漏洞")}`
            : `${hostnamePrefix}✅ ${t(
                `Rapport de sécurité — ${results.length} image(s) scannée(s)`,
                `Security report — ${results.length} image(s) scanned`,
                `Informe de seguridad — ${results.length} imagen(es) analizada(s)`,
                `安全报告 — 已扫描 ${results.length} 个镜像`,
            )}`;
        const description =
            (summaryLines || t("Aucune vulnérabilité significative détectée.", "No significant vulnerabilities detected.", "No se detectaron vulnerabilidades significativas.", "未检测到重大漏洞。")) +
            (uiUrl ? `\n\n[${t("Ouvrir Dockge", "Open Dockge", "Abrir Dockge", "打开 Dockge")}](${uiUrl})` : "");

        if (discord) {
            await discord.sendEmbed({
                title,
                color: hasCritical ? 0xef4444 : 0x22c55e,
                url: uiUrl ?? undefined,
                description,
                fields: [
                    {
                        name: t("Images scannées", "Scanned images", "Imágenes analizadas", "已扫描镜像"),
                        value: imagesValue,
                        inline: false,
                    }
                ],
                footer: `Dockge Enhanced — Trivy Scanner${footerHost} • ${new Date().toLocaleString(locale)}`,
            });
        }

        if (apprise) {
            await apprise.send({
                title,
                body: `${description}\n\n**${t("Images scannées", "Scanned images", "Imágenes analizadas", "已扫描镜像")}**\n${imagesValue}`.trim(),
                type: hasCritical ? "failure" : "success",
            });
        }
    }

    /** Ajoute un CVE ID à la liste d'ignorés globaux (notifications + affichage frontend). */
    async ignoreCVE(cveId: string): Promise<void> {
        const list = this.settings.ignoredCVEs ?? [];
        if (!list.includes(cveId)) {
            this.settings.ignoredCVEs = [ ...list, cveId ];
            const fs = await import("fs/promises");
            await fs.mkdir(DATA_DIR, { recursive: true });
            await fs.writeFile(SETTINGS_PATH, JSON.stringify(this.settings, null, 2));
        }
    }

    /** Retire un CVE ID de la liste d'ignorés. */
    async clearIgnoredCVE(cveId: string): Promise<void> {
        this.settings.ignoredCVEs = (this.settings.ignoredCVEs ?? []).filter(id => id !== cveId);
        const fs = await import("fs/promises");
        await fs.mkdir(DATA_DIR, { recursive: true });
        await fs.writeFile(SETTINGS_PATH, JSON.stringify(this.settings, null, 2));
    }
}
