/**
 * AutoPruneManager — purge planifiée des images Docker.
 *
 * Deux modes indépendants :
 *  - Orphelines (dangling)  : images sans tag, supprimées individuellement après protections.
 *  - Inutilisées (unused)   : images taguées sans conteneur, plus anciennes images
 *                             Enhanced tirées par digest après protection du rollback.
 *
 * Vérification au démarrage puis toutes les 15 minutes, selon lastRun + intervalHours.
 * Persistance : DATA_DIR/auto-prune-settings.json
 */

import path from "path";
import { workflowJournalPath } from "../update-workflow";
import { retainedPostUpdateImageIds, type ReleasedRollback } from "../post-update-cleanup";
import { isPendingPullProtected } from "./pending-image-pulls";
import * as fs from "node:fs";
import { execFile } from "../buffered-process";
import { promisify } from "util";
import { log } from "../log";
import { resolveDataDir } from "../data-dir";
import { DiscordNotifier } from "../notification/discord";
import { AppriseNotifier } from "../notification/apprise";
import { Settings } from "../settings";
import { cleanupNotification, imageCleanupCounts } from "../notification/cleanup";
import {
    dockerDaemonAvailable,
    finishDockerCleanup,
    isDockerBuildActive,
    tryStartDockerCleanup,
    withDockerCleanupLock,
} from "../docker-operation-state";
import { getSelfUpdateBlocker } from "../self-update/operation-guard";
import { tryReserveDockerUpdate } from "../self-update/operation-coordinator";
import { isSelfUpdateActive } from "../self-update/policy";
import type { SelfUpdateOperation } from "../self-update/types";
import { recordImagePruneReport } from "../image-prune-report";
import {
    imageIsUsed,
    ImageInventory as SharedImageInventory,
    inspectImagePresence,
    InspectedImage,
    isDanglingImageRow,
    listDockerImageIds,
    loadDockerImageInventory,
    normalizeImageId,
    sameImageId,
} from "../docker-image-inventory";

export { imageIsUsed, normalizeImageId, sameImageId } from "../docker-image-inventory";
export type { InspectedImage } from "../docker-image-inventory";

const execFileAsync = promisify(execFile);
const DATA_DIR = resolveDataDir();
const SETTINGS_PATH = path.join(DATA_DIR, "auto-prune-settings.json");
const SELF_UPDATE_DIR = path.join(DATA_DIR, "self-update");
const SELF_IMAGE_REPOSITORY = "ghcr.io/aerya/dockge-enhanced";
const SELF_IMAGE_GRACE_HOURS = 48;
const PRUNE_HEARTBEAT_MS = 15 * 60_000;
const DOCKER_STARTUP_RETRY_MS = 30_000;

function selfUpdateIsActive(): boolean {
    try {
        const status = JSON.parse(fs.readFileSync(path.join(SELF_UPDATE_DIR, "status.json"), "utf8")) as Pick<SelfUpdateOperation, "state">;
        return status.state !== "scheduled" && isSelfUpdateActive(status.state);
    } catch (error) {
        // An unreadable status must not authorize destructive image cleanup.
        return (error as NodeJS.ErrnoException).code !== "ENOENT";
    }
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AutoPruneSettings {
    // Mode orphelines (dangling)
    danglingEnabled: boolean;
    danglingIntervalHours: 24 | 48 | 168;
    lastDanglingRun?: string;
    lastDanglingResult?: string;

    // Mode inutilisées (unused tagged)
    unusedEnabled: boolean;
    unusedIntervalHours: 24 | 48 | 168;
    unusedExclusions: string[];  // repo:tag (ex: "nginx:latest")
    lastUnusedRun?: string;
    lastUnusedResult?: string;
    lastUnusedErrors?: string[];
    lastSelfImageRun?: string;
}

export interface PruneResult {
    removed: string[];
    skipped: string[];
    protected: string[];
    excluded: string[];
    tooRecent: string[];
    alreadyAbsent: string[];
    errors: string[];
    summary: string;
    examined: PruneImageDecision[];
}

export type PruneImageOutcome = "removed" | "used" | "active" | "rollback" | "recovery"
    | "tooRecent" | "excluded" | "alreadyAbsent" | "error";

/** A fresh safety check refused removal; this is an explained skip, not a Docker failure. */
export class ImageRemovalProtectedError extends Error {
    constructor(public readonly outcome: "used" | "active" | "rollback" | "recovery" | "excluded" | "tooRecent", message: string) {
        super(message);
    }
}

export function recordImageRemovalFailure(error: unknown, decision: PruneImageDecision, errors: string[]): void {
    decision.detail = dockerError(error);
    if (error instanceof ImageRemovalProtectedError) {
        decision.outcome = error.outcome;
    } else {
        decision.outcome = "error";
        errors.push(`${decision.id}: ${decision.detail}`);
    }
}

export interface PruneImageDecision {
    id: string;
    references: string[];
    outcome: PruneImageOutcome;
    detail?: string;
}

export type ImagePurgeState = "purgeable" | "used" | "active" | "rollback" | "recovery"
    | "tooRecent" | "excluded" | "error";

export interface ImagePurgeEvaluation {
    state: ImagePurgeState;
    detail?: string;
}

export interface ImagePurgeContext {
    usedImageIds: Set<string>;
    recoveryIds: Set<string>;
    rollbackIds: Set<string>;
    rollbackTags: Set<string>;
    exclusions: string[];
    inspected?: InspectedImage;
    minimumAgeHours?: number;
    pendingPullProtected?: boolean;
}

export function inspectedImageReferences(image: InspectedImage | undefined): string[] {
    return [ ...new Set([ ...(image?.RepoTags ?? []), ...(image?.RepoDigests ?? []) ]
        .map(reference => reference.trim())
        .filter(reference => reference && !reference.endsWith(":<none>"))) ];
}

export function evaluateImagePurgeState(group: ImageRowGroup, context: ImagePurgeContext): ImagePurgeEvaluation {
    const inspectedReferences = inspectedImageReferences(context.inspected);
    const references = [ ...group.references, ...untaggedRepositoryReferences(group), ...inspectedReferences ];
    const selfImage = group.rows.some(row => row.Repository === SELF_IMAGE_REPOSITORY);
    if (imageIsUsed(group.id, context.usedImageIds)) {
        return { state: selfImage ? "active" : "used" };
    }
    if (setHasImageId(context.recoveryIds, group.id)) {
        return { state: "recovery" };
    }
    if (setHasImageId(context.rollbackIds, group.id)
        || references.some(reference => context.rollbackTags.has(reference))) {
        return { state: "rollback" };
    }
    if (context.exclusions.some(value => sameImageId(value, group.id) || references.includes(value))) {
        return { state: "excluded" };
    }
    if (context.pendingPullProtected) {
        return { state: "tooRecent",
            detail: "Image protégée pendant 24 h après son téléchargement pour une mise à jour non vérifiée" };
    }
    const minimumAge = selfImage
        ? Math.max(SELF_IMAGE_GRACE_HOURS, context.minimumAgeHours ?? 0)
        : context.minimumAgeHours;
    if (minimumAge && !context.inspected) {
        return {
            state: "error",
            detail: "Date de création indisponible",
        };
    }
    if (!imageCreatedOldEnough(context.inspected?.Created, minimumAge)) {
        return { state: "tooRecent" };
    }
    return { state: "purgeable" };
}

export function summarizePruneDecisions(examined: PruneImageDecision[]): string {
    const count = (outcome: PruneImageOutcome) => examined.filter(item => item.outcome === outcome).length;
    return `${examined.length} examined: ${count("removed")} removed, ${count("used")} in use/protected, `
        + `${count("active")} active, ${count("rollback")} rollback, ${count("recovery")} recovery, `
        + `${count("tooRecent")} too recent, ${count("excluded")} excluded, `
        + `${count("alreadyAbsent")} already absent, ${count("error")} errors`;
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

const DEFAULTS: AutoPruneSettings = {
    danglingEnabled: false,
    danglingIntervalHours: 24,
    unusedEnabled: false,
    unusedIntervalHours: 168,
    unusedExclusions: [],
};

// ─── Helpers Docker ───────────────────────────────────────────────────────────

export function isPruneDue(lastRun: string | undefined, intervalHours: number, now = Date.now()): boolean {
    if (!lastRun) {
        return true;
    }
    const previous = new Date(lastRun).getTime();
    return !Number.isFinite(previous) || now >= previous + intervalHours * 3_600_000;
}

export function nextPruneRun(lastRun: string | undefined, intervalHours: number, now = Date.now()): string {
    const previous = lastRun ? Date.parse(lastRun) : NaN;
    return new Date(Number.isFinite(previous) ? previous + intervalHours * 3_600_000 : now).toISOString();
}

function setHasImageId(ids: Set<string>, candidate: string): boolean {
    return [ ...ids ].some(id => sameImageId(id, candidate));
}

export type AutoPruneTask = "dangling" | "unused";

export function dueAutoPruneTasks(settings: AutoPruneSettings, now = Date.now()): AutoPruneTask[] {
    const due: AutoPruneTask[] = [];
    if (settings.danglingEnabled && isPruneDue(settings.lastDanglingRun, settings.danglingIntervalHours, now)) {
        due.push("dangling");
    }
    if (settings.unusedEnabled && isPruneDue(settings.lastUnusedRun, settings.unusedIntervalHours, now)) {
        due.push("unused");
    }
    return due;
}

export async function executeDueAutoPruneTasks(
    settings: AutoPruneSettings,
    now: number,
    blockerReason: string | undefined,
    runner: (task: AutoPruneTask) => Promise<void>,
): Promise<{ executed: AutoPruneTask[];
    deferred: AutoPruneTask[] }> {
    const due = dueAutoPruneTasks(settings, now);
    if (blockerReason) {
        return { executed: [],
            deferred: due };
    }
    const executed: AutoPruneTask[] = [];
    for (const task of due) {
        await runner(task);
        executed.push(task);
    }
    return { executed,
        deferred: [] };
}

export function shouldPruneTaggedImage(image: Record<string, string>, protectedImageIds: Set<string>, exclusions: string[]): boolean {
    const repo = image["Repository"] ?? "";
    const tag = image["Tag"] ?? "";
    const id = image["ID"] ?? "";
    if (!repo || !tag || !id || repo === "<none>" || tag === "<none>") {
        return false;
    }
    if (repo.startsWith("dockge-rollback-")) {
        return false;
    }
    if (setHasImageId(protectedImageIds, id)) {
        return false;
    }
    return !exclusions.some(exclusion => exclusion === `${repo}:${tag}` || sameImageId(exclusion, id));
}

export function imageCreatedOldEnough(created: string | undefined, minimumAgeHours?: number, now = Date.now()): boolean {
    if (!minimumAgeHours) {
        return true;
    }
    const timestamp = Date.parse(created ?? "");
    return Number.isFinite(timestamp) && now - timestamp >= minimumAgeHours * 3_600_000;
}

export function selfImageCreatedOldEnough(created: string | undefined, minimumAgeHours?: number, now = Date.now()): boolean {
    return imageCreatedOldEnough(
        created,
        Math.max(SELF_IMAGE_GRACE_HOURS, minimumAgeHours ?? 0),
        now,
    );
}

export interface ImageRowGroup {
    id: string;
    rows: Record<string, string>[];
    references: string[];
}

export function groupImageRowsById(rows: Record<string, string>[]): ImageRowGroup[] {
    const groups = new Map<string, ImageRowGroup>();
    for (const row of rows) {
        const id = normalizeImageId(row["ID"] ?? "");
        if (!/^sha256:[a-f0-9]{64}$/.test(id)) {
            continue;
        }
        const group = groups.get(id) ?? {
            id,
            rows: [],
            references: [],
        };
        group.rows.push(row);
        const repo = row["Repository"] ?? "";
        const tag = row["Tag"] ?? "";
        if (repo && tag && repo !== "<none>" && tag !== "<none>") {
            const reference = `${repo}:${tag}`;
            if (!group.references.includes(reference)) {
                group.references.push(reference);
            }
        }
        groups.set(id, group);
    }
    return [ ...groups.values() ];
}

export function untaggedRepositoryReferences(group: ImageRowGroup): string[] {
    const references: string[] = [];
    for (const row of group.rows) {
        const repo = row["Repository"] ?? "";
        const tag = row["Tag"] ?? "";
        if (!repo || repo === "<none>" || tag !== "<none>") {
            continue;
        }
        const reference = `${repo}:<none>`;
        if (!references.includes(reference)) {
            references.push(reference);
        }
    }
    return references;
}

export function isSelfImageCleanupCandidate(group: ImageRowGroup): boolean {
    return group.references.length === 0
        && group.rows.some(row => row.Repository === SELF_IMAGE_REPOSITORY && row.Tag === "<none>");
}

export function selfUntaggedCandidateIds(
    rows: Record<string, string>[],
    protectedImageIds: Set<string>,
): string[] {
    return [ ...new Set(rows
        .filter(row => row["Repository"] === SELF_IMAGE_REPOSITORY && row["Tag"] === "<none>")
        .map(row => normalizeImageId(row["ID"] ?? ""))
        .filter(id => /^sha256:[a-f0-9]{64}$/.test(id))) ]
        .filter(id => !setHasImageId(protectedImageIds, id));
}

export function isObsoleteSelfImage(image: InspectedImage, protectedImageIds: Set<string>): boolean {
    if (!/^sha256:[a-f0-9]{64}$/i.test(image.Id) || setHasImageId(protectedImageIds, image.Id)) {
        return false;
    }
    const tags = (image.RepoTags ?? []).filter(tag => tag && !tag.endsWith(":<none>"));
    const digests = image.RepoDigests ?? [];
    return tags.length === 0
        && digests.length > 0
        && digests.every(ref => ref.startsWith(`${SELF_IMAGE_REPOSITORY}@sha256:`));
}

export function recoveryImageIds(stateDir = SELF_UPDATE_DIR): Set<string> {
    const ids = new Set<string>();
    try {
        const recoveryDir = path.join(stateDir, "recovery");
        for (const name of fs.readdirSync(recoveryDir).filter(file => /^[a-f0-9]{32}\.json$/.test(file))) {
            try {
                const snapshot = JSON.parse(fs.readFileSync(path.join(recoveryDir, name), "utf8")) as { previousImageId?: string };
                if (snapshot.previousImageId && /^sha256:[a-f0-9]{64}$/i.test(snapshot.previousImageId)) {
                    ids.add(normalizeImageId(snapshot.previousImageId));
                }
            } catch { /* Un snapshot corrompu ne doit pas masquer les autres. */ }
        }
    } catch {
        // Aucun snapshot de récupération disponible.
    }
    return ids;
}

interface RecoveryEntry {
    key?: string;
    oldImageId?: string;
    workflowRecovery?: boolean;
    workflowOperation?: string;
    workingDir?: string;
    composePath?: string;
    expiresAt?: string;
}

/** A failed or interrupted maintenance operation can outlive normal retention. */
export function pendingWorkflowRecovery(entry: RecoveryEntry, dataDir: string): boolean {
    if (!entry.workflowRecovery) {
        return false;
    }
    const directory = entry.workingDir ?? (entry.composePath ? path.dirname(entry.composePath) : undefined);
    if (!directory) {
        return true;
    }
    const filename = workflowJournalPath(dataDir, directory);
    try {
        const journal = JSON.parse(fs.readFileSync(filename, "utf8"));
        return journal.state !== "completed" &&
            (!entry.workflowOperation || !journal.operation || entry.workflowOperation === journal.operation);
    } catch (error) {
        // Only deliberate removal after recovery releases an unfinished journal.
        return (error as NodeJS.ErrnoException).code !== "ENOENT";
    }
}

function isRollbackRetentionActive(entry: RecoveryEntry, dataDir: string, now: number, released?: ReleasedRollback): boolean {
    return ((!released || entry.key !== released.key) && Date.parse(entry.expiresAt ?? "") > now)
        || pendingWorkflowRecovery(entry, dataDir);
}

export function activeRollbackImageIds(dataDir = DATA_DIR, now = Date.now(), released?: ReleasedRollback): Set<string> {
    const ids = new Set<string>(retainedPostUpdateImageIds(dataDir, now, released).map(normalizeImageId));
    try {
        const entries = JSON.parse(fs.readFileSync(path.join(dataDir, "rollback-registry.json"), "utf8")) as Array<{
            key?: string;
            oldImageId?: string;
            expiresAt?: string;
        }>;
        for (const entry of entries) {
            if (isRollbackRetentionActive(entry, dataDir, now, released)
                && /^sha256:[a-f0-9]{64}$/i.test(entry.oldImageId ?? "")) {
                ids.add(normalizeImageId(entry.oldImageId!));
            }
        }
    } catch {
        // Aucun registre de rollback utilisable : les tags restent une protection indépendante.
    }
    return ids;
}

export function rollbackTagFromKey(key: string): string {
    const safe = key.toLowerCase().replace(/[^a-z0-9._-]/g, "-").slice(0, 80);
    return `dockge-rollback-${safe}:keep`;
}

export function activeRollbackTags(dataDir = DATA_DIR, now = Date.now(), released?: ReleasedRollback): Set<string> {
    const tags = new Set<string>();
    try {
        const entries = JSON.parse(fs.readFileSync(path.join(dataDir, "rollback-registry.json"), "utf8")) as Array<{
            key?: string;
            expiresAt?: string;
        }>;
        if (!Array.isArray(entries)) {
            return tags;
        }
        for (const entry of entries) {
            if (entry.key && isRollbackRetentionActive(entry, dataDir, now, released)) {
                tags.add(rollbackTagFromKey(entry.key));
            }
        }
    } catch { /* Aucun registre valide. */ }
    return tags;
}

/** Retire les tags keep expirés ou orphelins sous le verrou de nettoyage du watcher. */
export async function reconcileRollbackKeepTags(dataDir = DATA_DIR, now = Date.now()): Promise<string[]> {
    const activeTags = activeRollbackTags(dataDir, now);
    const { stdout } = await execFileAsync("docker", [ "images", "-a", "--no-trunc", "--format", "{{json .}}" ], {
        maxBuffer: 20 * 1024 * 1024,
    });
    const rows = stdout.trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as Record<string, string>);
    const groups = groupImageRowsById(rows);
    const removed: string[] = [];
    for (const group of groups) {
        for (const tag of group.references.filter(ref => ref.startsWith("dockge-rollback-") && ref.endsWith(":keep") && !activeTags.has(ref))) {
            // Expiring rollback tags is NOT permission to delete the physical image,
            // including when several expired keep tags were its last references.
            await execFileAsync("docker", [ "tag", group.id, `dockge-retained-${group.id.slice(7)}:keep` ]);
            try {
                await execFileAsync("docker", [ "rmi", tag ]);
                removed.push(tag);
            } catch (error) {
                if (!isMissingDockerImageError(error)) {
                    throw error;
                }
                removed.push(tag);
            }
        }
    }
    return removed;
}

export function protectedImageIds(
    imageRows: Record<string, string>[],
    usedImageIds: Set<string>,
    stateDir = SELF_UPDATE_DIR,
): Set<string> {
    const protectedIds = new Set([ ...usedImageIds ].map(normalizeImageId));
    const activeTags = activeRollbackTags(path.dirname(stateDir));
    for (const image of imageRows) {
        if (activeTags.has(`${image["Repository"]}:${image["Tag"]}`)) {
            protectedIds.add(normalizeImageId(image["ID"] ?? ""));
        }
    }
    for (const id of recoveryImageIds(stateDir)) {
        protectedIds.add(id);
    }
    for (const id of activeRollbackImageIds(path.dirname(stateDir))) {
        protectedIds.add(id);
    }
    return protectedIds;
}

function dockerError(error: unknown): string {
    if (typeof error === "object" && error !== null) {
        const detail = error as {
            stderr?: string;
            message?: string;
        };
        return (detail.stderr || detail.message || "Erreur").trim().split("\n")[0];
    }
    return String(error);
}

export function isMissingDockerImageError(error: unknown): boolean {
    return /\bno such image\b/i.test(dockerError(error));
}

export function selfUpdateProtectedImages(
    usedImageIds: Set<string>,
    inspectedImages: InspectedImage[] = [],
    stateDir = SELF_UPDATE_DIR,
    now = Date.now(),
): Set<string> | null {
    try {
        const status = JSON.parse(fs.readFileSync(path.join(stateDir, "status.json"), "utf8")) as {
            state?: string;
            finishedAt?: string;
            targetImage?: string;
        };
        const finished = Date.parse(status.finishedAt ?? "");
        if (status.state !== "succeeded" || !Number.isFinite(finished) || finished > now) {
            return null;
        }
        const targetDigest = status.targetImage?.match(/^ghcr\.io\/aerya\/dockge-enhanced@(sha256:[a-f0-9]{64})$/i)?.[1]?.toLowerCase();
        const currentMatchesTarget = inspectedImages.some(image =>
            setHasImageId(usedImageIds, image.Id)
            && (image.RepoDigests ?? []).some(ref => ref.toLowerCase() === `${SELF_IMAGE_REPOSITORY}@${targetDigest}`));
        if (!targetDigest || !currentMatchesTarget) {
            return null;
        }
        const recoveryIds = recoveryImageIds(stateDir);
        if (recoveryIds.size === 0) {
            return null;
        }
        const protectedIds = new Set([ ...usedImageIds ].map(normalizeImageId));
        recoveryIds.forEach(id => protectedIds.add(id));
        return protectedIds;
    } catch {
        return null;
    }
}

export interface ImageInventory extends SharedImageInventory {
    protectedImageIds: Set<string>;
}

// ─── Manager ──────────────────────────────────────────────────────────────────

export class AutoPruneManager {
    private static _instance: AutoPruneManager;
    private settings: AutoPruneSettings = { ...DEFAULTS };
    private heartbeatTimer: NodeJS.Timeout | null = null;
    private startupTimer: NodeJS.Timeout | null = null;
    private heartbeatRunning = false;
    private schedulingSuspended = false;

    static getInstance(): AutoPruneManager {
        if (!AutoPruneManager._instance) {
            AutoPruneManager._instance = new AutoPruneManager();
        }
        return AutoPruneManager._instance;
    }

    // ── Démarrage ─────────────────────────────────────────────────────────────

    async startIfEnabled(): Promise<void> {
        this.loadSettings();
        this.reschedule();
    }

    // ── Persistance ───────────────────────────────────────────────────────────

    private loadSettings(): void {
        try {
            const raw = fs.readFileSync(SETTINGS_PATH, "utf-8");
            this.settings = {
                ...DEFAULTS,
                ...JSON.parse(raw),
            };
        } catch {
            this.settings = { ...DEFAULTS };
        }
    }

    private saveSettings(): void {
        try {
            fs.mkdirSync(DATA_DIR, { recursive: true });
            fs.writeFileSync(SETTINGS_PATH, JSON.stringify(this.settings, null, 2), "utf-8");
        } catch (e) {
            log.error("AutoPruneManager", "Unable to save settings: " + e);
        }
    }

    // ── Scheduling ────────────────────────────────────────────────────────────

    private reschedule(): void {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
        }
        if (this.startupTimer) {
            clearTimeout(this.startupTimer);
        }
        this.heartbeatTimer = null;
        this.startupTimer = null;
        // Unified cleanup suspends only the legacy general schedules.
        // Enhanced image maintenance must keep its own heartbeat.
        this.scheduleStartupCheck();
        this.heartbeatTimer = setInterval(() => this.heartbeat().catch(error => {
            log.error("AutoPruneManager", `Heartbeat : ${String(error)}`);
        }), PRUNE_HEARTBEAT_MS);
        this.heartbeatTimer.unref?.();
        log.info("AutoPruneManager", "Schedules checked at startup and every 15 minutes");
    }

    private scheduleStartupCheck(delay = 5_000): void {
        this.startupTimer = setTimeout(async () => {
            if (!await dockerDaemonAvailable()) {
                log.info("AutoPruneManager", "Docker unavailable, retrying initial check in 30 seconds");
                this.scheduleStartupCheck(DOCKER_STARTUP_RETRY_MS);
                return;
            }
            await this.heartbeat(Date.now(), true).catch(error => {
                log.warn("AutoPruneManager", `Initial check deferred : ${String(error)}`);
                this.scheduleStartupCheck(DOCKER_STARTUP_RETRY_MS);
            });
        }, delay);
        this.startupTimer.unref?.();
    }

    async heartbeat(now = Date.now(), dockerReady = false): Promise<void> {
        const selfImageDue = isPruneDue(this.settings.lastSelfImageRun, 24, now);
        if (this.heartbeatRunning
            || ((this.schedulingSuspended || dueAutoPruneTasks(this.settings, now).length === 0) && !selfImageDue)) {
            return;
        }
        if (!dockerReady && !await dockerDaemonAvailable()) {
            return;
        }
        if (!tryStartDockerCleanup()) {
            return;
        }
        const reservation = tryReserveDockerUpdate("image-update");
        if (!reservation) {
            finishDockerCleanup();
            return;
        }
        this.heartbeatRunning = true;
        try {
            if (selfUpdateIsActive()) {
                return;
            }
            const blocker = isDockerBuildActive()
                ? "un build Docker est en cours"
                : (await getSelfUpdateBlocker({ ownsImageReservation: true }))?.message;
            if (!this.schedulingSuspended) {
                await executeDueAutoPruneTasks(this.settings, now, blocker, async task => {
                    if (task === "dangling") {
                        await this.runDanglingPrune(true, undefined, [], true, "automatic");
                    } else {
                        await this.runUnusedPrune(true, undefined, [], true, "automatic");
                    }
                });
            }
            if (selfImageDue && !blocker) {
                // This is deliberately independent of the user's general image
                // auto-prune setting: it only handles old Enhanced digest images.
                let status: { state?: string } = {};
                try {
                    status = JSON.parse(fs.readFileSync(path.join(SELF_UPDATE_DIR, "status.json"), "utf8")) as { state?: string };
                } catch { /* No successful self-update to maintain yet. */ }
                if (status.state === "succeeded") {
                    const { DockerCleanupManager } = await import("../docker-prune-service");
                    const exclusions = DockerCleanupManager.getInstance().getSettings().exclusions.images ?? [];
                    const result = await this.runUnusedPrune(false, SELF_IMAGE_GRACE_HOURS, exclusions, true, "automatic", false, true);
                    if (result.errors.length === 0) {
                        this.settings.lastSelfImageRun = new Date(now).toISOString();
                        this.saveSettings();
                    }
                }
            }
        } finally {
            this.heartbeatRunning = false;
            reservation.release();
            finishDockerCleanup();
        }
    }

    // ── Purge orphelines (dangling) ───────────────────────────────────────────

    async loadImageInventory(inspectImages = true): Promise<ImageInventory> {
        const inventory = await loadDockerImageInventory({ inspectImages });
        return {
            ...inventory,
            protectedImageIds: protectedImageIds(inventory.rows, inventory.usedImageIds),
        };
    }

    async assertImageRemovalAllowed(target: string, released?: ReleasedRollback): Promise<InspectedImage | null> {
        let inspected: InspectedImage;
        try {
            const { stdout } = await execFileAsync("docker", [ "image", "inspect", target ], {
                maxBuffer: 20 * 1024 * 1024,
            });
            const images = JSON.parse(stdout || "[]") as InspectedImage[];
            if (!images[0]) {
                return null;
            }
            inspected = images[0];
        } catch (error) {
            if (isMissingDockerImageError(error)) {
                return null;
            }
            throw error;
        }

        const imageId = normalizeImageId(inspected.Id);
        if (isPendingPullProtected(imageId, inspectedImageReferences(inspected))) {
            throw new ImageRemovalProtectedError("tooRecent", "Image protégée pendant 24 h après son téléchargement pour une mise à jour non vérifiée");
        }
        const { stdout: containerIds } = await execFileAsync("docker", [
            "ps", "-aq", "--filter", `ancestor=${imageId}`,
        ], { maxBuffer: 20 * 1024 * 1024 });
        if (containerIds.trim()) {
            const active = inspectedImageReferences(inspected).some(reference => reference.startsWith(`${SELF_IMAGE_REPOSITORY}:`) || reference.startsWith(`${SELF_IMAGE_REPOSITORY}@`));
            throw new ImageRemovalProtectedError(active ? "active" : "used", "Cette image est utilisée par un conteneur");
        }

        const release = released && sameImageId(released.imageId, imageId) ? released : undefined;
        if ((inspected.RepoTags ?? []).some(tag => activeRollbackTags(DATA_DIR, Date.now(), release).has(tag))) {
            throw new ImageRemovalProtectedError("rollback", "Cette image est protégée pour un rollback");
        }

        if (setHasImageId(activeRollbackImageIds(DATA_DIR, Date.now(), release), imageId)) {
            throw new ImageRemovalProtectedError("rollback", "Cette image est protégée pour un rollback");
        }

        if (setHasImageId(recoveryImageIds(), imageId)) {
            throw new ImageRemovalProtectedError("recovery", "Cette image est protégée pour une récupération");
        }
        return inspected;
    }

    /**
     * Point de passage unique pour toute suppression d'image déclenchée par
     * Ressources Docker / auto-prune / nettoyage unifié.
     *
     * La protection est revalidée immédiatement avant `docker rmi`, mais de
     * façon ciblée sur l'image concernée : conteneurs, tag rollback et recovery.
     * Une purge en lot ne recharge donc plus tout l'inventaire Docker avant
     * chaque suppression.
     */
    async removeImageSafely(target: string, force = false): Promise<boolean> {
        try {
            await this.assertImageRemovalAllowed(target);
            await execFileAsync("docker", [ "rmi", ...(force ? [ "--force" ] : []), target ]);
            const postcondition = await inspectImagePresence(target);
            if (postcondition.status === "present") {
                throw new Error("Image encore présente après la purge");
            }
            if (postcondition.status === "error") {
                throw new Error(`Vérification après suppression impossible : ${postcondition.error}`);
            }
            return true;
        } catch (error) {
            if (isMissingDockerImageError(error)) {
                const postcondition = await inspectImagePresence(target);
                if (postcondition.status === "absent") {
                    return false;
                }
                if (postcondition.status === "present") {
                    throw new Error("Docker annonce l’image absente mais elle est encore présente", { cause: error });
                }
                throw new Error(`Vérification de l’absence impossible : ${postcondition.error}`, { cause: error });
            }
            throw error;
        }
    }

    /**
     * Supprime une image physique à partir des références réellement renvoyées
     * par `docker image inspect`. Les valeurs Repository/Tag du listing restent
     * réservées à l'affichage et ne sont jamais supposées supprimables.
     */
    async removePhysicalImageSafely(
        initial: InspectedImage,
        displayReferences: string[] = [],
        exclusions: string[] = [],
        released?: ReleasedRollback,
    ): Promise<boolean> {
        const imageId = normalizeImageId(initial.Id);
        if (!/^sha256:[a-f0-9]{64}$/.test(imageId)) {
            throw new Error(`Image ID invalide : ${initial.Id}`);
        }

        let current = initial;
        const attempted = new Set<string>();
        while (true) {
            const currentReferences = inspectedImageReferences(current);
            if (exclusions.some(exclusion => sameImageId(exclusion, imageId)
                || displayReferences.includes(exclusion) || currentReferences.includes(exclusion))) {
                throw new ImageRemovalProtectedError("excluded", "Cette image est exclue de la purge");
            }
            const target = currentReferences.find(reference => !attempted.has(reference));
            if (!target) {
                const allowed = await this.assertImageRemovalAllowed(imageId, released);
                if (!allowed) {
                    return false;
                }
                const freshReferences = inspectedImageReferences(allowed);
                if (exclusions.some(exclusion => sameImageId(exclusion, imageId)
                    || displayReferences.includes(exclusion) || freshReferences.includes(exclusion))) {
                    throw new ImageRemovalProtectedError("excluded", "Cette image est exclue de la purge");
                }
                if (freshReferences.some(reference => !attempted.has(reference))) {
                    current = allowed;
                    continue;
                }
                let reportedMissing = false;
                try {
                    await execFileAsync("docker", [ "rmi", imageId ]);
                } catch (error) {
                    if (!isMissingDockerImageError(error)) {
                        throw error;
                    }
                    reportedMissing = true;
                }
                const postcondition = await inspectImagePresence(imageId);
                if (postcondition.status === "absent") {
                    return !reportedMissing;
                }
                if (postcondition.status === "present") {
                    throw new Error("Image encore présente après la suppression par Image ID");
                }
                throw new Error(`Vérification après suppression impossible : ${postcondition.error}`);
            }

            attempted.add(target);
            const targetPresence = await inspectImagePresence(target);
            if (targetPresence.status === "error") {
                throw new Error(`Vérification de la référence ${target} impossible : ${targetPresence.error}`);
            }
            if (targetPresence.status === "absent") {
                continue;
            }
            if (!sameImageId(targetPresence.image.Id, imageId)) {
                throw new Error(`La référence ${target} ne correspond plus à l’image ${imageId}`);
            }
            const allowed = await this.assertImageRemovalAllowed(imageId, released);
            if (!allowed) {
                return false;
            }
            let reportedMissing = false;
            try {
                await execFileAsync("docker", [ "rmi", target ]);
            } catch (error) {
                if (!isMissingDockerImageError(error)) {
                    throw error;
                }
                reportedMissing = true;
            }
            const postcondition = await inspectImagePresence(imageId);
            if (postcondition.status === "absent") {
                return !reportedMissing;
            }
            if (postcondition.status === "error") {
                throw new Error(`Vérification après suppression impossible : ${postcondition.error}`);
            }
            current = postcondition.image;
        }
    }

    private async reconcileFinalImageState(
        examined: PruneImageDecision[],
        removed: string[],
        alreadyAbsent: string[],
        errors: string[],
    ): Promise<void> {
        const finalIds = await listDockerImageIds();
        for (const decision of examined) {
            if (![ "removed", "alreadyAbsent" ].includes(decision.outcome)
                || !setHasImageId(finalIds, decision.id)) {
                continue;
            }
            const previous = decision.outcome;
            decision.outcome = "error";
            decision.detail = `Image encore présente après la purge (résultat précédent : ${previous})`;
            errors.push(`${decision.id}: ${decision.detail}`);
            for (const collection of [ removed, alreadyAbsent ]) {
                for (let index = collection.length - 1; index >= 0; index--) {
                    if (collection[index] === decision.id
                        || decision.references.includes(collection[index])
                        || collection[index] === decision.references.join(", ")) {
                        collection.splice(index, 1);
                    }
                }
            }
        }
    }

    async getImagePurgeStates(inventory?: ImageInventory): Promise<Map<string, ImagePurgeEvaluation>> {
        const source = inventory ?? await this.loadImageInventory(false);
        const recoveryIds = recoveryImageIds();
        const rollbackIds = activeRollbackImageIds();
        const rollbackTags = activeRollbackTags();
        const exclusions = this.settings.unusedExclusions;
        const states = new Map<string, ImagePurgeEvaluation>();
        for (const group of groupImageRowsById(source.rows)) {
            let inspected = source.inspectedById.get(group.id);
            const selfImage = group.rows.some(row => row.Repository === SELF_IMAGE_REPOSITORY);
            if (selfImage && !inspected) {
                const presence = await inspectImagePresence(group.id);
                if (presence.status === "present") {
                    inspected = presence.image;
                } else if (presence.status === "error") {
                    states.set(group.id, {
                        state: "error",
                        detail: presence.error,
                    });
                    continue;
                }
            }
            states.set(group.id, evaluateImagePurgeState(group, {
                usedImageIds: source.usedImageIds,
                pendingPullProtected: isPendingPullProtected(group.id, [ ...group.references, ...inspectedImageReferences(inspected) ]),
                recoveryIds,
                rollbackIds,
                rollbackTags,
                exclusions,
                inspected,
                minimumAgeHours: selfImage ? SELF_IMAGE_GRACE_HOURS : undefined,
            }));
        }
        return states;
    }

    async runDanglingPrune(notify = true, minimumAgeHours?: number, exclusions: string[] = [], lockAlreadyHeld = false,
        origin: "manual" | "automatic" = "manual", record = true): Promise<PruneResult> {
        if (!lockAlreadyHeld) {
            return withDockerCleanupLock(() => this.runDanglingPrune(notify, minimumAgeHours, exclusions, true, origin, record));
        }
        const removed: string[] = [];
        const skipped: string[] = [];
        const protectedImages: string[] = [];
        const excluded: string[] = [];
        const tooRecent: string[] = [];
        const alreadyAbsent: string[] = [];
        const errors: string[] = [];
        const examined: PruneImageDecision[] = [];
        try {
            const inventory = await this.loadImageInventory();
            for (const row of inventory.rows.filter(isDanglingImageRow)) {
                if (!/^sha256:[a-f0-9]{64}$/.test(normalizeImageId(row.ID ?? ""))) {
                    const id = row.ID ?? "<ID manquant>";
                    examined.push({ id,
                        references: [ "<none>:<none>" ],
                        outcome: "error",
                        detail: "Image ID invalide" });
                    errors.push(`${id}: Image ID invalide`);
                }
            }
            const candidates = [ ...new Set(inventory.rows
                .filter(isDanglingImageRow)
                .map(row => normalizeImageId(row["ID"] ?? ""))
                .filter(id => /^sha256:[a-f0-9]{64}$/.test(id))) ];
            for (const id of candidates) {
                let image = inventory.inspectedById.get(id);
                const decision: PruneImageDecision = { id,
                    references: [ "<none>:<none>" ],
                    outcome: "error" };
                examined.push(decision);
                if (!image) {
                    const presence = await inspectImagePresence(id);
                    if (presence.status === "absent") {
                        decision.outcome = "alreadyAbsent";
                        alreadyAbsent.push(id);
                        skipped.push(id);
                        continue;
                    }
                    if (presence.status === "error") {
                        decision.detail = presence.error;
                        errors.push(`${id}: ${presence.error}`);
                        skipped.push(id);
                        continue;
                    }
                    image = presence.image;
                }
                if (setHasImageId(inventory.protectedImageIds, id)) {
                    decision.outcome = imageIsUsed(id, inventory.usedImageIds) ? "used"
                        : setHasImageId(recoveryImageIds(), id) ? "recovery" : "rollback";
                    protectedImages.push(id);
                    skipped.push(id);
                    continue;
                }
                if (exclusions.some(exclusion => sameImageId(exclusion, id))) {
                    decision.outcome = "excluded";
                    excluded.push(id);
                    skipped.push(id);
                    continue;
                }
                if (isPendingPullProtected(id, inspectedImageReferences(image)) || !imageCreatedOldEnough(image?.Created, minimumAgeHours)) {
                    decision.outcome = "tooRecent";
                    tooRecent.push(id);
                    skipped.push(id);
                    continue;
                }
                try {
                    if (await this.removeImageSafely(id)) {
                        decision.outcome = "removed";
                        removed.push(id);
                    } else {
                        decision.outcome = "alreadyAbsent";
                        alreadyAbsent.push(id);
                        skipped.push(id);
                    }
                } catch (error) {
                    recordImageRemovalFailure(error, decision, errors);
                    if (decision.outcome === "excluded") {
                        excluded.push(id);
                    } else if (decision.outcome !== "error") {
                        protectedImages.push(id);
                    }
                    skipped.push(id);
                }
            }
            await this.reconcileFinalImageState(examined, removed, alreadyAbsent, errors);
        } catch (error) {
            errors.push(dockerError(error));
        }
        const summary = summarizePruneDecisions(examined);
        if (origin === "automatic") {
            if (errors.length === 0) {
                this.settings.lastDanglingRun = new Date().toISOString();
            }
            this.settings.lastDanglingResult = summary;
            this.saveSettings();
        }
        if (record) {
            recordImagePruneReport(origin, "dangling", examined, errors);
        }
        log.info("AutoPruneManager", `Orphelines : ${summary}`);
        if (notify) {
            await this.notifyPrune("dangling", examined, errors, origin);
        }
        return { removed,
            skipped,
            protected: protectedImages,
            excluded,
            tooRecent,
            alreadyAbsent,
            errors,
            summary,
            examined };
    }

    // ── Purge inutilisées (unused tagged) ────────────────────────────────────

    async runUnusedPrune(notify = true, minimumAgeHours?: number, additionalExclusions: string[] = [], lockAlreadyHeld = false,
        origin: "manual" | "automatic" = "manual", record = true, selfOnly = false): Promise<PruneResult> {
        if (!lockAlreadyHeld) {
            return withDockerCleanupLock(() => this.runUnusedPrune(notify, minimumAgeHours, additionalExclusions, true, origin, record, selfOnly));
        }
        const removed: string[] = [];
        const skipped: string[] = [];
        const protectedImages: string[] = [];
        const excluded: string[] = [];
        const tooRecent: string[] = [];
        const alreadyAbsent: string[] = [];
        const errors: string[] = [];
        const examined: PruneImageDecision[] = [];

        try {
            const inventory = await this.loadImageInventory();
            const exclusions = [ ...new Set([ ...this.settings.unusedExclusions, ...additionalExclusions ]) ];
            for (const row of inventory.rows) {
                if (selfOnly && row.Repository !== SELF_IMAGE_REPOSITORY) {
                    continue;
                }
                if (!isDanglingImageRow(row) && !/^sha256:[a-f0-9]{64}$/.test(normalizeImageId(row.ID ?? ""))) {
                    const id = row.ID ?? "<ID manquant>";
                    examined.push({ id,
                        references: [ `${row.Repository ?? "<none>"}:${row.Tag ?? "<none>"}` ],
                        outcome: "error",
                        detail: "Image ID invalide" });
                    errors.push(`${id}: Image ID invalide`);
                }
            }
            const recoveryIds = recoveryImageIds();
            const rollbackIds = activeRollbackImageIds();
            const rollbackTags = activeRollbackTags();
            for (const group of groupImageRowsById(inventory.rows)) {
                if (selfOnly && !isSelfImageCleanupCandidate(group)) {
                    continue;
                }
                const untagged = untaggedRepositoryReferences(group);
                if (group.references.length === 0 && untagged.length === 0) {
                    continue;
                } // mode dangling
                const references = [ ...group.references, ...untagged ];
                const displayName = references.join(", ");
                const decision: PruneImageDecision = { id: group.id,
                    references,
                    outcome: "error" };
                examined.push(decision);
                let inspected = inventory.inspectedById.get(group.id);
                if (!inspected) {
                    const presence = await inspectImagePresence(group.id);
                    if (presence.status === "absent") {
                        decision.outcome = "alreadyAbsent";
                        alreadyAbsent.push(displayName);
                        skipped.push(displayName);
                        continue;
                    }
                    if (presence.status === "error") {
                        decision.detail = presence.error;
                        errors.push(`${group.id}: ${presence.error}`);
                        skipped.push(displayName);
                        continue;
                    }
                    inspected = presence.image;
                }
                const evaluation = evaluateImagePurgeState(group, {
                    usedImageIds: inventory.usedImageIds,
                    pendingPullProtected: isPendingPullProtected(group.id, [ ...group.references, ...inspectedImageReferences(inspected) ]),
                    recoveryIds,
                    rollbackIds,
                    rollbackTags,
                    exclusions,
                    inspected,
                    minimumAgeHours,
                });
                decision.outcome = evaluation.state === "purgeable" ? "error" : evaluation.state;
                decision.detail = evaluation.detail;
                if (evaluation.state === "excluded") {
                    excluded.push(displayName);
                } else if (evaluation.state === "tooRecent") {
                    tooRecent.push(displayName);
                } else if (evaluation.state === "purgeable") {
                    try {
                        const deleted = await this.removePhysicalImageSafely(inspected, references, exclusions);
                        decision.outcome = deleted ? "removed" : "alreadyAbsent";
                        (deleted ? removed : alreadyAbsent).push(displayName);
                    } catch (error) {
                        recordImageRemovalFailure(error, decision, errors);
                        if (decision.outcome === "excluded") {
                            excluded.push(displayName);
                        }
                    }
                }
                if ([ "active", "used", "rollback", "recovery" ].includes(decision.outcome)) {
                    protectedImages.push(displayName);
                }
                if (decision.outcome !== "removed") {
                    skipped.push(displayName);
                }
            }
            await this.reconcileFinalImageState(examined, removed, alreadyAbsent, errors);
        } catch (e: unknown) {
            errors.push(dockerError(e));
        }

        const summary = summarizePruneDecisions(examined);

        if (origin === "automatic" && !selfOnly) {
            if (errors.length === 0) {
                this.settings.lastUnusedRun = new Date().toISOString();
            }
            this.settings.lastUnusedResult = summary;
            this.settings.lastUnusedErrors = errors;
            this.saveSettings();
        }
        if (record) {
            recordImagePruneReport(origin, "unused", examined, errors);
        }
        log.info("AutoPruneManager", `Unused : ${summary}`);
        if (notify) {
            await this.notifyPrune("unused", examined, errors, origin);
        }
        return {
            removed,
            skipped,
            protected: protectedImages,
            excluded,
            tooRecent,
            alreadyAbsent,
            errors,
            summary,
            examined,
        };
    }

    private async notifyPrune(kind: "dangling" | "unused", examined: PruneImageDecision[], errors: string[], origin: "manual" | "automatic"): Promise<void> {
        try {
            const settings = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "watcher-settings.json"), "utf8")) as {
                discordWebhooks?: string[];
                appriseServerUrl?: string;
                appriseUrls?: string[];
            };
            const type = errors.length ? "failure" : "success";
            const notification = cleanupNotification({ event: errors.length ? "partial" : "completed",
                automatic: origin === "automatic",
                hostname: String(await Settings.get("primaryHostname") || ""),
                language: String(await Settings.get("uiLocale") || "en"),
                categories: [ "images" ],
                summaries: { images: { imagePasses: [{ kind,
                    counts: imageCleanupCounts(examined) }],
                failed: errors.length > 0 } } });
            await Promise.all([
                settings.discordWebhooks?.length
                    ? new DiscordNotifier(settings.discordWebhooks).sendEmbed({
                        title: notification.title,
                        description: notification.body,
                        footer: notification.footer,
                        color: type === "failure" ? 0xef4444 : 0x22c55e,
                    })
                    : Promise.resolve(),
                settings.appriseServerUrl
                    ? new AppriseNotifier(settings.appriseServerUrl, settings.appriseUrls ?? []).send({ title: notification.title,
                        body: notification.body,
                        type })
                    : Promise.resolve(false),
            ]);
        } catch (error) {
            if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
                log.warn("AutoPruneManager", `Unable to send notification : ${String(error)}`);
            }
        }
    }

    // ── API publique ──────────────────────────────────────────────────────────

    getSettings(): AutoPruneSettings & { nextDanglingRun: string | null;
        nextUnusedRun: string | null } {
        return {
            ...this.settings,
            nextDanglingRun: this.nextRun(this.settings.lastDanglingRun, this.settings.danglingIntervalHours, this.settings.danglingEnabled),
            nextUnusedRun: this.nextRun(this.settings.lastUnusedRun, this.settings.unusedIntervalHours, this.settings.unusedEnabled),
        };
    }

    async updateSettings(partial: Partial<AutoPruneSettings>): Promise<void> {
        this.settings = {
            ...this.settings,
            ...partial,
        };
        this.saveSettings();
        this.reschedule();
    }

    setSchedulingSuspended(suspended: boolean): void {
        this.schedulingSuspended = suspended;
        this.reschedule();
    }

    addUnusedExclusion(nameTag: string): void {
        if (!this.settings.unusedExclusions.includes(nameTag)) {
            this.settings.unusedExclusions.push(nameTag);
            this.saveSettings();
        }
    }

    removeUnusedExclusion(nameTag: string): void {
        this.settings.unusedExclusions = this.settings.unusedExclusions.filter(e => e !== nameTag);
        this.saveSettings();
    }

    private nextRun(lastRun: string | undefined, intervalHours: number, enabled: boolean): string | null {
        if (!enabled) {
            return null;
        }
        return nextPruneRun(lastRun, intervalHours);
    }
}
