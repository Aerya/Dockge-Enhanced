import { validGitUpdateMode } from "../git-build-update";
import { registerContainerManager } from "./container-manager";
import { registerHosts } from "./hosts-socket-handler";
import { HostManager } from "../hosts/manager";
import { registerSecrets } from "./secrets-socket-handler";
import { collectBackupCoverage } from "../backup-coverage";
import path from "node:path";
import { runDeploymentPreview } from "../rollout-preview";
import { canaryState, decideCanary } from "../rollout-canary";
import { authorizeServiceLinks } from "../socket-handlers/service-links-socket-handler";
import { tryReserveDockerUpdate } from "../self-update/operation-coordinator";
import { TrivyScanner } from "../watchers/trivy-scanner";
import { startImageComparison, getComparisonJob } from "../watchers/trivy-comparison-runner";
import { registerContainerFiles } from "./container-files-socket-handler";
import { deploymentStore } from "../deployment-progress";
import { registerCatalog } from "./catalog-socket-handler";
import { previewNetworkRestart, restartNetworkDependents } from "../network-restart-manager";
import yaml from "yaml";
import { configurationDiagnostics, mergedStackConfiguration } from "../configuration-tools";
import { withStackMutation } from "../stack-mutation";
import { loadUserAccess } from "../user-access";
import { localZerobyteSummary } from "../integrations/zerobyte-federation";
import { AgentSocketHandler } from "../agent-socket-handler";
import { DockgeServer } from "../dockge-server";
import { callbackError, callbackResult, checkLogin, DockgeSocket, ValidationError } from "../util-server";
import { Stack } from "../stack";
import { rolloutStates } from "../rollout-recovery";
import { inspectComposeDraft } from "../compose-diagnostics";
import { AgentSocket } from "../../common/agent-socket";
import { resolveScheduledTime } from "../../common/image-update-time";
import { ImageWatcher, imageStatusStore, WatcherSettings, previewObservedImageVersions } from "../watchers/image-watcher";
import { BackupManager } from "../watchers/backup-manager";
import { isLowPower } from "../low-power";
import { AuditLogger } from "../audit-log";
import { getVolumeMounts, listDir, readFile, writeFile, createEntry, renameEntry, removeEntry, uploadFile } from "../volume-files";
import { StartGuardWatcher } from "../watchers/start-guard-watcher";
import { normalizeUpdatePause } from "../watchers/update-policy";
import { Settings } from "../settings";
import { getSchedulingTimezone } from "../scheduling-timezone";
import { applyStackPin, normalizePinnedStacks, STACK_PINS_SETTING_KEY } from "../stack-pins";
import { getStackStatsSnapshot, getSystemStatsSnapshot } from "../routers/system-stats-router";
import { ComposeEditLeaseManager } from "../self-update/editor-lease";
import { SelfUpdateManager } from "../self-update/manager";
import { SelfUpdateChecker } from "../watchers/self-update-checker";
import { runGlobalSearch, runGlobalSearchV2 } from "../global-search";
import { assertNotSelfStack, assertStackPauseAllowed } from "../stack-pause-policy";
import { resolveCurrentContainer } from "../current-container";
import { getContainerCounts } from "../container-counts";
import { PowerWatchManager, PowerWatchSnapshot } from "../watchers/powerwatch-manager";
import { MonitoringWatcher } from "../watchers/monitoring-watcher";
import { assertHistoryStackName, stackHistoryPreset, StackResourceHistoryCollector } from "../stack-resource-history";

export function instanceSystemStatsResponse(
    systemStats: Record<string, unknown>,
    powerWatch: PowerWatchSnapshot,
): Record<string, unknown> & { ok: true;
    powerWatch: PowerWatchSnapshot } {
    return { ok: true,
        ...systemStats,
        powerWatch };
}

export class DockerSocketHandler extends AgentSocketHandler {
    create(socket : DockgeSocket, server : DockgeServer, agentSocket : AgentSocket) {
        registerContainerFiles(server, socket, agentSocket);
        registerContainerManager(server, socket, agentSocket);
        registerSecrets(socket, server, agentSocket);
        registerHosts(socket, agentSocket);
        registerCatalog(socket, agentSocket);
        // Do not call super.create()
        agentSocket.on("serviceLinks:stacks", async callback => {
            try {
                checkLogin(socket);
                if ((await loadUserAccess(socket.userID)).role !== "admin") {
                    throw new Error("access.denied");
                }
                const links: Array<{ stack: string;
                    url: string }> = [];
                let unavailable = 0;
                for (const [ name, stack ] of await Stack.getStackList(server, true)) {
                    try {
                        const resolved = await stack.getResolvedUrls();
                        if (resolved.unavailable) {
                            unavailable++;
                        }
                        for (const { url } of resolved.links) {
                            if (links.length < 2000) {
                                links.push({ stack: name,
                                    url });
                            } else {
                                unavailable++;
                            }
                        }
                    } catch {
                        unavailable++;
                    }
                }
                callbackResult({ ok: true,
                    links,
                    unavailable }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });
        agentSocket.on("configurationTools", async (request: unknown, callback) => {
            try {
                checkLogin(socket);
                if ((await loadUserAccess(socket.userID)).role !== "admin") {
                    throw new Error("access.denied");
                }
                const value = request as { action?: unknown;
                    stack?: unknown;
                    id?: unknown;
                    confirmed?: unknown };
                if (!value || typeof value.action !== "string") {
                    throw new Error("configTools.unavailable");
                }
                if (value.action === "diagnostics") {
                    callbackResult({ ok: true,
                        data: await configurationDiagnostics(server) }, callback);
                    return;
                }
                if (typeof value.stack !== "string") {
                    throw new Error("configTools.unavailable");
                }
                const stack = await Stack.getStack(server, value.stack);
                if (!stack.isManagedByDockge) {
                    throw new Error("configTools.unavailable");
                }
                const data = await withStackMutation(stack.operationProject, async () => {
                    if (value.action === "history") {
                        return stack.fileHistory.list();
                    }
                    if (value.action === "merged" && value.confirmed === true) {
                        return mergedStackConfiguration(stack);
                    }
                    if (value.action === "restore" && value.confirmed === true && typeof value.id === "string") {
                        await stack.restoreConfiguration(value.id);
                        await AuditLogger.getInstance().logFromSocket(socket, {
                            action: "stack.files.restore",
                            category: "stack",
                            targetType: "stack",
                            target: stack.name,
                            status: "success",
                            metadata: { revision: value.id },
                        });
                        return true;
                    }
                    throw new Error("configTools.unavailable");
                }, value.action === "restore" ? "restore" : "configuration");
                callbackResult({ ok: true,
                    data }, callback);
            } catch (error) {
                // Never expose filesystem/crypto errors or file contents.
                const key = error instanceof Error && /^(configTools\.|access\.)/.test(error.message) ? error.message : "configTools.unavailable";
                callbackError(new Error(key), callback);
            }
        });
        agentSocket.on("getSchedulingTimezone", (callback) => {
            try {
                checkLogin(socket);
                callbackResult({ ok: true,
                    timezone: getSchedulingTimezone() }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });
        agentSocket.on("inspectComposeDraft", async (draft: unknown, callback) => {
            try {
                checkLogin(socket);
                const value = draft as { profilesOnly?: boolean;
                    name?: unknown;
                    compose?: unknown;
                    env?: unknown;
                    override?: unknown;
                    isAdd?: unknown };
                if (!value || typeof value.name !== "string" || typeof value.compose !== "string" ||
                    typeof value.env !== "string" || typeof value.override !== "string" || typeof value.isAdd !== "boolean" ||
                    value.compose.length + value.env.length + value.override.length > 2 * 1024 * 1024) {
                    throw new ValidationError("Invalid Compose diagnostic request");
                }
                callbackResult({ ok: true,
                    data: await inspectComposeDraft(server, value.name, value.compose, value.env, value.override, value.isAdd, undefined, value.profilesOnly === true) }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });
        agentSocket.on("rollout:canary", async (input, callback) => {
            if (typeof callback !== "function") {
                return;
            }
            try {
                await authorizeServiceLinks(socket);
                const request = input as { stack?: unknown;
                    service?: unknown;
                    decision?: "promote" | "abort";
                    id?: string };
                if (!request || typeof request.stack !== "string" || typeof request.service !== "string") {
                    throw new Error("Invalid canary request");
                }
                const stack = await Stack.getStack(server, request.stack);
                if (request.decision) {
                    decideCanary(stack.path, request.service, request.id || "", request.decision);
                    await this.auditStack(socket, "stack.canary." + request.decision, stack.name, "success", null);
                }
                callback({ ok: true,
                    state: canaryState(stack.path, request.service) || null });
            } catch {
                callback({ ok: false });
            }
        });
        agentSocket.on("rollout:preview", async (input, callback) => {
            if (typeof callback !== "function") {
                return;
            }
            let reservation;
            try {
                await authorizeServiceLinks(socket);
                const request = input as { compose?: unknown;
                    confirmation?: unknown };
                if (typeof request?.compose !== "string" || request.compose.length > 100000 || request.confirmation !== "PREVIEW") {
                    throw new Error("Invalid preview request");
                }
                const { isSelfUpdateBlockingImageMutations } = await import("../watchers/image-watcher");
                if (await isSelfUpdateBlockingImageMutations(server.config.dataDir)) {
                    throw new Error("Update blocked");
                }
                reservation = tryReserveDockerUpdate("image-update");
                if (!reservation) {
                    throw new Error("Another update is active");
                }
                const data = await runDeploymentPreview(yaml.parse(request.compose), path.join(server.config.dataDir, "rolling-updates"));
                await this.auditStack(socket, "stack.preview", "isolated", "success", null);
                await authorizeServiceLinks(socket);
                callback({ ok: true,
                    data });
            } catch {
                callback({ ok: false });
            } finally {
                reservation?.release();
            }
        });
        agentSocket.on("backup:coverage", async (callback) => {
            if (typeof callback !== "function") {
                return;
            }
            try {
                await authorizeServiceLinks(socket);
                const data = await collectBackupCoverage(server);
                await authorizeServiceLinks(socket);
                callback({ ok: true,
                    data });
            } catch {
                callback({ ok: false });
            }
        });
        agentSocket.on("getZerobyteSummary", async (callback) => {
            try {
                checkLogin(socket);
                callbackResult({ ok: true,
                    data: await localZerobyteSummary(server) }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        agentSocket.on("globalSearch", async (query : unknown, limit : unknown, callback) => {
            try {
                checkLogin(socket);
                callbackResult({ ok: true,
                    data: await runGlobalSearch(server, query, limit) }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("globalSearchV2", async (payload : unknown, callback) => {
            try {
                checkLogin(socket);
                const request = payload && typeof payload === "object" ? payload as {
                    query?: unknown;
                    limit?: unknown;
                    includeEnvValues?: unknown;
                    searchSnapshots?: unknown;
                } : { query: payload };
                callbackResult({ ok: true,
                    data: await runGlobalSearchV2(server, {
                        query: request.query,
                        limit: request.limit,
                        includeEnvValues: request.includeEnvValues,
                        searchSnapshots: request.searchSnapshots,
                    }) }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("instanceSystemStatsGet", async (callback) => {
            try {
                checkLogin(socket);
                callbackResult(instanceSystemStatsResponse(
                    await getSystemStatsSnapshot(),
                    await PowerWatchManager.getInstance().getSnapshot(),
                ), callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("instanceHomeSummaryGet", async (callback) => {
            try {
                checkLogin(socket);
                const backup = BackupManager.getInstance();
                const last = backup.getHistory().find(entry => entry.success);
                const monitor = MonitoringWatcher.getInstance();
                const trivy = TrivyScanner.getInstance();
                const levels: Record<string, number> = { UNKNOWN: 0,
                    LOW: 1,
                    MEDIUM: 2,
                    HIGH: 3,
                    CRITICAL: 4 };
                callbackResult({ ok: true,
                    data: {
                        hosts: await HostManager.instance.summary(),
                        images: { enabled: ImageWatcher.getInstance().settings.enabled,
                            count: [ ...imageStatusStore.values() ].filter(s => s.hasUpdate && !s.error).length },
                        backup: { enabled: backup.settings.enabled,
                            timestamp: last?.timestamp ?? null,
                            intervalHours: backup.settings.intervalHours },
                        containers: { enabled: monitor.settings.crashLoopEnabled || monitor.settings.healthcheckEnabled,
                            count: monitor.getRecentCrashEvents().length + monitor.getRecentHealthEvents().length },
                        trivy: { enabled: trivy.settings.enabled,
                            count: (trivy.getStatus().lastResults ?? []).filter(r =>
                                (levels[r.maxSeverity] ?? 0) >= (levels[trivy.settings.minSeverityAlert] ?? 3)).length },
                    } }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        agentSocket.on("instanceContainerCountsGet", async (callback) => {
            try {
                checkLogin(socket);
                callbackResult({ ok: true,
                    data: await getContainerCounts() }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("stackStatsGet", async (callback) => {
            try {
                checkLogin(socket);
                callbackResult({ ok: true,
                    ...(await getStackStatsSnapshot()) }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("stackResourceHistoryGet", async (name: unknown, preset: unknown, callback) => {
            try {
                checkLogin(socket);
                assertHistoryStackName(name);
                callbackResult({ ok: true,
                    enabled: MonitoringWatcher.getInstance().settings.stackHistoryEnabled,
                    data: await StackResourceHistoryCollector.getInstance().read(name, stackHistoryPreset(preset)) }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        agentSocket.on("composeEditLeaseUpdate", async (payload : unknown, callback) => {
            try {
                checkLogin(socket);
                const input = payload && typeof payload === "object" ? payload as {
                    sessionId?: unknown;
                    stackName?: unknown;
                    dirty?: unknown;
                    holdMinutes?: unknown;
                } : {};
                if (typeof input.sessionId !== "string" || typeof input.stackName !== "string" || typeof input.dirty !== "boolean") {
                    throw new ValidationError("Invalid compose edit lease payload");
                }
                const holdMinutes = input.holdMinutes === undefined ? undefined : Number(input.holdMinutes);
                const lease = ComposeEditLeaseManager.getInstance().update({
                    sessionId: input.sessionId,
                    stackName: input.stackName,
                    dirty: input.dirty,
                    ...(holdMinutes === undefined ? {} : { holdMinutes }),
                });
                const manager = SelfUpdateManager.getInstance();
                const checkerStatus = SelfUpdateChecker.getInstance().getStatus();
                callbackResult({
                    ok: true,
                    data: {
                        lease,
                        remoteDigest: checkerStatus.remoteDigest,
                        operation: manager.getOperation(),
                    },
                }, callback);
                if (holdMinutes && holdMinutes > 0) {
                    setTimeout(() => {
                        void SelfUpdateChecker.getInstance().check();
                    }, holdMinutes * 60_000 + 1_000);
                }
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("composeEditLeaseRelease", async (payload : unknown, callback) => {
            try {
                checkLogin(socket);
                const input = payload && typeof payload === "object" ? payload as {
                    sessionId?: unknown;
                    clearHold?: unknown;
                    resume?: unknown;
                } : {};
                ComposeEditLeaseManager.getInstance().release(input.sessionId, input.clearHold === true);
                callbackResult({ ok: true }, callback);
                if (input.resume === true) {
                    setTimeout(() => {
                        void SelfUpdateChecker.getInstance().check();
                    }, 250);
                    // A save can itself trigger a Restic backup-on-save. Retry once
                    // shortly afterwards so "Save and update" does not wait for the
                    // normal 10-minute checker cadence if that backup was the only blocker.
                    setTimeout(() => {
                        const operation = SelfUpdateManager.getInstance().getOperation();
                        if (operation.state === "scheduled") {
                            void SelfUpdateChecker.getInstance().check();
                        }
                    }, 60_000);
                }
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("stackPinsGet", async (callback) => {
            try {
                checkLogin(socket);
                const stored = await Settings.get(STACK_PINS_SETTING_KEY);
                callbackResult({ ok: true,
                    pinnedStacks: normalizePinnedStacks(stored) }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("stackPinSet", async (name : unknown, pinned : unknown, callback) => {
            try {
                checkLogin(socket);
                const current = await Settings.get(STACK_PINS_SETTING_KEY);
                const next = applyStackPin(current, name, pinned);
                await Settings.set(STACK_PINS_SETTING_KEY, JSON.stringify(next), "general");
                callbackResult({ ok: true,
                    pinnedStacks: next }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("deploymentStatus", async (name: unknown, callback) => {
            try {
                checkLogin(socket);
                if ((await loadUserAccess(socket.userID)).role !== "admin" || typeof name !== "string") {
                    throw new ValidationError("Permission denied");
                }
                callbackResult({ ok: true,
                    progress: await deploymentStore(server.config.dataDir).get(name) }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });
        agentSocket.on("deploymentRetry", async (name: unknown, id: unknown, callback) => {
            try {
                checkLogin(socket);
                if ((await loadUserAccess(socket.userID)).role !== "admin" || typeof name !== "string") {
                    throw new ValidationError("Permission denied");
                }
                const store = deploymentStore(server.config.dataDir);
                const previous = await store.get(name);
                if (!previous?.saved || previous.id !== id || ![ "failed", "interrupted" ].includes(previous.state)) {
                    throw new ValidationError("deployment.changed");
                }
                await store.run(name, async (phase, output) => {
                    const stack = await Stack.getStack(server, name);
                    await stack.deploy(socket, { phase,
                        output });
                }, true, previous.id);
                await this.auditStack(socket, "stack.deploy-retry", name);
                server.sendStackList();
                callbackResult({ ok: true }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });
        agentSocket.on("deployStack", async (name : unknown, composeYAML : unknown, composeENV : unknown, isAdd : unknown, composeOverrideYAML : unknown, callback) => {
            // Compat : ancien client sans override → le dernier arg est le callback
            if (typeof composeOverrideYAML === "function") {
                callback = composeOverrideYAML;
                composeOverrideYAML = undefined;
            }
            try {
                checkLogin(socket);
                if ((await loadUserAccess(socket.userID)).role !== "admin" || typeof name !== "string") {
                    throw new ValidationError("Permission denied");
                }
                const stack = await deploymentStore(server.config.dataDir).run(name, async (phase, output) => {
                    const saved = await this.saveStack(server, name, composeYAML, composeENV, isAdd, composeOverrideYAML);
                    BackupManager.getInstance().triggerBackupOnSave(name);
                    await saved.deploy(socket, { phase,
                        output });
                    return saved;
                });
                await this.auditStack(socket, "stack.deploy", String(name));
                server.sendStackList();
                callbackResult({
                    ok: true,
                    msg: "Deployed",
                    msgi18n: true,
                }, callback);
                stack.joinCombinedTerminal(socket);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("saveStack", async (name : unknown, composeYAML : unknown, composeENV : unknown, isAdd : unknown, composeOverrideYAML : unknown, callback) => {
            // Compat : ancien client sans override → le dernier arg est le callback
            if (typeof composeOverrideYAML === "function") {
                callback = composeOverrideYAML;
                composeOverrideYAML = undefined;
            }
            try {
                checkLogin(socket);
                await this.saveStack(server, name, composeYAML, composeENV, isAdd, composeOverrideYAML);
                await this.auditStack(socket, "stack.save", String(name), "success", null, { isAdd: Boolean(isAdd) });
                BackupManager.getInstance().triggerBackupOnSave(typeof name === "string" ? name : "unknown");
                callbackResult({
                    ok: true,
                    msg: "Saved",
                    msgi18n: true,
                }, callback);
                server.sendStackList();
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("deleteStack", async (name : unknown, options : unknown, callback) => {
            // Compat : ancien client sans options → le 2e arg est le callback
            if (typeof options === "function") {
                callback = options;
                options = {};
            }
            try {
                checkLogin(socket);
                if (typeof(name) !== "string") {
                    throw new ValidationError("Name must be a string");
                }
                const opts = (options && typeof options === "object") ? options as { removeFiles?: boolean;
                    force?: boolean;
                    confirmExternalSourceDelete?: boolean;
                    confirmExternalSourcePath?: string } : {};
                const stack = await Stack.getStack(server, name);
                StartGuardWatcher.getInstance().cancelForManualAction(name);

                try {
                    await stack.delete(socket, opts);
                } catch (e) {
                    await this.auditStack(socket, "stack.delete", name, "failure", String(e), opts);
                    server.sendStackList();
                    throw e;
                }

                await this.auditStack(socket, "stack.delete", name, "success", null, opts);
                server.sendStackList();
                callbackResult({
                    ok: true,
                    msg: "Deleted",
                    msgi18n: true,
                }, callback);

            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("watcherImageStatusGet", (callback) => {
            try {
                checkLogin(socket);
                callbackResult({
                    ok: true,
                    data: [ ...imageStatusStore.values() ],
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("imageVersionPreview", async (stack: unknown, image: unknown, callback) => {
            try {
                checkLogin(socket);
                if ((await loadUserAccess(socket.userID)).role !== "admin") {
                    throw new Error("Permission denied");
                }
                callbackResult({ ok: true,
                    data: await previewObservedImageVersions(stack, image) }, callback);
            } catch {
                callbackError(new Error("Image preview unavailable"), callback);
            }
        });

        agentSocket.on("imageCveComparison", async (payload: unknown, callback) => {
            try {
                checkLogin(socket);
                if ((await loadUserAccess(socket.userID)).role !== "admin") {
                    throw new Error("Permission denied");
                }
                if (!payload || typeof payload !== "object") {
                    throw new Error("Invalid request");
                }
                const request = payload as { id?: unknown;
                    stack?: unknown;
                    image?: unknown;
                    confirmed?: unknown };
                if (!request.id && (request.confirmed !== true || TrivyScanner.getInstance().getStatus().running)) {
                    throw new Error("Comparison unavailable");
                }
                const data = request.id ? getComparisonJob(request.id) : startImageComparison(request.stack, request.image);
                if (!data) {
                    throw new Error("Comparison unavailable");
                }
                callbackResult({ ok: true,
                    data }, callback);
            } catch {
                callbackError(new Error("Comparison unavailable"), callback);
            }
        });

        agentSocket.on("watcherImageAutoUpdateGet", (callback) => {
            try {
                checkLogin(socket);
                callbackResult({
                    ok: true,
                    data: ImageWatcher.getInstance().getAutoUpdateState(),
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("watcherImageAutoUpdateSet", async (payload : unknown, callback) => {
            try {
                checkLogin(socket);

                const data = payload && typeof payload === "object" ? payload as {
                    key?: unknown;
                    mode?: unknown;
                    time?: unknown;
                    pause?: unknown;
                } : {};
                const key = typeof data.key === "string" ? data.key : "";
                const mode = data.mode;
                const time = data.time;

                if (!key || !key.includes("::")) {
                    throw new ValidationError("key must use stack::image format");
                }
                if (![ "inherit", "off", "immediate", "scheduled", "ignored" ].includes(String(mode))) {
                    throw new ValidationError("invalid auto-update mode");
                }
                const watcher = ImageWatcher.getInstance();
                const scheduledTime = mode === "scheduled" ? resolveScheduledTime(time, watcher.settings.defaultScheduledTime) : undefined;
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
                    const effectivePause = data.pause === undefined
                        ? normalizeUpdatePause(existingPause)
                        : normalizeUpdatePause(data.pause);

                    autoUpdateConfig[key] = mode === "scheduled"
                        ? { mode,
                            time: scheduledTime,
                            pause: effectivePause }
                        : { mode: mode as "off" | "immediate" | "ignored",
                            pause: effectivePause };

                    const patch: Partial<WatcherSettings> = { autoUpdateConfig,
                        pendingAutoUpdates };
                    if (!watcher.settings.enabled && mode !== "ignored" && mode !== "off") {
                        patch.enabled = true;
                    }
                    await watcher.saveSettings(patch, mode !== "immediate");
                    if (mode === "immediate") {
                        watcher.runImmediateCheck(key).catch(error => console.error("[ImageWatcher] Remote targeted immediate check failed:", error));
                    }
                }

                callbackResult({
                    ok: true,
                    data: {
                        ...watcher.getAutoUpdateState(),
                        immediateCheckStarted: mode === "immediate",
                    },
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("watcherImageAutoUpdateBulkPreview", async (payload: unknown, callback) => {
            try {
                checkLogin(socket);
                callbackResult({ ok: true,
                    data: await ImageWatcher.getInstance().previewStackBulkAutoUpdate(payload) }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        agentSocket.on("watcherImageAutoUpdateBulkApply", async (payload: unknown, callback) => {
            try {
                checkLogin(socket);
                const data = await ImageWatcher.getInstance().applyStackBulkAutoUpdate(payload);
                await this.auditStack(socket, "image.auto_update.stack_bulk", data.stack, "success", null, {
                    mode: data.mode,
                    preserveExisting: data.preserveExisting,
                    applied: data.applied,
                    excludedServices: data.excludedServices,
                });
                callbackResult({ ok: true,
                    data }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        agentSocket.on("getStack", async (stackName : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(stackName) !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }

                const stack = await Stack.getStack(server, stackName);

                if (stack.isManagedByDockge) {
                    stack.joinCombinedTerminal(socket);
                }

                callbackResult({
                    ok: true,
                    stack: await stack.toJSON(socket.endpoint),
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("getStackVolumeUsage", async (stackName : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(stackName) !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }

                const stack = await Stack.getStack(server, stackName);
                callbackResult({
                    ok: true,
                    data: await stack.getVolumeUsage(),
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // requestStackList
        agentSocket.on("requestStackList", async (callback) => {
            try {
                checkLogin(socket);
                server.sendStackList();
                callbackResult({
                    ok: true,
                    msg: "Updated",
                    msgi18n: true,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("discoverExternalStacks", async (callback) => {
            try {
                checkLogin(socket);
                callbackResult({
                    ok: true,
                    stacks: await server.externalStacks.discover(),
                    allowedRoots: await server.externalStacks.getAllowedRoots(),
                    allowedMounts: await server.externalStacks.getAllowedMounts(),
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("prepareExternalStackCleanup", async (input: unknown, callback) => {
            try {
                checkLogin(socket);
                if (!input || typeof input !== "object" || typeof (input as { project?: unknown }).project !== "string") {
                    throw new ValidationError("Invalid external stack cleanup request");
                }
                const project = (input as { project: string }).project;
                const preview = await server.externalStacks.preparePermanentCleanup(project);
                await AuditLogger.getInstance().logFromSocket(socket, {
                    action: "stack.external-cleanup-preview",
                    category: "stack",
                    targetType: "external-stack",
                    target: project,
                    status: "success",
                    metadata: {
                        containers: preview.containers.length,
                        volumes: preview.volumes.length,
                        networks: preview.networks.length,
                        images: preview.images.length,
                        sourcePath: preview.sourcePath,
                    },
                });
                callbackResult({ ok: true,
                    preview }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("executeExternalStackCleanup", async (input: unknown, callback) => {
            try {
                checkLogin(socket);
                if (!input || typeof input !== "object") {
                    throw new ValidationError("Invalid external stack cleanup confirmation");
                }
                const value = input as {
                    token?: unknown;
                    project?: unknown;
                    typedProject?: unknown;
                    confirmResources?: unknown;
                    confirmIrreversible?: unknown;
                };
                if (typeof value.token !== "string" || typeof value.project !== "string" || typeof value.typedProject !== "string") {
                    throw new ValidationError("Invalid external stack cleanup confirmation");
                }
                const result = await server.externalStacks.executePermanentCleanup({
                    token: value.token,
                    project: value.project,
                    typedProject: value.typedProject,
                    confirmResources: value.confirmResources === true,
                    confirmIrreversible: value.confirmIrreversible === true,
                });
                let operation = null;
                if (result.sourcePath) {
                    operation = await server.externalStackAccess.requestDeletion(result.project, result.sourcePath);
                }
                await server.externalStacks.unregisterProject(result.project);
                await AuditLogger.getInstance().logFromSocket(socket, {
                    action: "stack.external-cleanup",
                    category: "stack",
                    targetType: "external-stack",
                    target: result.project,
                    status: result.warnings.length > 0 ? "failure" : "success",
                    metadata: result,
                });
                server.sendStackList();
                callbackResult({ ok: true,
                    result,
                    operation }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("importExternalStack", async (input: unknown, callback) => {
            try {
                checkLogin(socket);
                if (!input || typeof input !== "object") {
                    throw new ValidationError("Invalid external stack import");
                }
                const value = input as { name?: unknown;
                    project?: unknown;
                    composeFile?: unknown };
                if (typeof value.name !== "string" || typeof value.project !== "string" || typeof value.composeFile !== "string") {
                    throw new ValidationError("Invalid external stack import");
                }
                const stack = await server.externalStacks.import(value.name, value.project, value.composeFile);
                await this.auditStack(socket, "stack.external-import", stack.name, "success", null, { project: stack.project,
                    workingDir: stack.workingDir });
                server.sendStackList();
                callbackResult({ ok: true,
                    stack }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("getExternalStackAccessStatus", async (callback) => {
            try {
                checkLogin(socket);
                callbackResult({ ok: true,
                    operation: await server.externalStackAccess.getOperation() }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("prepareExternalStackAccess", async (input: unknown, callback) => {
            try {
                checkLogin(socket);
                if (!input || typeof input !== "object" || typeof (input as { project?: unknown }).project !== "string") {
                    throw new ValidationError("Invalid external stack access request");
                }
                const project = (input as { project: string }).project;
                const operation = await server.externalStackAccess.request(project);
                await AuditLogger.getInstance().logFromSocket(socket, {
                    action: "stack.external-access",
                    category: "stack",
                    targetType: "external-stack",
                    target: project,
                    status: "success",
                    metadata: { requestedPath: operation.requestedPath },
                });
                callbackResult({ ok: true,
                    operation }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // startStack
        agentSocket.on("startStack", async (stackName : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(stackName) !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }

                const stack = await Stack.getStack(server, stackName);
                await stack.start(socket);
                await this.auditStack(socket, "stack.start", stackName);
                callbackResult({
                    ok: true,
                    msg: "Started",
                    msgi18n: true,
                }, callback);
                server.sendStackList();

                stack.joinCombinedTerminal(socket);

            } catch (e) {
                callbackError(e, callback);
            }
        });

        // stopStack
        agentSocket.on("stopStack", async (stackName : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(stackName) !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }

                const stack = await Stack.getStack(server, stackName);
                StartGuardWatcher.getInstance().cancelForManualAction(stackName);
                await stack.stop(socket);
                await this.auditStack(socket, "stack.stop", stackName);
                callbackResult({
                    ok: true,
                    msg: "Stopped",
                    msgi18n: true,
                }, callback);
                server.sendStackList();

                stack.leaveCombinedTerminal(socket);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // Pause/unpause a stack without removing containers or volumes.
        agentSocket.on("setStackPaused", async (stackName: unknown, paused: unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof paused !== "boolean") {
                    throw new ValidationError("Invalid stack pause request");
                }
                const backup = BackupManager.getInstance();
                assertStackPauseAllowed(backup, stackName, paused);
                if (paused && ImageWatcher.getInstance().getAutoUpdateState().updatingImages.some((key: string) => key.startsWith(`${stackName}::`))) {
                    throw new ValidationError("An image update is running for this stack; retry after it completes.");
                }
                const stack = await Stack.getStack(server, stackName);
                if (paused) {
                    const self = await resolveCurrentContainer();
                    assertNotSelfStack(self.Id, await stack.getContainerIds());
                }
                await stack.setPaused(socket, paused);
                await this.auditStack(socket, paused ? "stack.pause" : "stack.unpause", stackName);
                server.sendStackList();
                callbackResult({
                    ok: true,
                    msg: paused ? "Paused" : "Resumed",
                    msgi18n: true,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // restartStack
        agentSocket.on("networkRestartPreview", async (stackName: unknown, callback) => {
            try {
                checkLogin(socket);
                if ((await loadUserAccess(socket.userID)).role !== "admin" || typeof stackName !== "string") {
                    throw new ValidationError("Permission denied");
                }
                callbackResult({ ok: true,
                    ...await previewNetworkRestart(server, stackName) }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });
        agentSocket.on("networkRestartExecute", async (stackName: unknown, token: unknown, callback) => {
            let authorized = false;
            try {
                checkLogin(socket);
                if ((await loadUserAccess(socket.userID)).role !== "admin" || typeof stackName !== "string") {
                    throw new ValidationError("Permission denied");
                }
                authorized = true;
                const completed = await restartNetworkDependents(server, stackName, token);
                await this.auditStack(socket, "stack.network-restart", stackName);
                callbackResult({ ok: true,
                    completed,
                    msg: "Restarted",
                    msgi18n: true }, callback);
                server.sendStackList();
            } catch (error) {
                if (authorized) {
                    await this.auditStack(socket, "stack.network-restart", String(stackName), "failure", error instanceof Error ? error.message : "Restart failed");
                }
                callbackError(error, callback);
            }
        });
        agentSocket.on("restartStack", async (stackName : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(stackName) !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }

                const stack = await Stack.getStack(server, stackName);
                await stack.restart(socket);
                await this.auditStack(socket, "stack.restart", stackName);
                callbackResult({
                    ok: true,
                    msg: "Restarted",
                    msgi18n: true,
                }, callback);
                server.sendStackList();
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // recreateStack
        agentSocket.on("recreateStack", async (stackName : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(stackName) !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }

                const stack = await Stack.getStack(server, stackName);
                await stack.recreate(socket);
                await this.auditStack(socket, "stack.recreate", stackName);
                callbackResult({
                    ok: true,
                    msg: "Recreated",
                    msgi18n: true,
                }, callback);
                server.sendStackList();
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("updateGitBuild", async (name: unknown, mode: unknown, preview: unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof name !== "string" || !validGitUpdateMode(mode)) {
                    throw new ValidationError("gitBuild.changed");
                }
                const stack = await Stack.getStack(server, name);
                try {
                    await stack.updateGitBuild(socket, mode, preview);
                } catch (error) {
                    await this.auditStack(socket, "stack.git_update", name, "failure", null, { mode });
                    throw error instanceof ValidationError ? error : new ValidationError("gitBuild.failed");
                } finally {
                    server.sendStackList();
                }
                await this.auditStack(socket, "stack.git_update", name, "success", null, { mode });
                callbackResult({
                    ok: true,
                    msg: "Updated",
                    msgi18n: true,
                }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        // updateStack
        agentSocket.on("updateStack", async (stackName : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(stackName) !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }

                const stack = await Stack.getStack(server, stackName);
                await stack.update(socket);
                await this.auditStack(socket, "stack.update", stackName);
                // Clear update badges for this stack — images are now up to date
                for (const key of imageStatusStore.keys()) {
                    if (key.startsWith(`${stackName}::`)) {
                        imageStatusStore.delete(key);
                    }
                }
                callbackResult({
                    ok: true,
                    msg: rolloutStates(stack.path).length ? "serviceRollout.pending" : "Updated",
                    msgi18n: true,
                }, callback);
                server.sendStackList();
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // pullAndRecreateStack
        agentSocket.on("pullAndRecreateStack", async (stackName : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(stackName) !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }

                const stack = await Stack.getStack(server, stackName);
                await stack.pullAndRecreate(socket);
                await this.auditStack(socket, "stack.pull_and_recreate", stackName);
                // Clear update badges for this stack — images are now up to date
                for (const key of imageStatusStore.keys()) {
                    if (key.startsWith(`${stackName}::`)) {
                        imageStatusStore.delete(key);
                    }
                }
                callbackResult({
                    ok: true,
                    msg: rolloutStates(stack.path).length ? "serviceRollout.pending" : "PulledAndRecreated",
                    msgi18n: true,
                }, callback);
                server.sendStackList();
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("buildAndRecreateStack", async (stackName : unknown, callback) => {
            const startedAt = Date.now();
            try {
                checkLogin(socket);
                if (typeof stackName !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }
                const stack = await Stack.getStack(server, stackName);
                const buildServices = stack.getBuildServices();
                await stack.buildAndRecreate(socket);
                await this.auditStack(socket, "stack.build_and_recreate", stackName, "success", null, {
                    buildServices,
                    durationMs: Date.now() - startedAt,
                    origin: "manual",
                });
                callbackResult({
                    ok: true,
                    msg: "BuiltAndRecreated",
                    msgi18n: true,
                }, callback);
                server.sendStackList();
            } catch (e) {
                await this.auditStack(socket, "stack.build_and_recreate", String(stackName), "failure", String(e), {
                    durationMs: Date.now() - startedAt,
                    origin: "manual",
                });
                callbackError(e, callback);
            }
        });

        agentSocket.on("saveStackNote", async (stackName : unknown, note : unknown, callback) => {
            const startedAt = Date.now();
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof note !== "string") {
                    throw new ValidationError("Stack name and note must be strings");
                }
                const stack = await Stack.getStack(server, stackName);
                const savedNote = await stack.saveNote(note);
                await this.auditStack(socket, "stack.note.save", stackName, "success", null, {
                    durationMs: Date.now() - startedAt,
                    length: savedNote.length,
                    origin: "manual",
                });
                callbackResult({ ok: true,
                    note: savedNote }, callback);
                server.sendStackList();
            } catch (e) {
                await this.auditStack(socket, "stack.note.save", String(stackName), "failure", String(e), {
                    durationMs: Date.now() - startedAt,
                    origin: "manual",
                });
                callbackError(e, callback);
            }
        });

        agentSocket.on("saveStackDisplayName", async (stackName : unknown, displayName : unknown, callback) => {
            const startedAt = Date.now();
            try {
                checkLogin(socket);
                if (typeof stackName !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }
                const stack = await Stack.getStack(server, stackName);
                const savedDisplayName = await stack.saveDisplayName(displayName);
                await this.auditStack(socket, "stack.display_name.save", stackName, "success", null, {
                    durationMs: Date.now() - startedAt,
                    origin: "manual",
                });
                callbackResult({
                    ok: true,
                    displayName: savedDisplayName,
                    msg: "stackDisplayName.saved",
                    msgi18n: true,
                }, callback);
                server.sendStackList();
            } catch (error) {
                await this.auditStack(socket, "stack.display_name.save", String(stackName), "failure", String(error), {
                    durationMs: Date.now() - startedAt,
                    origin: "manual",
                });
                callbackError(error, callback);
            }
        });

        agentSocket.on("saveStackReadme", async (stackName: unknown, readme: unknown, callback) => {
            const startedAt = Date.now();
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof readme !== "string") {
                    throw new ValidationError("Stack name and README must be strings");
                }
                const stack = await Stack.getStack(server, stackName);
                const savedReadme = await stack.saveReadme(readme);
                await this.auditStack(socket, "stack.readme.save", stackName, "success", null, {
                    durationMs: Date.now() - startedAt,
                    length: savedReadme.length,
                    origin: "manual",
                });
                callbackResult({ ok: true,
                    readme: savedReadme }, callback);
            } catch (e) {
                await this.auditStack(socket, "stack.readme.save", String(stackName), "failure", String(e), {
                    durationMs: Date.now() - startedAt,
                    origin: "manual",
                });
                callbackError(e, callback);
            }
        });

        agentSocket.on("getStackStartGuardStatus", async (stackName : unknown, startGuard : unknown, callback) => {
            if (typeof startGuard === "function") {
                callback = startGuard;
                startGuard = undefined;
            }
            try {
                checkLogin(socket);
                if (typeof stackName !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }
                const stack = await Stack.getStack(server, stackName);
                callbackResult(await stack.getStartGuardStatus(startGuard), callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("saveStackStartGuard", async (stackName : unknown, startGuard : unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }
                const stack = await Stack.getStack(server, stackName);
                const savedStartGuard = await stack.saveStartGuard(startGuard);
                await this.auditStack(socket, "stack.start_guard.save", stackName, "success", null, { conditions: savedStartGuard.conditions.length });
                server.sendStackList();
                callbackResult({ ok: true,
                    msg: "Saved",
                    msgi18n: true,
                    startGuard: savedStartGuard }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // down stack
        agentSocket.on("downStack", async (stackName : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(stackName) !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }

                const stack = await Stack.getStack(server, stackName);
                StartGuardWatcher.getInstance().cancelForManualAction(stackName);
                await stack.down(socket);
                await this.auditStack(socket, "stack.down", stackName);
                callbackResult({
                    ok: true,
                    msg: "Downed",
                    msgi18n: true,
                }, callback);
                server.sendStackList();
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("serviceAction", async (stackName: unknown, serviceName: unknown, action: unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof serviceName !== "string") {
                    throw new ValidationError("Stack and service names must be strings");
                }
                if (![ "start", "stop", "restart", "update", "recreate", "pull-recreate" ].includes(String(action))) {
                    throw new ValidationError("Unsupported service action");
                }
                const stack = await Stack.getStack(server, stackName);
                const affectedServices = await stack.serviceAction(socket, serviceName, action as "start" | "stop" | "restart" | "update" | "recreate" | "pull-recreate");
                await this.auditStack(socket, `service.${action}`, `${stackName}/${serviceName}`, "success", null, { affectedServices });
                server.sendStackList();
                callbackResult({ ok: true,
                    msg: rolloutStates(stack.path).length ? "serviceRollout.pending" : "Service action completed",
                    msgi18n: rolloutStates(stack.path).length > 0,
                    affectedServices }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("containerInstances", async (stackName: unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }
                const stack = await Stack.getStack(server, stackName);
                callbackResult({
                    ok: true,
                    instances: await stack.getContainerInstances(true),
                }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        agentSocket.on("containerInstanceAction", async (stackName: unknown, containerId: unknown, action: unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof containerId !== "string") {
                    throw new ValidationError("Stack name and container ID must be strings");
                }
                if (action !== "start" && action !== "stop" && action !== "restart") {
                    throw new ValidationError("Unsupported container action");
                }
                const stack = await Stack.getStack(server, stackName);
                const instance = await stack.getContainerInstance(containerId);
                await stack.runContainerInstanceAction(instance.id, action);
                await this.auditStack(socket, `container.${action}`, `${stackName}/${instance.name}`);
                server.sendStackList();
                callbackResult({ ok: true }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        agentSocket.on("containerInstanceLogs", async (stackName: unknown, containerId: unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof containerId !== "string") {
                    throw new ValidationError("Stack name and container ID must be strings");
                }
                const stack = await Stack.getStack(server, stackName);
                callbackResult({
                    ok: true,
                    logs: await stack.getContainerInstanceLogs(containerId),
                }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        // Services status
        agentSocket.on("serviceStatusList", async (stackName : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(stackName) !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }

                const stack = await Stack.getStack(server, stackName);
                const { serviceStatusList, lastUpdated, lastStartedAt } = await stack.getServiceStatusList();
                callbackResult({
                    ok: true,
                    serviceStatusList: Object.fromEntries(serviceStatusList),
                    lastUpdated,
                    lastStartedAt,
                    lowPowerMode: isLowPower(),
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // Docker stats
        agentSocket.on("dockerStats", async (callback) => {
            try {
                checkLogin(socket);

                const dockerStats = Object.fromEntries(await server.getDockerStats());
                callbackResult({
                    ok: true,
                    dockerStats,
                }, callback);
                server.sendStackList();
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // getExternalNetworkList
        agentSocket.on("getDockerNetworkList", async (callback) => {
            try {
                checkLogin(socket);
                const dockerNetworkList = await server.getDockerNetworkList();
                callbackResult({
                    ok: true,
                    dockerNetworkList,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // ── Navigateur/éditeur de fichiers de volumes ──────────────────────

        agentSocket.on("volumeMounts", async (stackName : unknown, service : unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof service !== "string") {
                    throw new ValidationError("Stack and service must be strings");
                }
                const mounts = await getVolumeMounts(server, stackName, service);
                callbackResult({ ok: true,
                    mounts }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("volumeListDir", async (stackName : unknown, service : unknown, dirPath : unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof service !== "string" || typeof dirPath !== "string") {
                    throw new ValidationError("Invalid parameters");
                }
                const entries = await listDir(server, stackName, service, dirPath);
                callbackResult({ ok: true,
                    entries }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("volumeReadFile", async (stackName : unknown, service : unknown, filePath : unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof service !== "string" || typeof filePath !== "string") {
                    throw new ValidationError("Invalid parameters");
                }
                const content = await readFile(server, stackName, service, filePath);
                callbackResult({ ok: true,
                    content }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("volumeWriteFile", async (stackName : unknown, service : unknown, filePath : unknown, content : unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof service !== "string" || typeof filePath !== "string" || typeof content !== "string") {
                    throw new ValidationError("Invalid parameters");
                }
                await writeFile(server, stackName, service, filePath, content);
                await AuditLogger.getInstance().logFromSocket(socket, {
                    action: "volume.write",
                    category: "stack",
                    targetType: "volume-file",
                    target: `${stackName}/${service}:${filePath}`,
                    status: "success",
                });
                callbackResult({ ok: true,
                    msg: "Saved",
                    msgi18n: true }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("volumeCreate", async (stackName : unknown, service : unknown, dirPath : unknown, name : unknown, kind : unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof service !== "string" || typeof dirPath !== "string" || typeof name !== "string") {
                    throw new ValidationError("Invalid parameters");
                }
                const entryKind = kind === "dir" ? "dir" : "file";
                await createEntry(server, stackName, service, dirPath, name, entryKind);
                await AuditLogger.getInstance().logFromSocket(socket, {
                    action: "volume.create",
                    category: "stack",
                    targetType: "volume-file",
                    target: `${stackName}/${service}:${dirPath}/${name}`,
                    status: "success",
                });
                callbackResult({ ok: true,
                    msg: "Created",
                    msgi18n: true }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("volumeRename", async (stackName : unknown, service : unknown, targetPath : unknown, newName : unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof service !== "string" || typeof targetPath !== "string" || typeof newName !== "string") {
                    throw new ValidationError("Invalid parameters");
                }
                await renameEntry(server, stackName, service, targetPath, newName);
                await AuditLogger.getInstance().logFromSocket(socket, {
                    action: "volume.rename",
                    category: "stack",
                    targetType: "volume-file",
                    target: `${stackName}/${service}:${targetPath} → ${newName}`,
                    status: "success",
                });
                callbackResult({ ok: true,
                    msg: "Renamed",
                    msgi18n: true }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("volumeDelete", async (stackName : unknown, service : unknown, targetPath : unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof service !== "string" || typeof targetPath !== "string") {
                    throw new ValidationError("Invalid parameters");
                }
                await removeEntry(server, stackName, service, targetPath);
                await AuditLogger.getInstance().logFromSocket(socket, {
                    action: "volume.delete",
                    category: "stack",
                    targetType: "volume-file",
                    target: `${stackName}/${service}:${targetPath}`,
                    status: "success",
                });
                callbackResult({ ok: true,
                    msg: "Deleted",
                    msgi18n: true }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("volumeUpload", async (stackName : unknown, service : unknown, dirPath : unknown, name : unknown, base64 : unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string" || typeof service !== "string" || typeof dirPath !== "string" || typeof name !== "string" || typeof base64 !== "string") {
                    throw new ValidationError("Invalid parameters");
                }
                await uploadFile(server, stackName, service, dirPath, name, base64);
                await AuditLogger.getInstance().logFromSocket(socket, {
                    action: "volume.upload",
                    category: "stack",
                    targetType: "volume-file",
                    target: `${stackName}/${service}:${dirPath}/${name}`,
                    status: "success",
                });
                callbackResult({ ok: true,
                    msg: "Uploaded",
                    msgi18n: true }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        agentSocket.on("stackActionCommandPreview", async (stackName: unknown, callback) => {
            try {
                checkLogin(socket);
                if (typeof stackName !== "string") {
                    throw new ValidationError("Stack name must be a string");
                }
                const stack = await Stack.getStack(server, stackName);
                callbackResult({
                    ok: true,
                    ...stack.getActionCommandPreview(),
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });
    }

    async saveStack(server : DockgeServer, name : unknown, composeYAML : unknown, composeENV : unknown, isAdd : unknown, composeOverrideYAML : unknown = undefined) : Promise<Stack> {
        // Check types
        if (typeof(name) !== "string") {
            throw new ValidationError("Name must be a string");
        }
        if (typeof(composeYAML) !== "string") {
            throw new ValidationError("Compose YAML must be a string");
        }
        if (typeof(composeENV) !== "string") {
            throw new ValidationError("Compose ENV must be a string");
        }
        if (isAdd !== undefined && typeof(isAdd) !== "boolean") {
            throw new ValidationError("isAdd must be a boolean");
        }
        // Old clients send a string or omit the override argument altogether.
        let expectedOverride: string | undefined;
        if (composeOverrideYAML && typeof composeOverrideYAML === "object") {
            const draft = composeOverrideYAML as { activeOverride?: unknown;
                yaml?: unknown };
            if (isAdd || typeof draft.activeOverride !== "string" || typeof draft.yaml !== "string") {
                throw new ValidationError("Invalid Compose override draft");
            }
            expectedOverride = draft.activeOverride;
            composeOverrideYAML = draft.yaml;
        }
        if (composeOverrideYAML !== undefined && typeof(composeOverrideYAML) !== "string") {
            throw new ValidationError("Compose override YAML must be a string");
        }

        let stack: Stack;
        if (isAdd === true) {
            stack = new Stack(server, name, composeYAML, composeENV, false, composeOverrideYAML as string | undefined);
        } else {
            stack = await Stack.getStack(server, name);
            stack.setComposeContent(composeYAML, composeENV, composeOverrideYAML as string | undefined);
        }
        await stack.save(isAdd as boolean, expectedOverride);
        return stack;
    }

    private async auditStack(
        socket: DockgeSocket,
        action: string,
        stackName: string,
        status: "success" | "failure" = "success",
        message?: string | null,
        metadata?: unknown
    ) {
        await AuditLogger.getInstance().logFromSocket(socket, {
            action,
            category: "stack",
            targetType: "stack",
            target: stackName,
            status,
            message,
            metadata,
        });
    }

}
