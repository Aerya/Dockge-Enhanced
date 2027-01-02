import { createPortabaseRouter } from "../integrations/portabase-router";
import { createZerobyteHookRouter } from "../integrations/zerobyte-workflows";
import { createZerobyteRouter } from "../integrations/zerobyte-router";
/**
 * WatcherRouter — API REST pour la config et le status en temps réel.
 * Merged: image watcher + trivy scanner + backup manager routes.
 * Adapted to Dockge Router pattern.
 *
 * Toutes les routes sont protégées par JWT via requireAuth().
 */

import { DockgeServer } from "../dockge-server";
import { basename as pathBasename } from "path";
import { Router } from "../router";
import express, { Express, Router as ExpressRouter, Request, Response, NextFunction } from "express";
import { ImageWatcher, imageStatusStore, rollbackStore, updateHistoryStore, RegistryCredential, WatcherSettings, previewObservedImageVersions } from "../watchers/image-watcher";
import { SelfUpdateChecker } from "../watchers/self-update-checker";
import { TrivyScanner } from "../watchers/trivy-scanner";
import { startImageComparison, getComparisonJob } from "../watchers/trivy-comparison-runner";
import { BackupAlreadyRunningError, BackupManager } from "../watchers/backup-manager";
import { KulaManager } from "../watchers/kula-manager";
import { DozzleManager } from "../watchers/dozzle-manager";
import { PowerWatchManager } from "../watchers/powerwatch-manager";
import { DiscordNotifier } from "../notification/discord";
import { AppriseNotifier } from "../notification/apprise";
import { AuditLogger, setAuditUser } from "../audit-log";
import { normalizeRegistryHost } from "../registry-auth";
import { resolveScheduledTime } from "../../common/image-update-time";
import { StackScheduler } from "../watchers/stack-scheduler";
import { security, listImages } from "../security/manager";
import { falco } from "../security/falco";
import { requireLocalRuntime } from "../hub-mode";
import { getAuthMode, requireHttpAuth } from "../auth";
import { normalizeUpdatePause } from "../watchers/update-policy";
import { SelfUpdateManager } from "../self-update/manager";
import { getAutomaticImageUpdateWindow } from "../self-update/settings";
import { RemoteAnnouncementManager } from "../remote-announcements";
import { getRegistryDnsSettings, saveRegistryDnsSettings, testRegistryDns } from "../registry-dns-fallback";

async function auditWatcherAction(
    req: Request,
    action: string,
    targetType: string,
    target: string | null,
    status: "success" | "failure" = "success",
    message?: string | null,
    metadata?: unknown
) {
    await AuditLogger.getInstance().logFromRequest(req, {
        action,
        category: "watcher",
        targetType,
        target,
        status,
        message,
        metadata,
    });
}

export class WatcherRouter extends Router {
    create(app: Express, server: DockgeServer): ExpressRouter {
        const router = express.Router();

        // JSON body parser for this router
        router.use(express.json());

        // Narrow pre/post hook endpoints authenticate with per-workflow secrets.
        router.use(createZerobyteHookRouter(server));

        // Middleware auth sur toutes les routes de ce router
        router.use((req: Request, res: Response, next: NextFunction) => {
            requireHttpAuth(req, res, next, server.jwtSecret, (identity) => {
                setAuditUser(req, { username: identity.username });
            }).catch(next);
        });

        // Optional integration, protected by the same HTTP authentication middleware.
        router.use("/zerobyte", createZerobyteRouter(server));
        router.use("/portabase", createPortabaseRouter(server));

        router.get("/security", async (_req, res) => {
            try {
                requireLocalRuntime();
                const data = security.status();
                res.json({ ok: true,
                    data: { ...data,
                        falco: falco.status(),
                        authenticated: await getAuthMode() !== "disabled" } });
            } catch {
                res.status(503).json({ ok: false });
            }
        });
        router.get("/security/images", async (_req, res) => {
            try {
                requireLocalRuntime();
                res.json({ ok: true,
                    data: await listImages() });
            } catch {
                res.status(503).json({ ok: false });
            }
        });
        router.post("/security/:action", async (req, res) => {
            const action = req.params.action;
            if (!req.is("application/json") || req.body?.confirmed !== true ||
                ![ "scan", "settings", "trust", "except", "reset", "falco", "probe" ].includes(action)) {
                res.status(400).json({ ok: false });
                return;
            }
            try {
                requireLocalRuntime();
                const { key, rule, enabled, policy } = req.body;
                if (action === "scan") {
                    if (key !== undefined && (typeof key !== "string" || !key)) {
                        throw new Error("Invalid target");
                    }
                    await security.run(key);
                } else if (action === "settings") {
                    security.configure(policy);
                } else if (action === "probe") {
                    if (await getAuthMode() === "disabled") {
                        throw new Error("Authentication required");
                    }
                    await falco.probe();
                } else if (action === "falco") {
                    if (typeof enabled !== "boolean" || enabled && await getAuthMode() === "disabled") {
                        throw new Error("Authentication required");
                    }
                    await falco.toggle(enabled);
                } else if (action === "trust" || action === "except" || action === "reset") {
                    if (typeof key !== "string") {
                        throw new Error("Invalid key");
                    }
                    security.decide(action, key, rule);
                }
                await auditWatcherAction(req, "security." + action, "security", typeof key === "string" ? key : null, "success", null,
                    action === "falco" ? { enabled } : action === "settings" ? security.status().policy : undefined);
                res.json({ ok: true });
            } catch {
                await auditWatcherAction(req, "security." + action, "security", null, "failure").catch(() => undefined);
                res.status(409).json({ ok: false });
            }
        });

        // Isolated registry DNS fallback. Authenticated like all watcher routes.

        router.get("/registry-dns/settings", async (_req: Request, res: Response) => {
            try {
                res.json({ ok: true,
                    data: await getRegistryDnsSettings() });
            } catch (error) {
                res.status(500).json({ ok: false,
                    message: String(error) });
            }
        });
        router.post("/registry-dns/settings", async (req: Request, res: Response) => {
            try {
                const data = await saveRegistryDnsSettings(req.body);
                await auditWatcherAction(req, "registry-dns.settings", "dns", null);
                res.json({ ok: true,
                    data });
            } catch (error) {
                res.status(400).json({ ok: false,
                    message: String(error) });
            }
        });
        router.post("/registry-dns/test", async (req: Request, res: Response) => {
            try {
                res.json({ ok: true,
                    data: await testRegistryDns(String(req.body?.hostname ?? "ghcr.io")) });
            } catch (error) {
                res.status(400).json({ ok: false,
                    message: String(error) });
            }
        });

        // ════════════════════════════════════════════════════════════════
        // IMAGE WATCHER — Settings
        // ════════════════════════════════════════════════════════════════

        router.get("/image/settings", (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: ImageWatcher.getInstance().getSettingsSafe() });
        });

        router.post("/image/settings", async (req: Request, res: Response) => {
            try {
                await ImageWatcher.getInstance().saveSettings(req.body);
                res.json({ ok: true });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        // ════════════════════════════════════════════════════════════════
        // IMAGE WATCHER — Status (polling frontend)
        // ════════════════════════════════════════════════════════════════

        router.get("/image/status", (_req: Request, res: Response) => {
            const entries = [ ...imageStatusStore.values() ];
            res.json({ ok: true,
                data: entries });
        });

        // Admin-only middleware above; only images already observed on this instance.
        router.post("/image/version-preview", async (req: Request, res: Response) => {
            try {
                const data = await previewObservedImageVersions(req.body?.stack, req.body?.image);
                res.json({ ok: true,
                    data });
            } catch {
                // Registry errors may contain credentials or headers; never reflect them.
                res.status(502).json({ ok: false });
            }
        });

        router.post("/image/cve-comparison", (req: Request, res: Response) => {
            try {
                if (req.body?.confirmed !== true || TrivyScanner.getInstance().getStatus().running) {
                    throw new Error("Comparison unavailable");
                }
                res.json({ ok: true,
                    data: startImageComparison(req.body?.stack, req.body?.image) });
            } catch {
                res.status(409).json({ ok: false });
            }
        });
        router.get("/image/cve-comparison/:id", (req: Request, res: Response) => {
            const data = getComparisonJob(req.params.id);
            res.status(data ? 200 : 404).json({ ok: Boolean(data),
                data });
        });

        router.get("/image/update-all", (_req: Request, res: Response) => {
            res.json({
                ok: true,
                data: ImageWatcher.getInstance().getManualUpdateBatch(),
            });
        });

        router.post("/image/update-all", async (req: Request, res: Response) => {
            try {
                const selfState = SelfUpdateManager.getInstance().getOperation().state;
                if ([ "backing-up", "verifying-backup", "updating", "waiting-health", "rolling-back" ].includes(selfState)) {
                    return res.status(409).json({
                        ok: false,
                        message: "Dockge-Enhanced self-update is already running",
                    });
                }
                const batch = ImageWatcher.getInstance().startManualUpdateBatch();
                await auditWatcherAction(req, "image.manual_update_all", "image", null, "success", null, { total: batch.total });
                return res.status(202).json({
                    ok: true,
                    data: batch,
                });
            } catch (error) {
                return res.status(409).json({
                    ok: false,
                    message: String(error),
                });
            }
        });

        // ════════════════════════════════════════════════════════════════
        // IMAGE WATCHER — Rollback
        // ════════════════════════════════════════════════════════════════

        router.get("/image/rollback", (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: [ ...rollbackStore.values() ].filter(entry => !entry.workflowRecovery) });
        });

        router.post("/image/rollback", async (req: Request, res: Response) => {
            const { key } = req.body as { key: string };
            if (!key) {
                return res.status(400).json({ ok: false,
                    message: "key requis" });
            }
            try {
                await ImageWatcher.getInstance().performRollback(key);
                await auditWatcherAction(req, "image.rollback", "image", key);
                res.json({ ok: true });
            } catch (e) {
                await auditWatcherAction(req, "image.rollback", "image", key, "failure", String(e));
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.delete("/image/rollback/:key", async (req: Request, res: Response) => {
            const key = decodeURIComponent(req.params.key);
            try {
                await ImageWatcher.getInstance().deleteRollbackEntry(key);
                await auditWatcherAction(req, "image.rollback.dismiss", "image", key);
                res.json({ ok: true });
            } catch (e) {
                await auditWatcherAction(req, "image.rollback.dismiss", "image", key, "failure", String(e));
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.get("/image/update-history", (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: updateHistoryStore });
        });

        router.delete("/image/update-history", async (req: Request, res: Response) => {
            await ImageWatcher.getInstance().clearUpdateHistory();
            await auditWatcherAction(req, "image.update_history.clear", "image", "update-history");
            res.json({ ok: true });
        });

        // ════════════════════════════════════════════════════════════════
        // IMAGE WATCHER — Check manuel immédiat
        // ════════════════════════════════════════════════════════════════

        router.post("/image/run", (req: Request, res: Response) => {
            ImageWatcher.getInstance().runCheck().catch(console.error);
            auditWatcherAction(req, "image.check.run", "image", "all").catch(() => {});
            res.json({ ok: true,
                message: "Vérification lancée" });
        });

        // ════════════════════════════════════════════════════════════════
        // IMAGE WATCHER — Toggle auto-update par image
        // ════════════════════════════════════════════════════════════════

        router.get("/image/auto-update", (_req: Request, res: Response) => {
            res.json({
                ok: true,
                data: {
                    ...ImageWatcher.getInstance().getAutoUpdateState(),
                    globalMaintenanceWindow: getAutomaticImageUpdateWindow(SelfUpdateManager.getInstance().getSettings()),
                },
            });
        });

        router.post("/image/auto-update", async (req: Request, res: Response) => {
            const { key, mode, time, pause } = req.body as { key: string;
                mode: "inherit" | "off" | "immediate" | "scheduled" | "ignored";
                time?: string;
                pause?: unknown };
            if (!key) {
                return res.status(400).json({ ok: false,
                    message: "key requis (format: stack::image)" });
            }
            if (![ "inherit", "off", "immediate", "scheduled", "ignored" ].includes(mode)) {
                return res.status(400).json({ ok: false,
                    message: "mode invalide (inherit | off | immediate | scheduled | ignored)" });
            }
            const watcher = ImageWatcher.getInstance();
            let scheduledTime: string | undefined;
            try {
                scheduledTime = mode === "scheduled" ? resolveScheduledTime(time, watcher.settings.defaultScheduledTime) : undefined;
            } catch (error) {
                return res.status(400).json({ ok: false,
                    message: String(error) });
            }
            const autoUpdateConfig = { ...(watcher.settings.autoUpdateConfig ?? {}) };
            let pendingAutoUpdates = [ ...(watcher.settings.pendingAutoUpdates ?? []) ];

            if (mode === "inherit") {
                delete autoUpdateConfig[key];
                pendingAutoUpdates = pendingAutoUpdates.filter(k => k !== key);
                await watcher.saveSettings({ autoUpdateConfig,
                    pendingAutoUpdates });
            } else {
                pendingAutoUpdates = pendingAutoUpdates.filter(k => k !== key);
                const existingPause = autoUpdateConfig[key]?.pause;
                const effectivePause = pause === undefined
                    ? normalizeUpdatePause(existingPause)
                    : normalizeUpdatePause(pause);
                autoUpdateConfig[key] = mode === "scheduled"
                    ? { mode,
                        time: scheduledTime,
                        pause: effectivePause }
                    : { mode,
                        pause: effectivePause };
                // Active automatiquement le watcher si ce n'est pas déjà le cas
                const patch: Partial<WatcherSettings> = { autoUpdateConfig,
                    pendingAutoUpdates };
                if (!watcher.settings.enabled && mode !== "ignored" && mode !== "off") {
                    patch.enabled = true;
                }
                await watcher.saveSettings(patch, mode !== "immediate");
                if (mode === "immediate") {
                    watcher.runImmediateCheck(key).catch(error => console.error("[ImageWatcher] Targeted immediate check failed:", error));
                }
            }
            await auditWatcherAction(req, "image.auto_update.configure", "image", key, "success", null, { mode,
                time: scheduledTime });
            return res.json({
                ok: true,
                data: { immediateCheckStarted: mode === "immediate",
                    time: scheduledTime },
            });
        });

        // One server-side Compose resolution and one settings write for an entire stack.
        router.post("/image/auto-update-bulk/preview", async (req: Request, res: Response) => {
            try {
                res.json({ ok: true,
                    data: await ImageWatcher.getInstance().previewStackBulkAutoUpdate(req.body) });
            } catch (error) {
                res.status(400).json({ ok: false,
                    message: error instanceof Error ? error.message : String(error) });
            }
        });

        router.post("/image/auto-update-bulk/apply", async (req: Request, res: Response) => {
            try {
                const data = await ImageWatcher.getInstance().applyStackBulkAutoUpdate(req.body);
                await auditWatcherAction(req, "image.auto_update.stack_bulk", "stack", data.stack, "success", null, {
                    mode: data.mode,
                    preserveExisting: data.preserveExisting,
                    applied: data.applied,
                    excludedServices: data.excludedServices,
                });
                res.json({ ok: true,
                    data });
            } catch (error) {
                res.status(400).json({ ok: false,
                    message: error instanceof Error ? error.message : String(error) });
            }
        });

        router.post("/image/update-pause", async (req: Request, res: Response) => {
            const watcher = ImageWatcher.getInstance();
            await watcher.saveSettings({ globalUpdatePause: normalizeUpdatePause(req.body) });
            await auditWatcherAction(req, "image.auto_update.pause", "updates", "global");
            return res.json({ ok: true,
                data: watcher.getAutoUpdateState().globalUpdatePause });
        });

        router.post("/image/auto-update-pause", async (req: Request, res: Response) => {
            const { key, pause } = req.body as { key?: string;
                pause?: unknown };
            if (!key) {
                return res.status(400).json({ ok: false,
                    message: "key requis" });
            }
            const watcher = ImageWatcher.getInstance();
            const autoUpdateConfig = { ...(watcher.settings.autoUpdateConfig ?? {}) };
            const entry = autoUpdateConfig[key];
            if (!entry) {
                return res.status(404).json({ ok: false,
                    message: "mise à jour automatique non configurée" });
            }
            autoUpdateConfig[key] = { ...entry,
                pause: normalizeUpdatePause(pause) };
            await watcher.saveSettings({ autoUpdateConfig });
            await auditWatcherAction(req, "image.auto_update.pause", "image", key);
            return res.json({ ok: true,
                data: autoUpdateConfig[key].pause });
        });

        // ════════════════════════════════════════════════════════════════
        // IMAGE WATCHER — Ignorer un digest spécifique ("skip this release")
        // ════════════════════════════════════════════════════════════════

        router.post("/image/ignore-digest", async (req: Request, res: Response) => {
            const { key, digest } = req.body as { key?: string;
                digest?: string };
            if (!key || !digest) {
                return res.status(400).json({ ok: false,
                    message: "key et digest requis" });
            }
            try {
                await ImageWatcher.getInstance().ignoreDigest(key, digest);
                await auditWatcherAction(req, "image.digest.ignore", "image", key, "success", null, { digest });
                return res.json({ ok: true });
            } catch (e) {
                await auditWatcherAction(req, "image.digest.ignore", "image", key, "failure", String(e), { digest });
                return res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.delete("/image/ignore-digest", async (req: Request, res: Response) => {
            const { key } = req.body as { key?: string };
            if (!key) {
                return res.status(400).json({ ok: false,
                    message: "key requis" });
            }
            try {
                await ImageWatcher.getInstance().clearIgnoredDigests(key);
                await auditWatcherAction(req, "image.digest.resume", "image", key);
                return res.json({ ok: true });
            } catch (e) {
                await auditWatcherAction(req, "image.digest.resume", "image", key, "failure", String(e));
                return res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        // ════════════════════════════════════════════════════════════════
        // IMAGE WATCHER — Mise à jour manuelle à la demande ("update now")
        // ════════════════════════════════════════════════════════════════

        router.post("/image/update-now", async (req: Request, res: Response) => {
            const { key } = req.body as { key?: string };
            if (!key) {
                return res.status(400).json({ ok: false,
                    message: "key requis" });
            }
            try {
                const success = await ImageWatcher.getInstance().manualUpdate(key);
                if (success) {
                    await auditWatcherAction(req, "image.manual_update", "image", key);
                    return res.json({ ok: true });
                }
                await auditWatcherAction(req, "image.manual_update", "image", key, "failure", "update failed or already in progress");
                return res.status(409).json({ ok: false,
                    message: "Update failed or is already in progress for this image" });
            } catch (e) {
                await auditWatcherAction(req, "image.manual_update", "image", key, "failure", String(e));
                return res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        // ════════════════════════════════════════════════════════════════
        // CREDENTIALS — Ajout / suppression de credentials registry
        // ════════════════════════════════════════════════════════════════

        router.post("/image/credentials", async (req: Request, res: Response) => {
            const cred: RegistryCredential = req.body;
            if (!cred.registry || !cred.username || !cred.token) {
                return res.status(400).json({ ok: false,
                    message: "registry, username et token requis" });
            }
            cred.registry = normalizeRegistryHost(cred.registry);
            cred.username = cred.username.trim();
            const watcher = ImageWatcher.getInstance();
            const creds = watcher.settings.credentials.filter(c => c.registry !== cred.registry);
            creds.push(cred);
            await watcher.saveSettings({ credentials: creds });
            await auditWatcherAction(req, "image.credentials.add", "registry", cred.registry, "success", null, { username: cred.username });
            return res.json({ ok: true });
        });

        router.delete("/image/credentials/:registry", async (req: Request, res: Response) => {
            const { registry } = req.params;
            const watcher = ImageWatcher.getInstance();
            const creds = watcher.settings.credentials.filter(c => c.registry !== registry);
            await watcher.saveSettings({ credentials: creds });
            await auditWatcherAction(req, "image.credentials.remove", "registry", registry);
            res.json({ ok: true });
        });

        // ════════════════════════════════════════════════════════════════
        // TRIVY SCANNER — Settings
        // ════════════════════════════════════════════════════════════════

        router.get("/trivy/settings", (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: TrivyScanner.getInstance().getSettings() });
        });

        router.post("/trivy/settings", async (req: Request, res: Response) => {
            try {
                await TrivyScanner.getInstance().saveSettings(req.body);
                res.json({ ok: true });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.post("/trivy/run", async (req: Request, res: Response) => {
            const { image, stack, imageId } = req.body ?? {};
            if ((image !== undefined && (typeof image !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]{0,511}$/.test(image))) ||
                (stack !== undefined && (!image || typeof stack !== "string" || !stack || stack.length > 512)) ||
                (imageId !== undefined && (!stack || typeof imageId !== "string" || !/^sha256:[a-f0-9]{64}$/.test(imageId)))) {
                res.status(400).json({ ok: false });
                return;
            }
            TrivyScanner.getInstance().runScan(image, stack, imageId).catch(() => console.warn("[TrivyScanner] Scan failed"));
            auditWatcherAction(req, "trivy.scan.run", "image", image || "all").catch(() => {});
            res.json({ ok: true,
                message: "Scan lancé" });
        });

        router.get("/trivy/status", (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: TrivyScanner.getInstance().getStatus() });
        });

        // ════════════════════════════════════════════════════════════════
        // TRIVY SCANNER — Ignorer un CVE spécifique
        // ════════════════════════════════════════════════════════════════

        router.post("/trivy/ignore-cve", async (req: Request, res: Response) => {
            const { cveId } = req.body as { cveId?: string };
            if (!cveId) {
                return res.status(400).json({ ok: false,
                    message: "cveId requis" });
            }
            try {
                await TrivyScanner.getInstance().ignoreCVE(cveId);
                await auditWatcherAction(req, "trivy.cve.ignore", "cve", cveId);
                return res.json({ ok: true });
            } catch (e) {
                await auditWatcherAction(req, "trivy.cve.ignore", "cve", cveId, "failure", String(e));
                return res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.delete("/trivy/ignore-cve", async (req: Request, res: Response) => {
            const { cveId } = req.body as { cveId?: string };
            if (!cveId) {
                return res.status(400).json({ ok: false,
                    message: "cveId requis" });
            }
            try {
                await TrivyScanner.getInstance().clearIgnoredCVE(cveId);
                await auditWatcherAction(req, "trivy.cve.resume", "cve", cveId);
                return res.json({ ok: true });
            } catch (e) {
                await auditWatcherAction(req, "trivy.cve.resume", "cve", cveId, "failure", String(e));
                return res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        // ════════════════════════════════════════════════════════════════
        // DISCORD — Test webhook
        // ════════════════════════════════════════════════════════════════

        router.post("/discord/test", async (req: Request, res: Response) => {
            const { webhookUrl } = req.body;
            if (!webhookUrl) {
                return res.status(400).json({ ok: false,
                    message: "webhookUrl requis" });
            }
            // Accepte une string ou un tableau (test du premier webhook fourni)
            const url = Array.isArray(webhookUrl) ? webhookUrl[0] : webhookUrl;
            const ok = await new DiscordNotifier(url).testWebhook();
            return res.json({ ok,
                message: ok ? "Webhook fonctionnel !" : "Échec — vérifie l'URL" });
        });

        // ════════════════════════════════════════════════════════════════
        // APPRISE — Test
        // ════════════════════════════════════════════════════════════════

        router.post("/apprise/test", async (req: Request, res: Response) => {
            const { serverUrl, urls } = req.body as { serverUrl?: string;
                urls?: string[] };
            if (!serverUrl) {
                return res.status(400).json({ ok: false,
                    message: "serverUrl requis" });
            }
            const notifier = new AppriseNotifier(serverUrl, Array.isArray(urls) ? urls : []);
            const ok = await notifier.test();
            return res.json({ ok,
                message: ok ? "Apprise fonctionnel !" : "Échec — vérifie l'URL du serveur" });
        });

        // ════════════════════════════════════════════════════════════════
        // BACKUP — Settings
        // ════════════════════════════════════════════════════════════════

        router.get("/backup/settings", async (_req: Request, res: Response) => {
            const manager = BackupManager.getInstance();
            try {
                res.json({ ok: true,
                    data: manager.getSettingsSafe(),
                    repositoryOverlapWarnings: await manager.getRepositoryOverlapWarnings() });
            } catch (e) {
                res.json({ ok: true,
                    data: manager.getSettingsSafe(),
                    repositorySafetyError: String(e) });
            }
        });

        router.post("/backup/settings", async (req: Request, res: Response) => {
            try {
                const repositoryOverlapWarnings = await BackupManager.getInstance().saveSettings(req.body);
                res.json({ ok: true,
                    repositoryOverlapWarnings });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        // ════════════════════════════════════════════════════════════════
        // BACKUP — Actions
        // ════════════════════════════════════════════════════════════════

        router.post("/backup/run", (req: Request, res: Response) => {
            const manager = BackupManager.getInstance();
            if (manager.settings.preventConcurrentBackups && manager.isBackupRunActive()) {
                manager.recordBlockedBackup("manual");
                return res.status(409).json({
                    ok: false,
                    code: "backup_already_running",
                    message: "Un backup Restic est déjà en cours",
                    running: manager.getRunningDests(),
                });
            }
            manager.runBackup({ trigger: "manual" }).catch(e => {
                if (!(e instanceof BackupAlreadyRunningError)) {
                    console.error(e);
                }
            });
            auditWatcherAction(req, "backup.run", "backup", "manual").catch(() => {});
            return res.json({ ok: true,
                message: "Backup lancé en arrière-plan" });
        });

        router.get("/backup/running", (_req: Request, res: Response) => {
            const manager = BackupManager.getInstance();
            res.json({
                ok: true,
                data: manager.getRunningDests(),
                blocked: manager.getLastBlockedBackup(),
            });
        });

        router.get("/backup/repository-status", async (_req: Request, res: Response) => {
            try {
                res.json({ ok: true,
                    data: await BackupManager.getInstance().getRepositoryStatuses() });
            } catch {
                res.status(500).json({ ok: false,
                    message: "État des dépôts indisponible" });
            }
        });

        // Local-only Restic reset. Archive the old repository: never delete it.
        router.post("/backup/repository-reset/preview", async (req: Request, res: Response) => {
            try {
                const label = typeof req.body?.label === "string" ? req.body.label : "";
                const data = await BackupManager.getInstance().previewRepositoryReset(label);
                res.json({ ok: true,
                    data });
            } catch (error: unknown) {
                res.status(400).json({ ok: false,
                    message: error instanceof Error ? error.message : String(error) });
            }
        });

        router.post("/backup/repository-reset/confirm", async (req: Request, res: Response) => {
            try {
                const data = await BackupManager.getInstance().confirmRepositoryReset(req.body);
                await auditWatcherAction(req, "backup.repository.reset", "backup", data.label, "success", null, { archived: true });
                res.json({ ok: true,
                    data });
            } catch (error: unknown) {
                await auditWatcherAction(req, "backup.repository.reset", "backup", null, "failure", "Repository reset rejected or failed");
                res.status(400).json({ ok: false,
                    message: error instanceof Error ? error.message : String(error) });
            }
        });

        // Kept for backward compatibility, but no longer exposed in everyday UI.
        router.post("/backup/init", async (req: Request, res: Response) => {
            try {
                await BackupManager.getInstance().initRepo();
                await auditWatcherAction(req, "backup.init", "backup", "repository");
                res.json({ ok: true,
                    message: "Repo initialisé" });
            } catch (e) {
                await auditWatcherAction(req, "backup.init", "backup", "repository", "failure", String(e));
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        // ════════════════════════════════════════════════════════════════
        // BACKUP — Snapshots & historique
        // ════════════════════════════════════════════════════════════════

        router.post("/backup/retention/cleanup", async (req: Request, res: Response) => {
            try {
                const { hosts, token } = req.body;
                const data = await BackupManager.getInstance().cleanupSnapshots(hosts, token);
                if (token) {
                    auditWatcherAction(req, "backup.cleanup", "backup", String(data.ids.length)).catch(() => {});
                }
                res.json({ ok: true,
                    data });
            } catch {
                res.status(409).json({ ok: false,
                    message: "Restic cleanup unavailable" });
            }
        });

        router.get("/backup/snapshots", async (_req: Request, res: Response) => {
            try {
                const snapshots = await BackupManager.getInstance().listSnapshots();
                res.json({ ok: true,
                    data: snapshots });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e),
                    data: [] });
            }
        });

        router.get("/backup/snapshots/stats", async (_req: Request, res: Response) => {
            try {
                const rawIds = typeof _req.query.ids === "string" ? _req.query.ids : "";
                const ids = rawIds
                    .split(",")
                    .map(id => id.trim())
                    .filter(Boolean)
                    .slice(0, 10);
                const stats = await BackupManager.getInstance().getSnapshotStats(ids);
                res.json({ ok: true,
                    data: stats });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e),
                    data: { snapshots: {} } });
            }
        });

        router.delete("/backup/snapshots/:id", async (req: Request, res: Response) => {
            try {
                await BackupManager.getInstance().deleteSnapshot(req.params.id);
                await auditWatcherAction(req, "backup.snapshot.delete", "snapshot", req.params.id);
                res.json({ ok: true });
            } catch (e) {
                await auditWatcherAction(req, "backup.snapshot.delete", "snapshot", req.params.id, "failure", String(e));
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.get("/backup/snapshots/:id/file-content", async (req: Request, res: Response) => {
            try {
                const filePath = typeof req.query.path === "string" ? req.query.path : "";
                if (!filePath) {
                    res.status(400).json({ ok: false,
                        message: "Paramètre path manquant" });
                    return;
                }
                const name = pathBasename(filePath);
                const isText = name === ".env" || /\.(ya?ml|env|txt|conf|cfg|json|toml|ini)$/.test(name);
                if (!isText) {
                    res.status(400).json({ ok: false,
                        message: "Type de fichier non supporté pour l'aperçu" });
                    return;
                }
                const prevId = typeof req.query.prevId === "string" ? req.query.prevId : undefined;
                const result = await BackupManager.getInstance().getSnapshotFileContent(req.params.id, filePath, prevId);
                res.json({ ok: true,
                    data: result });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.get("/backup/snapshots/:id/files", async (req: Request, res: Response) => {
            try {
                const files = await BackupManager.getInstance().listSnapshotFiles(req.params.id);
                res.json({ ok: true,
                    data: files });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.get("/backup/snapshots/:id/browse", async (req: Request, res: Response) => {
            try {
                const dirPath = typeof req.query.path === "string" ? req.query.path : "";
                if (!dirPath.startsWith("/") || dirPath.includes("..") || dirPath.length > 1000) {
                    res.status(400).json({ ok: false,
                        message: "Chemin invalide" });
                    return;
                }
                const entries = await BackupManager.getInstance().browseSnapshotPath(req.params.id, dirPath);
                res.json({ ok: true,
                    data: entries });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.post("/backup/snapshots/:id/restore", async (req: Request, res: Response) => {
            try {
                const { files } = req.body as { files: string[] };
                if (!Array.isArray(files) || files.length === 0) {
                    res.status(400).json({ ok: false,
                        message: "Aucun fichier sélectionné" });
                    return;
                }
                const result = await BackupManager.getInstance().restoreFiles(req.params.id, files);
                await auditWatcherAction(req, "backup.restore", "snapshot", req.params.id, result.errors.length === 0 ? "success" : "failure", result.errors.join("\n") || null, { filesCount: files.length,
                    files });
                res.json({ ok: result.errors.length === 0,
                    ...result });
            } catch (e) {
                await auditWatcherAction(req, "backup.restore", "snapshot", req.params.id, "failure", String(e));
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.post("/backup/check", async (req: Request, res: Response) => {
            try {
                const destIndex = typeof req.body?.destIndex === "number" ? req.body.destIndex : undefined;
                const results = await BackupManager.getInstance().runCheck(destIndex);
                await auditWatcherAction(req, "backup.check", "backup", destIndex === undefined ? "all" : String(destIndex), "success", null, { destIndex });
                res.json({ ok: true,
                    data: results });
            } catch (e) {
                await auditWatcherAction(req, "backup.check", "backup", "repository", "failure", String(e));
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.get("/backup/history", (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: BackupManager.getInstance().getHistory() });
        });

        router.get("/backup/dir-sizes", async (req: Request, res: Response) => {
            try {
                const raw = typeof req.query["volumes"] === "string" ? req.query["volumes"] : "";
                const selectedVolumes = raw ? raw.split(",").map(v => v.trim()).filter(Boolean) : [];
                const sizes = await BackupManager.getInstance().getDirSizes(selectedVolumes);
                res.json({ ok: true,
                    data: sizes });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.get("/backup/stacks", async (_req: Request, res: Response) => {
            try {
                const stacks = await BackupManager.getInstance().listStacks();
                res.json({ ok: true,
                    data: stacks });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e),
                    data: [] });
            }
        });

        router.get("/backup/mounted-volumes", async (_req: Request, res: Response) => {
            try {
                const vols = await BackupManager.getInstance().getMountedVolumes();
                res.json({ ok: true,
                    data: vols });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        // Sous-dossiers d'un volume (rapide, sans tailles)
        router.get("/backup/volume-dirs", async (req: Request, res: Response) => {
            try {
                const volPath = typeof req.query["path"] === "string" ? req.query["path"] : "";
                if (!volPath) {
                    res.status(400).json({ ok: false,
                        message: "path requis" });
                    return;
                }
                const dirs = await BackupManager.getInstance().getVolumeDirs(volPath);
                res.json({ ok: true,
                    data: dirs });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        // Tailles des sous-dossiers d'un volume (lent, à la demande)
        router.get("/backup/volume-sizes", async (req: Request, res: Response) => {
            try {
                const volPath = typeof req.query["path"] === "string" ? req.query["path"] : "";
                if (!volPath) {
                    res.status(400).json({ ok: false,
                        message: "path requis" });
                    return;
                }
                const sizes = await BackupManager.getInstance().getVolumeSubdirSizes(volPath);
                res.json({ ok: true,
                    data: sizes });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        // ════════════════════════════════════════════════════════════════
        // KULA — System Monitor
        // ════════════════════════════════════════════════════════════════

        router.get("/kula/settings", (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: KulaManager.getInstance().getSettingsSafe() });
        });

        router.post("/kula/settings", async (req: Request, res: Response) => {
            try {
                await KulaManager.getInstance().saveSettings(req.body);
                res.json({ ok: true });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.get("/kula/status", async (_req: Request, res: Response) => {
            try {
                const status = await KulaManager.getInstance().getStatus();
                res.json({ ok: true,
                    status });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.post("/kula/start", async (req: Request, res: Response) => {
            try {
                await KulaManager.getInstance().start();
                await auditWatcherAction(req, "kula.start", "container", "kula");
                res.json({ ok: true });
            } catch (e) {
                await auditWatcherAction(req, "kula.start", "container", "kula", "failure", String(e));
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.post("/kula/stop", async (req: Request, res: Response) => {
            try {
                await KulaManager.getInstance().stop();
                await auditWatcherAction(req, "kula.stop", "container", "kula");
                res.json({ ok: true });
            } catch (e) {
                await auditWatcherAction(req, "kula.stop", "container", "kula", "failure", String(e));
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.get("/dozzle/settings", (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: DozzleManager.getInstance().getSettingsSafe() });
        });
        router.post("/dozzle/settings", async (req: Request, res: Response) => {
            try {
                await DozzleManager.getInstance().saveSettings(req.body);
                res.json({ ok: true });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });
        router.get("/dozzle/status", async (_req: Request, res: Response) => {
            res.json({ ok: true,
                status: await DozzleManager.getInstance().getStatus() });
        });
        router.post("/dozzle/start", async (req: Request, res: Response) => {
            try {
                await DozzleManager.getInstance().start();
                await auditWatcherAction(req, "dozzle.start", "container", "dozzle");
                res.json({ ok: true });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });
        router.post("/dozzle/stop", async (req: Request, res: Response) => {
            try {
                await DozzleManager.getInstance().stop();
                await auditWatcherAction(req, "dozzle.stop", "container", "dozzle");
                res.json({ ok: true });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        // ════════════════════════════════════════════════════════════════
        // POWERWATCH — Electrical monitoring
        // ════════════════════════════════════════════════════════════════

        router.get("/powerwatch/settings", (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: PowerWatchManager.getInstance().getSettingsSafe() });
        });
        router.post("/powerwatch/settings", async (req: Request, res: Response) => {
            try {
                await PowerWatchManager.getInstance().saveSettings(req.body);
                await auditWatcherAction(req, "powerwatch.settings", "integration", "powerwatch");
                res.json({ ok: true });
            } catch (e) {
                res.status(400).json({ ok: false,
                    message: e instanceof Error ? e.message : String(e) });
            }
        });
        router.get("/powerwatch/status", async (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: await PowerWatchManager.getInstance().getSnapshot() });
        });
        router.get("/powerwatch/managed/states", async (_req: Request, res: Response) => {
            try {
                res.json({ ok: true,
                    data: await PowerWatchManager.getInstance().getManagedStates() });
            } catch (e) {
                res.status(409).json({ ok: false,
                    message: String(e) });
            }
        });
        router.get("/powerwatch/hub/status", async (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: await PowerWatchManager.getInstance().getHubStatus() });
        });
        router.post("/powerwatch/test", async (req: Request, res: Response) => {
            try {
                res.json({ ok: true,
                    data: await PowerWatchManager.getInstance().test(req.body) });
            } catch (e) {
                res.status(400).json({ ok: false,
                    message: e instanceof Error ? e.message : String(e) });
            }
        });
        router.post("/powerwatch/hub/test", async (req: Request, res: Response) => {
            try {
                res.json({ ok: true,
                    data: await PowerWatchManager.getInstance().testHub(req.body) });
            } catch (e) {
                res.status(400).json({ ok: false,
                    message: e instanceof Error ? e.message : String(e) });
            }
        });
        router.get("/powerwatch/detect", async (_req: Request, res: Response) => {
            try {
                res.json({ ok: true,
                    data: await PowerWatchManager.getInstance().detect() });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: e instanceof Error ? e.message : String(e) });
            }
        });
        for (const action of [ "install", "start", "stop", "restart" ] as const) {
            router.post(`/powerwatch/${action}`, async (req: Request, res: Response) => {
                try {
                    await PowerWatchManager.getInstance()[action]();
                    await auditWatcherAction(req, `powerwatch.${action}`, "integration", "powerwatch");
                    res.json({ ok: true });
                } catch (e) {
                    await auditWatcherAction(req, `powerwatch.${action}`, "integration", "powerwatch", "failure", String(e));
                    res.status(400).json({ ok: false,
                        message: e instanceof Error ? e.message : String(e) });
                }
            });
        }

        for (const action of [ "install", "start", "stop", "restart" ] as const) {
            const method = { install: "hubInstall",
                start: "hubStart",
                stop: "hubStop",
                restart: "hubRestart" } as const;
            router.post(`/powerwatch/hub/${action}`, async (req: Request, res: Response) => {
                try {
                    await PowerWatchManager.getInstance()[method[action]]();
                    await auditWatcherAction(req, `powerwatch.hub.${action}`, "integration", "powerwatch-hub");
                    res.json({ ok: true });
                } catch (e) {
                    await auditWatcherAction(req, `powerwatch.hub.${action}`, "integration", "powerwatch-hub", "failure", String(e));
                    res.status(400).json({ ok: false,
                        message: e instanceof Error ? e.message : String(e) });
                }
            });
        }

        // ════════════════════════════════════════════════════════════════
        // ════════════════════════════════════════════════════════════════
        // REMOTE ANNOUNCEMENTS — Messages administrés depuis GitHub
        // ════════════════════════════════════════════════════════════════

        router.get("/announcements", async (req: Request, res: Response) => {
            const locale = typeof req.query.locale === "string" ? req.query.locale : "en";
            const localBuild = SelfUpdateChecker.getInstance().getStatus().localBuild;
            const data = await RemoteAnnouncementManager.getInstance().getVisibleAnnouncements(locale, localBuild);
            res.json({ ok: true,
                data });
        });

        router.post("/announcements/:id/ack", async (req: Request, res: Response) => {
            const id = decodeURIComponent(req.params.id);
            try {
                await RemoteAnnouncementManager.getInstance().acknowledge(id);
                await auditWatcherAction(req, "announcement.acknowledge", "announcement", id);
                res.json({ ok: true });
            } catch (e) {
                res.status(400).json({ ok: false,
                    message: e instanceof Error ? e.message : String(e) });
            }
        });

        // SELF-UPDATE — Statut de la mise à jour de Dockge-Enhanced
        // ════════════════════════════════════════════════════════════════

        router.get("/self/status", async (_req: Request, res: Response) => {
            const manager = SelfUpdateManager.getInstance();
            const operation = await manager.refreshOperation();
            const selfUpdateActive = manager.isUpdateExecutionInProgress();
            const checkerStatus = SelfUpdateChecker.getInstance().getStatus();
            res.json({
                ok: true,
                ...checkerStatus,
                updateAvailable: selfUpdateActive ? false : checkerStatus.updateAvailable,
                operation,
                progress: manager.getProgress(),
                selfUpdateSettings: manager.getSettings(),
            });
        });

        router.post("/self/check", async (_req: Request, res: Response) => {
            const checker = SelfUpdateChecker.getInstance();
            await checker.check();

            const manager = SelfUpdateManager.getInstance();
            const operation = await manager.refreshOperation();
            const selfUpdateActive = manager.isUpdateExecutionInProgress();
            const checkerStatus = checker.getStatus();
            res.json({
                ok: true,
                ...checkerStatus,
                updateAvailable: selfUpdateActive ? false : checkerStatus.updateAvailable,
                operation,
                progress: manager.getProgress(),
                selfUpdateSettings: manager.getSettings(),
            });
        });

        router.get("/self/settings", (_req: Request, res: Response) => {
            res.json({ ok: true,
                data: SelfUpdateManager.getInstance().getSettings() });
        });

        router.post("/self/settings", async (req: Request, res: Response) => {
            try {
                const settings = await SelfUpdateManager.getInstance().saveSettings(req.body);
                await auditWatcherAction(req, "self_update.configure", "dockge", "self", "success", null, { mode: settings.mode,
                    schedule: settings.schedule,
                    backupProvider: settings.backupProvider });
                res.json({ ok: true,
                    data: settings });
            } catch (error) {
                res.status(400).json({ ok: false,
                    message: error instanceof Error ? error.message : String(error) });
            }
        });

        router.post("/self/update", async (req: Request, res: Response) => {
            const targetImage = typeof req.body?.targetImage === "string" ? req.body.targetImage : "";
            if (!targetImage) {
                return res.status(400).json({ ok: false,
                    message: "targetImage requis" });
            }
            try {
                const operation = await SelfUpdateManager.getInstance().requestSidecarUpdate(targetImage);
                await auditWatcherAction(req, "self_update.start", "dockge", "self", operation.state === "failed" ? "failure" : "success");
                return res.json({ ok: true,
                    data: operation });
            } catch (e) {
                await auditWatcherAction(req, "self_update.start", "dockge", "self", "failure", String(e));
                return res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        // Fuseau horaire du serveur (utilisé par le frontend pour formater les dates)
        router.get("/server-tz", (_req: Request, res: Response) => {
            res.json({ ok: true,
                tz: process.env.TZ || "UTC" });
        });

        router.get("/stack-schedules", async (_req: Request, res: Response) => {
            try {
                res.json({ ok: true,
                    data: await StackScheduler.getInstance().list() });
            } catch (e) {
                res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.put("/stack-schedules/enabled", async (req: Request, res: Response) => {
            if (typeof req.body?.enabled !== "boolean") {
                return res.status(400).json({ ok: false,
                    message: "enabled doit être un booléen" });
            }
            try {
                const enabled = await StackScheduler.getInstance().setEnabled(req.body.enabled);
                await auditWatcherAction(req, "stack.schedule.toggle", "stack", "scheduler", "success", null, { enabled });
                return res.json({ ok: true,
                    data: { enabled } });
            } catch (e) {
                return res.status(500).json({ ok: false,
                    message: String(e) });
            }
        });

        router.put("/stack-schedules/:stack", async (req: Request, res: Response) => {
            const stack = decodeURIComponent(req.params.stack);
            try {
                const data = await StackScheduler.getInstance().save(stack, req.body);
                await auditWatcherAction(req, "stack.schedule.configure", "stack", stack, "success", null, req.body);
                res.json({ ok: true,
                    data });
            } catch (e) {
                await auditWatcherAction(req, "stack.schedule.configure", "stack", stack, "failure", String(e));
                res.status(400).json({ ok: false,
                    message: e instanceof Error ? e.message : String(e) });
            }
        });

        router.delete("/stack-schedules/:stack", async (req: Request, res: Response) => {
            const stack = decodeURIComponent(req.params.stack);
            try {
                await StackScheduler.getInstance().clear(stack);
                await auditWatcherAction(req, "stack.schedule.clear", "stack", stack);
                res.json({ ok: true });
            } catch (e) {
                res.status(400).json({ ok: false,
                    message: e instanceof Error ? e.message : String(e) });
            }
        });

        // Mount everything under /api/watcher
        const mountRouter = express.Router();
        mountRouter.use("/api/watcher", router);
        return mountRouter;
    }
}
