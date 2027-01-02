import { recreateTimeoutMs } from "../recreate-timeout";
import { atomicWriteJson } from "../self-update/state-file";
import { portabaseFor } from "../integrations/portabase-manager";
import { composeInvocation, managedComposeEnvFiles } from "../compose-invocation";
import { rolloutTransport } from "../service-rollout";
import { assertNoUpdateWorkflow, parseUpdateWorkflow, runUpdateWorkflow, UpdateWorkflowDeferredError, workflowJournalPath, type WorkflowModel } from "../update-workflow";
/**
 * ImageWatcher — Lit les compose.yaml de chaque stack active, compare les digests
 * distants via API Registry v2 (sans pull), notifie Discord.
 * Fichier : backend/watchers/image-watcher.ts
 */

import { protectPendingPull, releasePendingPull } from "./pending-image-pulls";
import { PostUpdateCleanupQueue } from "../post-update-cleanup";
import { capturePostUpdateSnapshot, resolvePostUpdateTargets, verifiedPostUpdateSnapshots, type PostUpdateSnapshot } from "../post-update-snapshot";
import { ROLLBACK_RETENTION_MS } from "../../common/post-update-policy";
import { createHash } from "node:crypto";
import { captureServiceImageTargets, resolveServiceImageTargets, recreateAndVerify, ImageUpdateVerificationError } from "./image-update-verification";
import { scheduleInTimezone } from "../scheduling-cron";
import { schedulingClock } from "../scheduling-timezone";
import { execFile } from "../buffered-process";
import { promisify } from "util";
import * as fs from "fs/promises";
import * as fsSync from "fs";
import * as path from "path";
import { buildStackBulkPlan, StackBulkRequest, validateStackBulkRequest } from "./stack-auto-update";
import { DEFAULT_SCHEDULED_TIME, isScheduledTime, resolveScheduledTime } from "../../common/image-update-time";
import * as yaml from "js-yaml";
import axios from "axios";
import { nextRegistryTagsPage, selectVersionCandidates, versionAliasCandidates } from "./image-version-preview";
import { registryDnsAxiosOptions } from "../registry-dns-fallback";
import { EventEmitter } from "events";
import { AuditLogger } from "../audit-log";
import { parse as parseDotenv } from "dotenv";

EventEmitter.defaultMaxListeners = 50;
import { DiscordNotifier } from "../notification/discord";
import { ImageUpdateNotifications } from "./image-update-notifications";
import { AppriseNotifier } from "../notification/apprise";
import { getNotificationLang, getNotificationLocale, notificationText, NotificationLang } from "../notification/notification-lang";
import { Settings } from "../settings";
import { log } from "../log";
import { ExternalStackManager } from "../external-stacks";
import { BackupManager } from "./backup-manager";
import {
    acceptedComposeFileNames,
    envsubstYAML,
    sleep,
} from "../../common/util-common";
import {
    DockerRegistryCredential,
    normalizeRegistryHost,
    syncDockerRegistryCredentials,
} from "../registry-auth";
import { isUpdatePaused, normalizeUpdatePause, UpdatePause } from "./update-policy";
import {
    automaticImageUpdatesMayRun,
    AutomaticImageUpdateWindow,
    getAutomaticImageUpdateWindow,
    readPersistedSelfUpdateSettings,
} from "../self-update/settings";
import {
    composeModelReadError,
    findComposeServicesByImage,
    parseResolvedComposeModel,
    targetedComposeRecreateArgs,
} from "../compose-network-namespace";
import { composeLabelIsFalse, LABEL_IMAGEUPDATES_CHECK } from "../../common/compose-labels";
import { approveWorkflow, protectedCompose } from "../security/gate";
import { SecurityHold } from "../security/manager";
import { prepareRollout, type ComposeRun } from "../service-rollout";
import { withStackMutation } from "../stack-mutation";
import { finishDockerCleanup, isDockerCleanupActive, tryStartDockerCleanup } from "../docker-operation-state";
import { pendingWorkflowRecovery, reconcileRollbackKeepTags, rollbackTagFromKey as rollbackTag } from "./auto-prune-manager";
import { resolveDataDir } from "../data-dir";
import { withStackMetadataWriteLock } from "../stack-metadata-lock";
import { isSelfUpdateActive } from "../self-update/policy";
import { isDockerUpdateReservedBy, tryReserveDockerUpdate, type DockerUpdateReservation } from "../self-update/operation-coordinator";
import type { SelfUpdateOperation } from "../self-update/types";

const execFileAsync = promisify(execFile);

const STACKS_DIR = process.env.DOCKGE_STACKS_DIR ?? "/opt/stacks";
const DATA_DIR = resolveDataDir();

export async function isSelfUpdateBlockingImageMutations(dataDir = DATA_DIR): Promise<boolean> {
    if (isDockerUpdateReservedBy("self-update")) {
        return true;
    }
    try {
        const raw = await fs.readFile(path.join(dataDir, "self-update", "status.json"), "utf8");
        const operation = JSON.parse(raw) as Pick<SelfUpdateOperation, "state">;
        return operation.state !== "scheduled" && isSelfUpdateActive(operation.state);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return false;
        }
        // An unreadable state must not permit a conflicting Docker mutation.
        console.warn("[ImageWatcher] Unable to read self-update state; postponing image update:", error);
        return true;
    }
}

const UPDATE_HISTORY_MAX = 100;
const MANAGED_DOZZLE_STACK = "dozzle-dockge-enhanced";
const MANAGED_DOZZLE_IMAGE = "amir20/dozzle:latest";

export function isMandatoryManagedUpdate(status: Pick<ImageStatus, "stack" | "image">): boolean {
    return status.stack === MANAGED_DOZZLE_STACK && status.image === MANAGED_DOZZLE_IMAGE;
}

/** Dockge must be replaced by its independent recovery sidecar, never by ImageWatcher. */
export function isDockgeEnhancedImage(image: string): boolean {
    return /(^|\/)dockge-enhanced(?=[:@]|$)/i.test(image);
}

const SELF_UPDATE_REQUIRED = "Use the dedicated Dockge-Enhanced self-update mechanism; ImageWatcher cannot recreate Dockge-Enhanced";

export function assertNoDockgeRecreation(resolvedComposeOutput: string, args: string[]): void {
    const model = parseResolvedComposeModel(resolvedComposeOutput);
    const targets = args.slice(args.indexOf("--no-deps") + 1);
    if (targets.some(service => isDockgeEnhancedImage(String(model.services[service]?.image ?? "")))) {
        throw new Error(SELF_UPDATE_REQUIRED);
    }
}

export function buildImageUpdateComposePlan(
    resolvedComposeOutput: string,
    image: string,
): { services: string[];
    recreateArgs: string[] } {
    const model = parseResolvedComposeModel(resolvedComposeOutput);
    const services = findComposeServicesByImage(
        model,
        image,
        service => !composeLabelIsFalse(service.labels as Record<string, unknown> | unknown[] | undefined, LABEL_IMAGEUPDATES_CHECK),
    );
    if (services.length === 0) {
        throw composeModelReadError(new Error(`image "${image}" is not used by a service in the resolved model`));
    }
    return {
        services,
        recreateArgs: targetedComposeRecreateArgs(model, services),
    };
}

export function buildRollbackComposeRecreateArgs(
    resolvedComposeOutput: string,
    services: string[],
): string[] {
    const model = parseResolvedComposeModel(resolvedComposeOutput);
    const args = targetedComposeRecreateArgs(model, services);
    assertNoDockgeRecreation(resolvedComposeOutput, args);
    return args;
}

/** A targeted Compose up must never wake a stopped or absent service. */
export function missingRunningComposeTargets(recreateArgs: string[], runningServices: string): string[] {
    const separator = recreateArgs.indexOf("--no-deps");
    if (separator < 0) {
        throw new Error("Targeted Compose services are required to preserve stopped services");
    }
    const targets = recreateArgs.slice(separator + 1);
    const running = new Set(runningServices.split(/\s+/).filter(Boolean));
    return targets.filter(service => !running.has(service));
}

type AutomaticImageUpdateAction = "immediate" | "scheduled" | "pending" | null;

export function resolveAutomaticImageUpdateAction(
    entry: AutoUpdateEntry | undefined,
    mandatory: boolean,
    globalWindow: AutomaticImageUpdateWindow | null,
    globalWindowOpen: boolean,
    alreadyPending = false,
): AutomaticImageUpdateAction {
    if (entry?.mode === "ignored" || entry?.mode === "off" || (!mandatory && !entry)) {
        return null;
    }
    if (globalWindow) {
        if (alreadyPending) {
            return null;
        }
        return globalWindowOpen ? "scheduled" : "pending";
    }
    if (mandatory || entry?.mode === "immediate") {
        return "immediate";
    }
    return entry?.mode === "scheduled" && !alreadyPending ? "pending" : null;
}

export function pendingAutomaticImageUpdateMayRun(
    entry: AutoUpdateEntry | undefined,
    mandatory: boolean,
    globalWindow: AutomaticImageUpdateWindow | null,
    globalWindowOpen: boolean,
    currentTime: string,
    alreadyDue = false,
): boolean {
    if (entry?.mode === "ignored" || entry?.mode === "off" || (!mandatory && !entry)) {
        return false;
    }
    if (globalWindow) {
        return globalWindowOpen;
    }
    if (mandatory || entry?.mode === "immediate") {
        return true;
    }
    return entry?.mode === "scheduled" && (entry.time === currentTime || alreadyDue);
}

async function automaticImageUpdateWindowPolicy(now = new Date()): Promise<{
    window: AutomaticImageUpdateWindow | null;
    open: boolean;
}> {
    try {
        const settings = await readPersistedSelfUpdateSettings(DATA_DIR);
        return {
            window: getAutomaticImageUpdateWindow(settings),
            open: automaticImageUpdatesMayRun(settings, now),
        };
    } catch (error) {
        console.warn("[ImageWatcher] Unable to read global maintenance window:", error);
        throw error;
    }
}

// ─── Types ────────────────────────────────────────────────────────

export interface RegistryCredential extends DockerRegistryCredential {
    registry: string; // "ghcr.io", "registry.example.com"
    username: string;
    token: string; // PAT GitHub ou password
}

export interface AutoUpdateEntry {
    mode: "off" | "immediate" | "scheduled" | "ignored";
    time?: string; // "HH:MM" — uniquement pour mode scheduled
    pause?: UpdatePause;
}

/** Poll only immediate-policy images between the less frequent full scans. */
export const DEFAULT_IMMEDIATE_CHECK_MINUTES = 5;
export function sanitizeImmediateCheckMinutes(value: unknown): number {
    if (value === 0) {
        return 0;
    }
    const minutes = Number(value);
    return Number.isInteger(minutes) && minutes >= 5 && minutes <= 1440
        ? minutes : DEFAULT_IMMEDIATE_CHECK_MINUTES;
}

/** A single registry manifest lookup is enough for all stacks sharing the same tag and platform. */
export function reuseCyclePromise<T>(
    cache: Map<string, Promise<T>>,
    key: string,
    load: () => Promise<T>,
): Promise<T> {
    let pending = cache.get(key);
    if (!pending) {
        pending = load();
        cache.set(key, pending);
    }
    return pending;
}

export function immediateUpdateKeys(entries: Record<string, AutoUpdateEntry>): string[] {
    return Object.entries(entries)
        .filter(([ , entry ]) => entry?.mode === "immediate")
        .map(([ key ]) => key);
}

export interface ImmediateTargetAvailability {
    /** undefined means the stack could not be inspected; never remove its configuration. */
    images?: ReadonlySet<string>;
}

/**
 * Only report immediate targets that are conclusively absent. A Compose read
 * failure intentionally leaves the configuration untouched for a later retry.
 */
export function confirmedMissingImmediateTargets(
    entries: Record<string, AutoUpdateEntry>,
    availability: ReadonlyMap<string, ImmediateTargetAvailability>,
): string[] {
    return immediateUpdateKeys(entries).filter((key) => {
        const separator = key.indexOf("::");
        if (separator <= 0 || separator + "::".length >= key.length) {
            return false;
        }
        const stack = key.slice(0, separator);
        const image = key.slice(separator + 2);
        const target = availability.get(stack);
        return target?.images !== undefined && !target.images.has(image);
    });
}

export interface WatcherSettings {
    enabled: boolean;
    intervalHours: number;
    immediateCheckMinutes: number; // 0 disables periodic targeted checks; full scans remain active
    defaultAutoUpdateMode: "off" | "immediate" | "scheduled";
    defaultScheduledTime: string;
    discordWebhooks: string[]; // liste de webhooks (migration auto depuis discordWebhook)
    credentials: RegistryCredential[];
    notificationLang: NotificationLang;
    autoUpdateConfig: Record<string, AutoUpdateEntry>; // clé "stack::image" → config màj auto
    pendingAutoUpdateDue?: Record<string, string>; // policy signature of due, deferred updates
    pendingAutoUpdates: string[]; // clés en attente de màj planifiée
    appriseServerUrl: string; // URL du serveur Apprise (ex: "http://apprise:8000")
    appriseUrls: string[]; // URLs Apprise (ntfy://, tgram://, etc.)
    ignoredDigests: Record<string, string[]>; // clé "stack::image" → digests à ignorer
    imagePlatform: string; // "" = auto, sinon ex: "linux/arm64" ou "linux/arm/v7"
    globalUpdatePause: UpdatePause;
}

export interface ImageStatus {
    image: string; // ex: "nginx:latest"
    stack: string; // nom du dossier stack
    localDigest: string;
    remoteDigest: string;
    hasUpdate: boolean;
    lastChecked: string; // ISO date
    ignored?: boolean;
    ignoredDigest?: string; // digest remote actuellement ignoré ("skip this release")
    error?: string;
}

export interface RollbackEntry {
    /** Retained for workflow recovery and unavailable to ordinary rollback actions. */
    workflowRecovery?: true;
    workflowOperation?: string;
    composeBaseArgs?: string[];
    key: string; // "stack::image"
    image: string; // ex: "nginx:latest"
    stack: string;
    composePath: string; // chemin absolu vers le compose.yaml
    project?: string; // project name Compose pour une stack externe
    configFiles?: string[]; // chaîne -f complète pour les projets multi-Compose
    workingDir?: string; // project directory Compose pour une stack externe
    envFiles?: string[]; // --env-file explicites du projet externe
    service: string | null; // nom du service docker compose
    services?: string[]; // tous les services utilisant l'image (compatibilité: service ci-dessus)
    oldImageId: string; // sha256:... de l'image avant màj
    updatedAt: string; // ISO date de la màj
    expiresAt: string; // ISO date = updatedAt + 24h
}

export interface UpdateHistoryEntry {
    timestamp: string;
    stack: string;
    image: string;
    oldDigest: string;
    newDigest: string;
    mode: "immediate" | "scheduled" | "manual";
    success: boolean;
    /** Docker Compose succeeded but the running image digest could not be confirmed. */
    verification?: "verified" | "unverified";
    retirementDeferred?: boolean;
    error?: string;
}

/* eslint-disable @stylistic/indent -- this legacy watcher uses two-space indentation */
export interface ManualUpdateBatch {
  running: boolean;
  total: number;
  completed: number;
  current: string | null;
  error: string | null;
}

export function isManualBatchCandidate(status: ImageStatus): boolean {
  return status.hasUpdate && !status.error && !isDockgeEnhancedImage(status.image);
}
/* eslint-enable @stylistic/indent */

// Stores partagés — lus par le router pour le polling frontend
export const imageStatusStore = new Map<string, ImageStatus>();
export const rollbackStore = new Map<string, RollbackEntry>();
export const updateHistoryStore: UpdateHistoryEntry[] = [];

// ─── Helpers registry ─────────────────────────────────────────────

export function normalizeImage(image: string): {
    registry: string;
    name: string;
    tag: string;
} {
    let registry = "registry-1.docker.io";
    let name = image;
    let tag = "latest";

    // Sépare le tag (attention aux images avec digest @sha256:...)
    if (name.includes("@")) {
    // image@sha256:xxx → on considère que c'est déjà fixé, pas besoin de check
        const [ n, d ] = name.split("@");
        return { registry,
            name: n,
            tag: d };
    }

    const colonIdx = name.lastIndexOf(":");
    if (colonIdx > name.lastIndexOf("/")) {
        tag = name.slice(colonIdx + 1);
        name = name.slice(0, colonIdx);
    }

    // Registry custom : premier segment contient "." ou ":"
    const firstSlash = name.indexOf("/");
    if (firstSlash !== -1) {
        const first = name.slice(0, firstSlash);
        if (first.includes(".") || first.includes(":") || first === "localhost") {
            registry = normalizeRegistryHost(first);
            name = name.slice(firstSlash + 1);
        }
    }

    // Docker Hub image sans namespace
    if (registry === "registry-1.docker.io" && !name.includes("/")) {
        name = `library/${name}`;
    }

    return { registry,
        name,
        tag };
}

/** Keep registry failures actionable without ever exposing configured credentials. */
export function imageCheckErrorMessage(image: string, error: unknown): string {
    const registry = normalizeImage(image).registry;
    if (axios.isAxiosError(error) && error.response?.status === 401) {
        return `Accès refusé par le registre ${registry} pour l'image ${image} (HTTP 401). Vérifiez les identifiants configurés et leur autorisation de lecture.`;
    }
    if (axios.isAxiosError(error) && (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT" || /timeout/i.test(error.message))) {
        return `Le registre ${registry} n'a pas répondu à temps pour l'image ${image}. Une reprise limitée a été tentée.`;
    }
    return error instanceof Error ? error.message : String(error);
}

const MANIFEST_ACCEPT = [
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.docker.distribution.manifest.v2+json",
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.oci.image.manifest.v1+json",
].join(", ");

interface ImagePlatform {
    os: string;
    architecture: string;
    variant?: string;
}

interface RemoteDigestInfo {
    digest: string; // digest à afficher/comparer en priorité
    platformDigest: string; // digest du manifest correspondant à la plateforme courante si disponible
    indexDigest: string; // digest de l'index/manifest list multi-arch si disponible
    platform: ImagePlatform;
}

export function assertRegistryHost(registry: string): string {
    const host = registry.trim().toLowerCase();
    const dnsOrIpv4 = /^(?:localhost|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::[0-9]{1,5})?$/;
    const ipv6 = /^\[[0-9a-f:]+\](?::[0-9]{1,5})?$/;
    if ((!dnsOrIpv4.test(host) && !ipv6.test(host)) || host.includes("..")) {
        throw new Error("Hôte de registry invalide");
    }
    const parsed = new URL(`https://${host}`);
    if (parsed.host !== host || (parsed.port && Number(parsed.port) > 65535)) {
        throw new Error("Hôte de registry invalide");
    }
    return host;
}

export function buildManifestUrl(registry: string, name: string, tag: string): string {
    const safeRegistry = assertRegistryHost(registry);
    const safeName = name.split("/").map(segment => {
        if (!/^[a-z0-9][a-z0-9._-]*$/i.test(segment)) {
            throw new Error("Nom d’image invalide");
        }
        return encodeURIComponent(segment);
    }).join("/");
    if (!/^[a-z0-9_][a-z0-9_.-]{0,127}$/i.test(tag)) {
        throw new Error("Tag d’image invalide");
    }
    return `https://${safeRegistry}/v2/${safeName}/manifests/${encodeURIComponent(tag)}`;
}

interface LocalImageInfo {
    digest: string;
    imageId: string;
    repoDigests: string[];
    comparable: boolean;
    source: "repoDigest" | "digest" | "none";
    platform?: ImagePlatform;
}

/**
 * A local tag can already point to the newest image while an older running
 * container still holds a previous immutable image ID. Registry digests cannot
 * be compared to Docker's config image IDs: compare config IDs with config IDs.
 */
export function hasRunningImageDrift(tagImageId: string, runningImageIds: string[]): boolean {
    const sha256Id = /^sha256:[0-9a-f]{64}$/i;
    if (!sha256Id.test(tagImageId)) {
        return false;
    }
    return runningImageIds.some((id) => sha256Id.test(id) && id !== tagImageId);
}

function normalizeArch(arch: string): string {
    switch (arch) {
        case "x64":
            return "amd64";
        case "aarch64":
            return "arm64";
        default:
            return arch;
    }
}

function normalizeOs(os: string): string {
    return os === "win32" ? "windows" : os;
}

function parsePlatform(value: string): ImagePlatform | null {
    const raw = value.trim();
    if (!raw) {
        return null;
    }
    const [ os, architecture, variant ] = raw
        .split("/")
        .map((v) => v.trim())
        .filter(Boolean);
    if (!os || !architecture) {
        return null;
    }
    return { os,
        architecture: normalizeArch(architecture),
        variant };
}

function getCurrentPlatform(preferred = ""): ImagePlatform {
    return (
        parsePlatform(preferred) ??
    parsePlatform(process.env.DOCKGE_IMAGE_PLATFORM ?? "") ?? {
            os: normalizeOs(process.platform),
            architecture: normalizeArch(process.arch),
            variant: process.env.DOCKGE_IMAGE_VARIANT?.trim() || undefined,
        }
    );
}

function platformToString(platform: ImagePlatform): string {
    return `${platform.os}/${platform.architecture}${platform.variant ? `/${platform.variant}` : ""}`;
}

function isManifestList(mediaType = ""): boolean {
    const clean = mediaType.split(";")[0].trim();
    return (
        clean === "application/vnd.docker.distribution.manifest.list.v2+json" ||
    clean === "application/vnd.oci.image.index.v1+json"
    );
}

function platformMatches(candidate: Partial<ImagePlatform> | undefined, wanted: ImagePlatform): boolean {
    if (!candidate) {
        return false;
    }
    if (candidate.os !== wanted.os) {
        return false;
    }
    if (candidate.architecture !== wanted.architecture) {
        return false;
    }

    // Si une variante est explicitement demandée, elle doit matcher quand le manifest la précise.
    if (
        wanted.variant &&
    candidate.variant &&
    candidate.variant !== wanted.variant
    ) {
        return false;
    }

    return true;
}

function digestEquals(a: string, b: string): boolean {
    if (!a || !b) {
        return false;
    }
    const norm = (d: string) => d.replace(/^[^:]+:/, "");
    return norm(a) === norm(b);
}

function extractShaDigest(value: unknown): string {
    if (typeof value !== "string") {
        return "";
    }
    return value.match(/sha256:[a-f0-9]{64}/)?.[0] ?? "";
}

function normalizeRepoName(value: string): string {
    let repo = value.trim().toLowerCase();
    if (!repo) {
        return "";
    }
    if (repo.includes("@")) {
        repo = repo.split("@")[0];
    }
    if (repo.includes(":") && repo.lastIndexOf(":") > repo.lastIndexOf("/")) {
        repo = repo.slice(0, repo.lastIndexOf(":"));
    }
    if (repo.startsWith("docker.io/")) {
        repo = repo.slice("docker.io/".length);
    }
    if (repo.startsWith("registry-1.docker.io/")) {
        repo = repo.slice("registry-1.docker.io/".length);
    }
    if (!repo.includes("/")) {
        repo = `library/${repo}`;
    }
    return repo;
}

function findRepoDigestsForImage(image: string, repoDigests: unknown): string[] {
    if (!Array.isArray(repoDigests)) {
        return [];
    }
    const digests = repoDigests.filter(
        (digest): digest is string =>
            typeof digest === "string" && digest.includes("@sha256:"),
    );
    if (digests.length === 0) {
        return [];
    }

    const wantedRepo = normalizeRepoName(image);
    const matchingDigests = digests.filter((digest) => {
        const repo = normalizeRepoName(digest);
        return repo === wantedRepo || repo.endsWith(`/${wantedRepo}`);
    });

    const selected = matchingDigests.length > 0 ? matchingDigests : digests;
    return [
        ...new Set(
            selected.map((digest) => extractShaDigest(digest)).filter(Boolean),
        ),
    ];
}

/**
 * Résout un challenge WWW-Authenticate Bearer en récupérant un token
 * depuis le realm indiqué. Fonctionne pour tout registry v2 conforme
 * (Docker Hub, ghcr.io, lscr.io, quay.io, etc.)
 */
async function resolveChallenge(
    wwwAuthenticate: string,
    credentials: RegistryCredential[],
    registry: string,
): Promise<string> {
    const realmM = wwwAuthenticate.match(/realm="([^"]+)"/);
    const serviceM = wwwAuthenticate.match(/service="([^"]+)"/);
    const scopeM = wwwAuthenticate.match(/scope="([^"]+)"/);
    if (!realmM) {
        return "";
    }

    const params = new URLSearchParams();
    if (serviceM) {
        params.set("service", serviceM[1]);
    }
    if (scopeM) {
        params.set("scope", scopeM[1]);
    }
    const realm = new URL(realmM[1]);
    if (realm.protocol !== "https:" || realm.username || realm.password || realm.hash) {
        return "";
    }
    realm.search = params.toString();
    const tokenUrl = realm.toString();

    // Utilise les credentials si disponibles (registry exact ou domaine du realm)
    const cred = credentials.find(
        (c) => c.registry === registry || assertRegistryHost(c.registry) === realm.host,
    );

    try {
        const res = cred
            ? await axios.get(tokenUrl, {
                ...await registryDnsAxiosOptions(),
                auth: { username: cred.username,
                    password: cred.token },
                timeout: 10000,
                maxRedirects: 0,
            })
            : await axios.get(tokenUrl, {
                ...await registryDnsAxiosOptions(),
                timeout: 10000,
                maxRedirects: 0 });
        const token = res.data.token ?? res.data.access_token;
        return token ? `Bearer ${token}` : "";
    } catch {
        return "";
    }
}

/**
 * Renvoie le header Authorization pour un registry donné.
 * Essaie d'abord les credentials explicitement configurés,
 * sinon obtient un token anonyme via l'endpoint standard.
 */
async function getInitialAuth(
    registry: string,
    name: string,
    credentials: RegistryCredential[],
): Promise<string> {
    // Credentials explicites → Basic auth (fonctionne pour ghcr.io, registries privés, etc.)
    const cred = credentials.find((c) => c.registry === registry);
    if (cred) {
        return `Basic ${Buffer.from(`${cred.username}:${cred.token}`).toString("base64")}`;
    }

    // Docker Hub → token anonyme via auth.docker.io
    if (registry === "registry-1.docker.io") {
        try {
            const res = await axios.get(
        `https://auth.docker.io/token?service=registry.docker.io&scope=repository:${name}:pull`,
        { timeout: 10000,
            ...await registryDnsAxiosOptions() },
            );
            return `Bearer ${res.data.token}`;
        } catch {
            return "";
        }
    }

    // Autres registries (ghcr.io, lscr.io…) : on tente sans auth d'abord
    // et on résoudra le challenge 401 si nécessaire dans getRemoteDigest().
    return "";
}

/** Nombre total de tentatives d'une requête de manifest (un envoi, deux reprises). */
const MANIFEST_MAX_ATTEMPTS = 3;

/** A timeout gets one bounded retry; rate-limit responses retain their existing retries. */
const MANIFEST_TIMEOUT_MAX_ATTEMPTS = 2;

/** Délai de base du backoff (ms) quand le registry ne fournit pas de Retry-After exploitable. */
const MANIFEST_RETRY_BASE_DELAY_MS = 1000;

/** Plafond du délai entre deux tentatives (ms) : un cycle de vérification ne doit pas s'immobiliser. */
const MANIFEST_RETRY_MAX_DELAY_MS = 20000;

/** Statuts HTTP transitoires d'un registry qui justifient une reprise (limite de débit, surcharge). */
export function isRetryableRegistryStatus(status: number): boolean {
    return status === 429 || status === 503;
}

export function isRetryableRegistryError(error: unknown): boolean {
    if (axios.isAxiosError(error)) {
        if (error.response) {
            return isRetryableRegistryStatus(error.response.status);
        }
        return error.code === "ECONNABORTED" || error.code === "ETIMEDOUT" || /timeout/i.test(error.message);
    }
    return error instanceof Error && /timeout/i.test(error.message);
}

/**
 * Délai (ms) avant de réessayer une requête registry.
 * Priorité à l'en-tête Retry-After (secondes ou date HTTP, RFC 9110), sinon backoff exponentiel.
 * Le résultat est toujours borné par maxDelayMs.
 * Exporté pour les tests.
 */
export function registryRetryDelayMs(
    retryAfterHeader: unknown,
    attempt: number,
    maxDelayMs = MANIFEST_RETRY_MAX_DELAY_MS,
): number {
    const raw = Array.isArray(retryAfterHeader) ? retryAfterHeader[0] : retryAfterHeader;
    let delay = 0;
    if (typeof raw === "number" && Number.isFinite(raw)) {
        delay = raw * 1000;
    } else if (typeof raw === "string" && raw.trim() !== "") {
        const seconds = Number(raw);
        if (Number.isFinite(seconds)) {
            delay = seconds * 1000;
        } else {
            const timestamp = Date.parse(raw);
            if (!Number.isNaN(timestamp)) {
                delay = Math.max(0, timestamp - Date.now());
            }
        }
    }
    if (delay <= 0) {
        delay = MANIFEST_RETRY_BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1);
    }
    return Math.min(delay, maxDelayMs);
}

/** Respect rate limits across targeted cycles instead of requesting the same registry every five minutes. */
export function registryRateLimitCooldownMs(status: number, retryAfterHeader: unknown): number {
    if (status !== 429) {
        return 0;
    }
    // If the registry supplies Retry-After, honour it up to one day; otherwise wait ten minutes.
    return Math.max(10 * 60_000, registryRetryDelayMs(retryAfterHeader, 1, 24 * 3_600_000));
}

interface RegistryRequestRetryOptions {
    label: string;
    wait?: (delayMs: number) => Promise<unknown>;
    warn?: (message: string) => void;
}

/** Exécute réellement une requête registry avec une reprise bornée des erreurs transitoires. */
export async function requestRegistryWithRetry<T>(
    request: () => Promise<T>,
    options: RegistryRequestRetryOptions,
): Promise<T> {
    const wait = options.wait ?? sleep;
    const warn = options.warn ?? ((message: string) => console.warn(message));

    for (let attempt = 1; ; attempt += 1) {
        try {
            return await request();
        } catch (err) {
            const response = axios.isAxiosError(err) ? err.response : undefined;
            const maxAttempts = response ? MANIFEST_MAX_ATTEMPTS : MANIFEST_TIMEOUT_MAX_ATTEMPTS;
            if (!isRetryableRegistryError(err) || attempt === maxAttempts) {
                throw err;
            }
            const delay = registryRetryDelayMs(response?.headers?.["retry-after"], attempt);
            warn(
        `[ImageWatcher] ${options.label} → ${response ? `HTTP ${response.status}` : "délai réseau dépassé"}, reprise ${attempt + 1}/${maxAttempts} dans ${Math.round(delay / 1000)} s`,
            );
            await wait(delay);
        }
    }
}

/**
 * Interroge l'API Registry v2 pour récupérer le digest distant du manifest.
 * Implémente le flux auth complet (RFC 7235 + Distribution Auth spec) :
 *   1. Requête sans auth ou avec auth si credentials disponibles
 *   2. Si 401 → parse WWW-Authenticate → obtient token depuis le realm
 *   3. Réessaie avec Bearer token
 * Fonctionne avec Docker Hub, ghcr.io, lscr.io, quay.io, etc.
 * N'effectue AUCUN téléchargement de layer — HEAD/GET sur /manifests/ uniquement.
 */
export async function getRemoteDigest(
    image: string,
    credentials: RegistryCredential[],
    preferredPlatform = "",
    verifySinglePlatform = false,
): Promise<RemoteDigestInfo> {
    const { registry, name, tag } = normalizeImage(image);
    const platform = getCurrentPlatform(preferredPlatform);

    // Image épinglée sur un digest → pas de mise à jour possible
    if (tag.startsWith("sha256:")) {
        return { digest: tag,
            platformDigest: tag,
            indexDigest: "",
            platform };
    }

    const manifestUrl = buildManifestUrl(registry, name, tag);

    let auth = await getInitialAuth(registry, name, credentials);

    const makeHeaders = (): Record<string, string> => {
        const h: Record<string, string> = { Accept: MANIFEST_ACCEPT };
        if (auth) {
            h["Authorization"] = auth;
        }
        return h;
    };

    const fetchManifest = async () => {
        try {
            return await axios.get(manifestUrl, {
                ...await registryDnsAxiosOptions(),
                headers: makeHeaders(),
                timeout: 15000,
                maxRedirects: 0,
            });
        } catch (err: unknown) {
            if (axios.isAxiosError(err) && err.response?.status === 401) {
                const challenge =
                    (err.response.headers["www-authenticate"] as string) ?? "";
                if (challenge) {
                    auth = await resolveChallenge(challenge, credentials, registry);
                    return await axios.get(manifestUrl, {
                        ...await registryDnsAxiosOptions(),
                        headers: makeHeaders(),
                        timeout: 15000,
                        maxRedirects: 0,
                    });
                }
            }
            throw err;
        }
    };

    // Un 429 ou un 503 transitoire (limite de débit partagée, proxy de registry) ne doit pas
    // écarter l'image du cycle de vérification : reprise en respectant Retry-After.
    const res = await requestRegistryWithRetry(fetchManifest, {
        label: `${registry}/${name}:${tag}`,
    });
    const contentType = String(res.headers["content-type"] ?? "");
    const indexDigest = String(res.headers["docker-content-digest"] ?? "");

    if (!isManifestList(contentType)) {
        if (!indexDigest) {
            throw new Error("Header Docker-Content-Digest absent dans la réponse");
        }
        if (verifySinglePlatform) {
            const configDigest = res.data?.config?.digest;
            if (typeof configDigest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(configDigest)) {
                throw new Error("Image platform cannot be verified");
            }
            const config = await axios.get(new URL(`../blobs/${configDigest}`, manifestUrl).href, {
                ...await registryDnsAxiosOptions(),
                headers: makeHeaders(),
                timeout: 15000,
                maxRedirects: 0,
                maxContentLength: 1024 * 1024,
            });
            if (!platformMatches(config.data, platform)) {
                throw new Error("Image platform mismatch");
            }
        }
        return {
            digest: indexDigest,
            platformDigest: indexDigest,
            indexDigest: "",
            platform,
        };
    }

    const manifests: Array<{ platform?: ImagePlatform;
        digest?: string }> = Array.isArray(res.data?.manifests)
        ? res.data.manifests
        : [];
    const match = manifests.find(m =>
        platformMatches(m.platform, platform),
    );

    if (!match?.digest) {
        const available = manifests
            .map(m => (m.platform ? platformToString(m.platform) : ""))
            .filter(Boolean)
            .join(", ");

        throw new Error(
      `Aucun manifest distant pour ${platformToString(platform)}` +
        (available ? `. Plateformes disponibles: ${available}` : ""),
        );
    }

    return {
        digest: String(match.digest),
        platformDigest: String(match.digest),
        indexDigest,
        platform,
    };
}

/** Bounded, on-demand discovery using the same registry authentication as the watcher. */
export async function previewImageVersions(image: string, credentials: RegistryCredential[], preferredPlatform = "") {
    if (image.includes("@")) {
        throw new Error("Digest-pinned images do not have a version channel");
    }
    const { registry, name, tag } = normalizeImage(image);
    const first = new URL(buildManifestUrl(registry, name, tag).replace(/\/manifests\/[^/]+$/, "/tags/list?n=100"));
    let url: URL | null = first;
    let auth = await getInitialAuth(registry, name, credentials);
    const tags: string[] = [];
    const visited = new Set<string>();
    for (let page = 0; url && page < 10; page++) {
        if (visited.has(url.href)) {
            throw new Error("Registry pagination loop");
        }
        visited.add(url.href);
        const target = url.href;
        const request = async () => axios.get(target, {
            ...await registryDnsAxiosOptions(),
            headers: auth ? { Authorization: auth } : {},
            timeout: 10000,
            maxRedirects: 0,
            maxContentLength: 1024 * 1024,
        });
        let response;
        try {
            response = await request();
        } catch (error: unknown) {
            if (!axios.isAxiosError(error) || error.response?.status !== 401 || !error.response.headers?.["www-authenticate"]) {
                throw error;
            }
            auth = await resolveChallenge(String(error.response.headers["www-authenticate"]), credentials, registry);
            response = await request();
        }
        if (!Array.isArray(response.data?.tags) && response.data?.tags !== null) {
            throw new Error("Invalid registry tag listing");
        }
        tags.push(...(response.data.tags ?? []).filter((value: unknown): value is string => typeof value === "string" && /^[\w][\w.-]{0,127}$/.test(value)).slice(0, 1000 - tags.length));
        url = nextRegistryTagsPage(String(response.headers.link ?? ""), url, first);
        if (tags.length >= 1000) {
            break;
        }
    }
    const candidates = selectVersionCandidates(tag, tags);
    const target = await getRemoteDigest(image, credentials, preferredPlatform, true);
    const targetAliases: string[] = [];
    const aliases = versionAliasCandidates(tag, tags);
    // Small batches bound registry traffic. An alias is reported only after digest equality.
    for (let offset = 0; offset < aliases.length; offset += 4) {
        await Promise.all(aliases.slice(offset, offset + 4).map(async alias => {
            try {
                const manifest = await getRemoteDigest(`${registry}/${name}:${alias}`, credentials, platformToString(target.platform), true);
                if (manifest.platformDigest === target.platformDigest) {
                    targetAliases.push(alias);
                }
            } catch { /* Unverified aliases are never shown as versions. */ }
        }));
    }
    const candidateDigests: Record<string, string> = {};
    let unavailableCandidate = false;
    for (const key of [ "sameMajor", "nextMajor" ] as const) {
        const candidate = candidates[key];
        if (candidate) {
            try {
                const manifest = await getRemoteDigest(`${registry}/${name}:${candidate}`, credentials, platformToString(target.platform), true);
                candidateDigests[candidate] = manifest.platformDigest;
            } catch {
                candidates[key] = null;
                unavailableCandidate = true;
            }
        }
    }
    return { image,
        configuredTag: tag,
        targetDigest: target.platformDigest,
        targetAliases: targetAliases.sort(),
        platform: platformToString(target.platform),
        checkedAt: new Date().toISOString(),
        partial: url !== null || tags.length >= 1000,
        unavailableCandidate,
        candidateDigests,
        ...candidates };
}

let versionPreviewPending = false;
export async function previewObservedImageVersions(stack: unknown, image: unknown) {
    const status = [ ...imageStatusStore.values() ].find(item => item.stack === stack && item.image === image);
    if (!status || versionPreviewPending) {
        throw new Error("Image preview unavailable");
    }
    versionPreviewPending = true;
    try {
        const watcher = ImageWatcher.getInstance();
        return { ...await previewImageVersions(status.image, watcher.settings.credentials, watcher.settings.imagePlatform),
            localDigest: status.localDigest };
    } finally {
        versionPreviewPending = false;
    }
}

/** Retourne l'image avec tag explicite (ajoute :latest si aucun tag ni digest) */
function withExplicitTag(image: string): string {
    if (image.includes("@")) {
        return image;
    }
    const colonIdx = image.lastIndexOf(":");
    if (colonIdx > image.lastIndexOf("/")) {
        return image;
    }
    return `${image}:latest`;
}

export function composeExecInvocation(
    composePath: string,
    args: string[],
    project?: string,
    configFiles?: string[],
    workingDir?: string,
    envFiles?: string[],
): { args: string[];
    cwd: string } {
    const nativeEnv = !configFiles?.length && !workingDir
        ? managedComposeEnvFiles(path.dirname(path.dirname(composePath)), path.dirname(composePath)) : [];
    // A stack removed after discovery must fail, never discover a parent project.
    const files = configFiles?.length ? configFiles : fsSync.existsSync(composePath) ? undefined : [ composePath ];
    return composeInvocation(composePath, args, project, files, workingDir, envFiles ?? nativeEnv);
}

async function docker(args: string[], options: { cwd?: string;
    timeout: number }): Promise<string> {
    const { stdout } = await execFileAsync("docker", args, {
        ...options,
        encoding: "utf8",
        maxBuffer: 20 * 1024 * 1024,
    });
    return stdout;
}

/** Normalise l'intervalle cron en heures pour éviter les expressions invalides */
function sanitizeIntervalHours(value: unknown, fallback = 6): number {
    const interval = Number(value);
    if (!Number.isFinite(interval)) {
        return fallback;
    }
    return Math.min(24, Math.max(1, Math.floor(interval)));
}

/** Informations sur l'image actuellement présente localement */
async function getLocalImageInfo(image: string, reference = image): Promise<LocalImageInfo> {
    try {
        const ref = /^(?:sha256:)?[a-f0-9]{64}$/i.test(reference) ? reference : withExplicitTag(reference);
        const stdout = await docker([ "image", "inspect", "--format", "{{json .}}", ref ], { timeout: 15000 });
        const data = JSON.parse(stdout.trim());
        const repoDigests = findRepoDigestsForImage(image, data?.RepoDigests);
        const looseDigest = extractShaDigest(data?.Digest);
        const os = typeof data?.Os === "string" ? data.Os : "";
        const architecture =
            typeof data?.Architecture === "string" ? data.Architecture : "";
        const variant =
            typeof data?.Variant === "string" ? data.Variant : undefined;

        return {
            digest: repoDigests[0] || looseDigest,
            imageId: typeof data?.Id === "string" ? data.Id : "",
            repoDigests,
            comparable: repoDigests.length > 0,
            source: repoDigests.length > 0 ? "repoDigest" : looseDigest ? "digest" : "none",
            platform:
                os && architecture
                    ? { os,
                        architecture: normalizeArch(architecture),
                        variant }
                    : undefined,
        };
    } catch {
        return { digest: "",
            imageId: "",
            repoDigests: [],
            comparable: false,
            source: "none" };
    }
}

/** Lit le YAML brut en repli lorsque Docker Compose ne peut pas résoudre la stack. */
export function extractWatchableImagesFromComposeModel(model: { services?: unknown }): string[] {
    if (!model?.services || typeof model.services !== "object" || Array.isArray(model.services)) {
        return [];
    }
    const images: string[] = [];
    for (const rawService of Object.values(model.services as Record<string, unknown>)) {
        if (!rawService || typeof rawService !== "object" || Array.isArray(rawService)) {
            continue;
        }
        const sourceService = rawService as Record<string, unknown>;
        const merged = sourceService["<<"];
        const service = merged && typeof merged === "object" && !Array.isArray(merged)
            ? { ...(merged as Record<string, unknown>),
                ...sourceService }
            : sourceService;
        if (composeLabelIsFalse(service.labels as Record<string, unknown> | unknown[] | undefined, LABEL_IMAGEUPDATES_CHECK)) {
            continue;
        }
        if (typeof service.image === "string" && service.image.trim()) {
            images.push(service.image.trim());
        }
    }
    return [ ...new Set(images) ];
}

function extractImagesFromComposeYaml(composePath: string): string[] {
    try {
        let raw = fsSync.readFileSync(composePath, "utf8");
        const shellEnv = Object.fromEntries(
            Object.entries(process.env).filter(
                (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
        );
        let fileEnv: Record<string, string> = {};
        try {
            fileEnv = parseDotenv(
                fsSync.readFileSync(path.join(path.dirname(composePath), ".env")),
            );
        } catch {
            /* .env optionnel */
        }
        raw = envsubstYAML(raw, { ...fileEnv,
            ...shellEnv });
        const doc = yaml.load(raw) as Record<string, unknown>;
        return extractWatchableImagesFromComposeModel(doc);
    } catch (err) {
        console.warn(
      `[ImageWatcher] extractImagesFromCompose: read error ${composePath}:`,
      err,
        );
        return [];
    }
}

/**
 * Resolve an image list for removing a stale immediate target. Unlike a normal
 * scan, an unreadable Compose file is deliberately reported as unknown.
 */
export async function inspectImagesForImmediateTarget(watched: WatchedComposeStack): Promise<ReadonlySet<string> | undefined> {
    const command = composeExecInvocation(
        watched.composePath,
        [ "config", "--format", "json" ],
        watched.project,
        watched.configFiles,
        watched.workingDir,
        watched.envFiles,
    );
    try {
        const stdout = await docker(command.args, { cwd: command.cwd,
            timeout: 30000 });
        const model = JSON.parse(stdout);
        if (!model?.services || typeof model.services !== "object" || Array.isArray(model.services)) {
            return undefined;
        }
        return new Set(extractWatchableImagesFromComposeModel(model));
    } catch {
        // A partial YAML fallback cannot prove absence (overrides, includes,
        // interpolation). Keep pauses and ignored digests until Compose succeeds.
        return undefined;
    }
}

/**
 * Retourne toutes les images du modèle Compose résolu, même si la stack est arrêtée.
 * `config --format json` prend en charge les variables, ancres, extends et includes,
 * tout en conservant les labels nécessaires au filtrage par service.
 */
async function extractImagesFromCompose(composePath: string, project?: string, configFiles?: string[], workingDir?: string, envFiles?: string[]): Promise<string[]> {
    const configCommand = composeExecInvocation(composePath, [ "config", "--format", "json" ], project, configFiles, workingDir, envFiles);
    try {
        const stdout = await docker(configCommand.args, {
            cwd: configCommand.cwd,
            timeout: 30000,
        });
        return extractWatchableImagesFromComposeModel(JSON.parse(stdout) as { services?: unknown });
    } catch (err) {
        console.warn(
      `[ImageWatcher] docker compose config --images failed for ${composePath}, falling back to YAML:`,
      err,
        );
        return extractImagesFromComposeYaml(composePath);
    }
}

async function findComposePath(stackDir: string): Promise<string> {
    for (const filename of acceptedComposeFileNames) {
        const candidate = path.join(stackDir, filename);
        try {
            await fs.access(candidate);
            return candidate;
        } catch {
            /* next */
        }
    }
    return "";
}

interface AutomaticWorkflowBatch {
    candidates: ImageStatus[];
    policySignatures?: Map<string, string>;
    discoverImmediate?: boolean;
    completedStatuses: ImageStatus[];
    handled: Set<string>;
    completed: Set<string>;
    deferred: Set<string>;
}

function automaticWorkflowBatch(candidates: ImageStatus[], policySignatures?: ReadonlyMap<string, string>): AutomaticWorkflowBatch {
    return { candidates,
        policySignatures: policySignatures ? new Map(policySignatures) : undefined,
        completedStatuses: [],
        handled: new Set(),
        completed: new Set(),
        deferred: new Set() };
}

function batchModelId(cwd: string, args: string[], model: WorkflowModel): string {
    return createHash("sha256").update(JSON.stringify([ cwd, args, model ])).digest("hex");
}

export interface WatchedComposeStack {
    batchModel?: string;
    composeBaseArgs?: string[];
    composePath: string;
    isExternal?: boolean;
    project?: string;
    configFiles?: string[];
    workingDir?: string;
    envFiles?: string[];
}

/** Query only the running Compose services that actually use this image. */
async function runningComposeImageIds(image: string, watched: WatchedComposeStack): Promise<string[]> {
    const { composePath, project, configFiles, workingDir, envFiles } = watched;
    const invocation = (args: string[]) => composeExecInvocation(composePath, args, project, configFiles, workingDir, envFiles);
    const configCommand = invocation([ "config", "--format", "json" ]);
    const config = await docker(configCommand.args, { cwd: configCommand.cwd,
        timeout: 30000 });
    const { services } = buildImageUpdateComposePlan(config, image);
    const psCommand = invocation([ "ps", "--status", "running", "-q", ...services ]);
    const idsText = await docker(psCommand.args, { cwd: psCommand.cwd,
        timeout: 15000 });
    const ids = idsText.split(/\s+/).filter(Boolean);
    if (ids.length === 0) {
        return [];
    }
    const output = await docker([ "container", "inspect", "--format", "{{.Image}}", ...ids ], { timeout: 15000 });
    return output.split(/\s+/).filter(Boolean);
}

export async function collectWatchedComposeStacks(
    stacksDir: string,
    externalStacks: ExternalStackManager,
): Promise<Map<string, WatchedComposeStack>> {
    const watched = new Map<string, WatchedComposeStack>();
    const entries = await fs.readdir(stacksDir, { withFileTypes: true });
    for (const entry of entries) {
        if (!entry.isDirectory()) {
            continue;
        }
        const composePath = await findComposePath(path.join(stacksDir, entry.name));
        if (composePath) {
            watched.set(entry.name, { composePath,
                isExternal: false });
        }
    }

    for (const registration of await externalStacks.list()) {
        if (watched.has(registration.name)) {
            continue;
        }
        try {
            const verified = await externalStacks.assertRegisteredPath(registration);
            watched.set(verified.name, { composePath: verified.composeFile,
                isExternal: true,
                project: verified.project,
                configFiles: verified.configFiles,
                workingDir: verified.workingDir,
                envFiles: verified.envFiles });
        } catch (error) {
            console.warn(`[ImageWatcher] External stack ${registration.name} skipped: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    return watched;
}

/**
 * Update only `lastUpdated` after a Compose image update. Native stacks keep
 * their metadata beside the Compose file; external stacks use Dockge's private
 * metadata directory. Reading immediately before the atomic replacement keeps
 * custom names, notes and lifecycle dates intact.
 */
export async function touchImageUpdatedStackMetadata(
    dataDir: string,
    stack: string,
    watched: WatchedComposeStack,
    timestamp = new Date().toISOString(),
    stacksDir = STACKS_DIR,
): Promise<void> {
    // Stack names are persisted as filenames. Encode and reject any value that
    // would alter that stable filename rather than deriving a path from it.
    const safeStackName = encodeURIComponent(stack);
    if (safeStackName !== stack) {
        throw new Error("Invalid stack metadata path");
    }
    const metaPath = watched.isExternal
        ? path.join(dataDir, "external-stack-meta", `${safeStackName}.json`)
        : path.join(stacksDir, safeStackName, ".dockge-meta.json");
    await withStackMetadataWriteLock(metaPath, async () => {
        let existing: Record<string, unknown> = {};
        try {
            const parsed = JSON.parse(await fs.readFile(metaPath, "utf8")) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                existing = parsed as Record<string, unknown>;
            }
        } catch {
            // Old stacks may not have metadata yet. A successful update can create it.
        }
        await fs.mkdir(path.dirname(metaPath), { recursive: true,
            mode: 0o700 });
        const temporaryPath = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(temporaryPath, JSON.stringify({ ...existing,
            lastUpdated: timestamp }), { encoding: "utf8",
            mode: 0o600 });
        await fs.rename(temporaryPath, metaPath);
    });
}

export function updateVerificationResult(status: ImageStatus): {
    verification: "verified" | "unverified";
    digest: string;
    error?: string;
} {
    if (status.error) {
        return {
            verification: "unverified",
            digest: "",
            error: `Mise à jour appliquée, mais le digest exécuté n'a pas pu être vérifié : ${status.error}`,
        };
    }
    if (status.hasUpdate) {
        return {
            verification: "unverified",
            digest: "",
            error: "Mise à jour Compose terminée, mais l'image exécutée ne correspond pas encore au digest attendu.",
        };
    }
    if (!status.localDigest) {
        return {
            verification: "unverified",
            digest: "",
            error: "Mise à jour appliquée, mais aucun digest local comparable n'est disponible.",
        };
    }
    return { verification: "verified",
        digest: status.localDigest };
}

// ─── Classe principale ────────────────────────────────────────────

export class ImageWatcher {
    private static _instance: ImageWatcher;
    private cronJob: ReturnType<typeof scheduleInTimezone> | null = null;
    private minuteCron: ReturnType<typeof scheduleInTimezone> | null = null;
    private immediateCron: ReturnType<typeof setInterval> | null = null;
    private cleanupCron: ReturnType<typeof scheduleInTimezone> | null = null;
    private _immediateCycleRunning = false;
    private immediateRemoteCache: Map<string, Promise<RemoteDigestInfo>> | null = null;
    private readonly registryCooldownUntil = new Map<string, number>();
    private baseUrl: string = "";
    private _pendingUpdatesRunning = false;
    private _checkRunning = false;
    private _updatingImages = new Set<string>();
    private _stackBulkApplying = false;
/* eslint-disable @stylistic/indent -- this legacy watcher uses two-space indentation */
  private manualBatch: ManualUpdateBatch = {
    running: false,
    total: 0,
    completed: 0,
    current: null,
    error: null,
  };

    /* eslint-enable @stylistic/indent */
    private readonly dataDir: string;
    private postUpdateQueue?: PostUpdateCleanupQueue;
    private postUpdateTimer?: ReturnType<typeof setInterval>;
    private readonly settingsPath: string;
    private readonly rollbackPath: string;
    private readonly updateHistoryPath: string;
    private readonly updateNotifications: ImageUpdateNotifications;
    private readonly externalStacks: ExternalStackManager;

    constructor(dataDir = DATA_DIR) {
        this.dataDir = dataDir;
        this.settingsPath = path.join(dataDir, "watcher-settings.json");
        this.rollbackPath = path.join(dataDir, "rollback-registry.json");
        this.updateHistoryPath = path.join(dataDir, "update-history.json");
        this.updateNotifications = new ImageUpdateNotifications(path.join(dataDir, "image-update-notifications.json"));
        this.externalStacks = new ExternalStackManager(dataDir, STACKS_DIR);
    }

    setBaseUrl(url: string): void {
        this.baseUrl = url;
    }

    settings: WatcherSettings = {
        enabled: false,
        intervalHours: 6,
        immediateCheckMinutes: DEFAULT_IMMEDIATE_CHECK_MINUTES,
        defaultAutoUpdateMode: "off",
        defaultScheduledTime: DEFAULT_SCHEDULED_TIME,
        discordWebhooks: [],
        credentials: [],
        notificationLang: "fr",
        autoUpdateConfig: {},
        pendingAutoUpdates: [],
        appriseServerUrl: "",
        appriseUrls: [],
        ignoredDigests: {},
        imagePlatform: "",
        globalUpdatePause: { enabled: false,
            until: null },
    };

    static getInstance(): ImageWatcher {
        if (!ImageWatcher._instance) {
            ImageWatcher._instance = new ImageWatcher();
        }
        return ImageWatcher._instance;
    }

    // ── Persistance ───────────────────────────────────────────────

    async loadSettings(): Promise<void> {
        try {
            const raw = await fs.readFile(this.settingsPath, "utf8");
            const data = JSON.parse(raw) as Record<string, unknown>;
            // Migration : ancien champ discordWebhook (string) → discordWebhooks (string[])
            if (typeof data.discordWebhook === "string" && !data.discordWebhooks) {
                data.discordWebhooks = data.discordWebhook ? [ data.discordWebhook ] : [];
                delete data.discordWebhook;
            }
            // Migration : autoUpdateImages (string[]) → autoUpdateConfig (Record)
            if (Array.isArray(data.autoUpdateImages) && !data.autoUpdateConfig) {
                data.autoUpdateConfig = {};
                for (const key of data.autoUpdateImages as string[]) {
                    (data.autoUpdateConfig as Record<string, AutoUpdateEntry>)[key] = {
                        mode: "immediate",
                    };
                }
                delete data.autoUpdateImages;
            }

            data.globalUpdatePause = normalizeUpdatePause(data.globalUpdatePause);
            if (data.autoUpdateConfig && typeof data.autoUpdateConfig === "object") {
                for (const value of Object.values(data.autoUpdateConfig as Record<string, AutoUpdateEntry>)) {
                    if (value && typeof value === "object") {
                        value.pause = normalizeUpdatePause(value.pause);
                    }
                }
            }
            this.settings = {
                ...this.settings,
                ...(data as Partial<WatcherSettings>),
                defaultScheduledTime: isScheduledTime(data.defaultScheduledTime) ? data.defaultScheduledTime : DEFAULT_SCHEDULED_TIME,
            };
        } catch {
            /* première utilisation */
        }
        if (![ "off", "immediate", "scheduled" ].includes(this.settings.defaultAutoUpdateMode)) {
            this.settings.defaultAutoUpdateMode = "off";
        }
        // Environment values override persisted defaults on startup only.
        const mode = process.env.DOCKGE_IMAGE_AUTO_UPDATE_MODE;
        const time = process.env.DOCKGE_IMAGE_AUTO_UPDATE_TIME;
        if (mode !== undefined) {
            if (![ "off", "immediate", "scheduled" ].includes(mode)) {
                throw new Error("Invalid DOCKGE_IMAGE_AUTO_UPDATE_MODE");
            }
            this.settings.defaultAutoUpdateMode = mode as WatcherSettings["defaultAutoUpdateMode"];
            if (mode !== "off") {
                this.settings.enabled = true;
            }
        }
        if (time !== undefined) {
            this.settings.defaultScheduledTime = resolveScheduledTime(time, DEFAULT_SCHEDULED_TIME);
        }
    }

    /** Resolve inheritance at execution time; never persist generated defaults as exceptions. */
    getAutoUpdateEntry(key: string): AutoUpdateEntry | undefined {
        return this.settings.autoUpdateConfig?.[key] ?? (this.settings.defaultAutoUpdateMode === "immediate"
            ? { mode: "immediate" }
            : this.settings.defaultAutoUpdateMode === "scheduled"
                ? { mode: "scheduled",
                    time: this.settings.defaultScheduledTime }
                : undefined);
    }

    private effectiveAutoUpdateConfig(): Record<string, AutoUpdateEntry> {
        const config = { ...this.settings.autoUpdateConfig };
        for (const key of imageStatusStore.keys()) {
            const entry = this.getAutoUpdateEntry(key);
            if (entry) {
                config[key] = entry;
            }
        }
        return config;
    }

    async saveSettings(partial: Partial<WatcherSettings>, runInitialCheck = true): Promise<void> {
        if (partial.defaultAutoUpdateMode !== undefined && ![ "off", "immediate", "scheduled" ].includes(partial.defaultAutoUpdateMode)) {
            throw new Error("Invalid default auto-update mode");
        }
        const defaultScheduledTime = resolveScheduledTime(partial.defaultScheduledTime, this.settings.defaultScheduledTime);
        this.settings = { ...this.settings,
            ...partial,
            defaultScheduledTime,
            immediateCheckMinutes: sanitizeImmediateCheckMinutes(partial.immediateCheckMinutes ?? this.settings.immediateCheckMinutes) };
        this.settings.credentials = this.settings.credentials.map((credential) => ({
            ...credential,
            registry: normalizeRegistryHost(credential.registry),
        }));
        await this.persistToFile();
        await syncDockerRegistryCredentials(this.settings.credentials, this.dataDir);
        this.restart(runInitialCheck);
    }

    /** Écrit les settings sur disque SANS redémarrer le watcher (usage interne) */
    private async persistToFile(): Promise<void> {
        await fs.mkdir(this.dataDir, { recursive: true });
        await fs.writeFile(this.settingsPath, JSON.stringify(this.settings, null, 2), { mode: 0o600 });
        await fs.chmod(this.settingsPath, 0o600).catch(() => {});
    }

    getSettingsSafe(): WatcherSettings {
        return {
            ...this.settings,
            credentials: this.settings.credentials.map((c) => ({
                ...c,
                token: "***",
            })),
        };
    }

    getRegistryCredentialHosts(): string[] {
        return [ ...new Set(this.settings.credentials.map((credential) => normalizeRegistryHost(credential.registry)).filter(Boolean)) ];
    }

    getRegistryCredential(registry: string): RegistryCredential | undefined {
        const normalized = normalizeRegistryHost(registry);
        const credential = this.settings.credentials.find((item) => normalizeRegistryHost(item.registry) === normalized);
        return credential ? { ...credential,
            registry: normalized } : undefined;
    }

    async importRegistryCredential(credential: RegistryCredential): Promise<void> {
        const registry = normalizeRegistryHost(credential.registry);
        const username = credential.username.trim();
        if (!registry || !username || !credential.token) {
            throw new Error("Invalid registry credential");
        }
        const credentials = this.settings.credentials.filter((item) => normalizeRegistryHost(item.registry) !== registry);
        credentials.push({ registry,
            username,
            token: credential.token });
        await this.saveSettings({ credentials });
    }

    getAutoUpdateState() {
        return {
            enabled: this.settings.enabled,
            defaultAutoUpdateMode: this.settings.defaultAutoUpdateMode,
            defaultScheduledTime: this.settings.defaultScheduledTime,
            autoUpdateConfig: this.settings.autoUpdateConfig ?? {},
            pendingAutoUpdates: this.settings.pendingAutoUpdates ?? [],
            updatingImages: [ ...this._updatingImages ],
            globalUpdatePause: normalizeUpdatePause(this.settings.globalUpdatePause),
        };
    }

    /** Resolve the Compose model on the instance that owns the stack. */
    private async resolveStackBulkComposeModel(stack: string) {
        const stacks = await collectWatchedComposeStacks(STACKS_DIR, this.externalStacks);
        const watched = stacks.get(stack);
        if (!watched) {
            throw new Error("Stack absente ou non accessible sur cette instance");
        }
        const command = composeExecInvocation(watched.composePath, [ "config", "--format", "json" ], watched.project, watched.configFiles, watched.workingDir, watched.envFiles);
        return parseResolvedComposeModel(await docker(command.args, { cwd: command.cwd,
            timeout: 30000 }));
    }

    /** Preview and apply use the same resolved Compose model and plan builder. */
    async previewStackBulkAutoUpdate(raw: unknown) {
        const request = validateStackBulkRequest(raw, this.settings.defaultScheduledTime);
        const model = await this.resolveStackBulkComposeModel(request.stack);
        return buildStackBulkPlan(request, model, this.settings.autoUpdateConfig ?? {}, { mode: this.settings.defaultAutoUpdateMode,
            time: this.settings.defaultScheduledTime });
    }

    /** Persist a policy batch once after rechecking Compose and settings, with a bulk-write guard. */
    async applyStackBulkAutoUpdate(raw: unknown) {
        const request: StackBulkRequest = validateStackBulkRequest(raw, this.settings.defaultScheduledTime);
        if (!request.previewToken) {
            throw new Error("Aperçu obligatoire avant application");
        }
        if (this._stackBulkApplying) {
            throw new Error("Une autre configuration groupée est déjà en cours");
        }
        if (this.isBusy()) {
            throw new Error("Une opération ImageWatcher est déjà en cours. Réessayer plus tard.");
        }
        this._stackBulkApplying = true;
        try {
            // The last awaited operation is Compose resolution. Token validation and the
            // in-memory settings change then run in the same event-loop turn.
            const model = await this.resolveStackBulkComposeModel(request.stack);
            if (this.isBusy()) {
                throw new Error("Une opération ImageWatcher a démarré : réessayer plus tard.");
            }
            const plan = buildStackBulkPlan(request, model, this.settings.autoUpdateConfig ?? {}, { mode: this.settings.defaultAutoUpdateMode,
                time: this.settings.defaultScheduledTime });
            if (request.previewToken !== plan.previewToken) {
                throw new Error("La stack ou ses réglages ont changé : actualiser l’aperçu");
            }
            if (!plan.changed) {
                return { ...plan,
                    applied: 0,
                    autoUpdateState: this.getAutoUpdateState() };
            }
            const config = { ...this.settings.autoUpdateConfig };
            const changes = new Set(plan.changes.map(change => change.key));
            for (const change of plan.changes) {
                if (request.mode === "inherit") {
                    delete config[change.key];
                } else if (request.mode === "off") {
                    config[change.key] = { mode: "off" };
                } else {
                    config[change.key] = request.mode === "scheduled"
                        ? { mode: "scheduled",
                            time: request.time }
                        : { mode: "immediate" };
                }
            }
            const pendingAutoUpdates = this.settings.pendingAutoUpdates.filter(key => !changes.has(key));
            await this.saveSettings({ autoUpdateConfig: config,
                pendingAutoUpdates,
                ...((request.mode === "immediate" || request.mode === "scheduled") && !this.settings.enabled ? { enabled: true } : {}) }, false);
            if (request.mode === "immediate") {
                // Sequential targeted checks avoid a large parallel pull burst.
                void (async () => {
                    for (const { key } of plan.changes) {
                        try {
                            await this.runImmediateCheck(key);
                        } catch (error) {
                            console.warn("[ImageWatcher] Bulk immediate check failed:", key, error);
                        }
                    }
                })();
            }
            return { ...plan,
                applied: plan.changed,
                autoUpdateState: this.getAutoUpdateState() };
        } finally {
            this._stackBulkApplying = false;
        }
    }

    isBusy(): boolean {
        return this._checkRunning || this._updatingImages.size > 0 || this.manualBatch.running;
    }

    /** Registry checks are read-only; only Docker-changing work blocks self-update. */
    hasDockerOperationInProgress(): boolean {
        return isDockerUpdateReservedBy("image-update") || this._updatingImages.size > 0 || (this.manualBatch.running && this.manualBatch.current !== null);
    }

    private reserveImageMutation(key: string): DockerUpdateReservation | null {
        if (isDockerCleanupActive()) {
            return null;
        }
        const reservation = tryReserveDockerUpdate("image-update");
        if (!reservation) {
            return null;
        }
        if (this._updatingImages.has(key)) {
            reservation.release();
            return null;
        }
        this._updatingImages.add(key);
        return reservation;
    }

/* eslint-disable @stylistic/indent -- this legacy watcher uses two-space indentation */
  getManualUpdateBatch(): {
    available: number;
    batch: ManualUpdateBatch;
  } {
    return {
      available: [ ...imageStatusStore.values() ].filter(isManualBatchCandidate).length,
      batch: { ...this.manualBatch },
    };
  }

  startManualUpdateBatch(): ManualUpdateBatch {
    if (this.manualBatch.running) {
      throw new Error("A batch update is already running");
    }
    if (this._checkRunning || this._updatingImages.size > 0) {
      throw new Error("An image check or update is already running");
    }
    if (BackupManager.getInstance().isBackupRunActive() || BackupManager.getInstance().isRestoreRunActive()) {
      throw new Error("A Restic backup or restore is already running");
    }
    const keys = [ ...imageStatusStore.entries() ]
      .filter(([ , status ]) => isManualBatchCandidate(status))
      .map(([ key ]) => key);
    if (keys.length === 0) {
      throw new Error("No applicable image update is available");
    }
    this.manualBatch = {
      running: true,
      total: keys.length,
      completed: 0,
      current: null,
      error: null,
    };
    void this.runManualUpdateBatch(keys);
    return { ...this.manualBatch };
  }

  private async captureBatchModels(keys: string[]): Promise<Map<string, string>> {
    const stacks = await collectWatchedComposeStacks(STACKS_DIR, this.externalStacks);
    const models = new Map<string, string>();
    for (const key of keys) {
      const stack = key.split("::")[0];
      if (models.has(stack)) {
        continue;
      }
      const watched = stacks.get(stack);
      if (!watched) {
        throw new Error("Stack unavailable during batch admission");
      }
      const invocation = composeExecInvocation(watched.composePath, [], watched.project, watched.configFiles, watched.workingDir, watched.envFiles);
      try {
        const transport = rolloutTransport(invocation.args, invocation.cwd);
        const model = JSON.parse(await transport.compose([ "config", "--format", "json" ], 30_000));
        models.set(stack, batchModelId(invocation.cwd, invocation.args, model));
      } catch {
        throw new Error("Cannot verify Compose configuration for batch update");
      }
    }
    return models;
  }

  private async runManualUpdateBatch(keys: string[]): Promise<void> {
    try {
      // Bind all queued targets before the first update. Never persist resolved
      // configuration or let a later edit silently authorize different hooks.
      const models = await this.captureBatchModels(keys);
      for (const key of keys) {
        this.manualBatch.current = key;
        if (BackupManager.getInstance().isBackupRunActive() || BackupManager.getInstance().isRestoreRunActive()) {
          throw new Error("A Restic backup or restore started during the batch");
        }
        const expected = models.get(key.split("::")[0]);
        if (!expected) {
          throw new Error("Missing batch configuration");
        }
        const success = await this.manualUpdate(key, true, expected);
        if (!success) {
          throw new Error(`Update failed, stack paused, or already in progress: ${key}`);
        }
        this.manualBatch.completed++;
      }
    } catch (error) {
      this.manualBatch.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.manualBatch.current = null;
      this.manualBatch.running = false;
    }
  }
    /* eslint-enable @stylistic/indent */

    // ── Cycle de vie ──────────────────────────────────────────────

    async startIfEnabled(): Promise<void> {
        await this.loadSettings();
        this.settings.credentials = this.settings.credentials.map((credential) => ({
            ...credential,
            registry: normalizeRegistryHost(credential.registry),
        }));
        await syncDockerRegistryCredentials(this.settings.credentials);
        await this.loadRollbackRegistry();
        await this._loadUpdateHistory();
        // Independent of registry scanning and of global image pruning.
        if (!this.postUpdateTimer) {
            this.postUpdateTimer = setInterval(() => {
                this.runPostUpdateCleanup().catch(error => log.error("post-update", String(error)));
            }, 60_000);
            this.postUpdateTimer.unref();
        }
        if (this.settings.enabled) {
            this.start();
        }
    }

    private async _loadUpdateHistory(): Promise<void> {
        try {
            const raw = await fs.readFile(this.updateHistoryPath, "utf8");
            const entries = JSON.parse(raw) as UpdateHistoryEntry[];
            updateHistoryStore.length = 0;
            updateHistoryStore.push(...entries.slice(0, UPDATE_HISTORY_MAX));
        } catch {
            /* première utilisation */
        }
    }

    async clearUpdateHistory(): Promise<void> {
        updateHistoryStore.length = 0;
        try {
            await fs.unlink(this.updateHistoryPath);
        } catch {
            /* ignore */
        }
    }

    start(runInitialCheck = true): void {
        this.stop();
        const intervalHours = sanitizeIntervalHours(this.settings.intervalHours);
        this.settings.intervalHours = intervalHours;
        const expr = `0 */${intervalHours} * * *`;
        console.log(
      `[ImageWatcher] Starting — check every ${intervalHours}h`,
        );
        this.cronJob = scheduleInTimezone(expr, () => this.runCheck());
        // Contrôle ciblé indépendant du scan global ; un intervalle nul le désactive.
        this.settings.immediateCheckMinutes = sanitizeImmediateCheckMinutes(this.settings.immediateCheckMinutes);
        if (this.settings.immediateCheckMinutes > 0) {
            this.immediateCron = setInterval(() => {
                this.runImmediateChecks().catch(console.error);
            }, this.settings.immediateCheckMinutes * 60_000);
        }
        // Cron minutaire pour appliquer les màj planifiées
        this.minuteCron = scheduleInTimezone("* * * * *", () =>
            this.applyPendingUpdates().catch(console.error),
        );
        // Cron horaire pour supprimer les anciennes images dont le rollback a expiré
        this.cleanupCron = scheduleInTimezone("0 * * * *", () =>
            this.cleanExpiredRollbacks().catch(console.error),
        );
        // Réconciliation immédiate des tags rollback expirés/orphelins au démarrage.
        this.cleanExpiredRollbacks().catch(console.error);
        // Check immédiat au démarrage, sauf quand l'appelant lance un contrôle ciblé.
        if (runInitialCheck) {
            this.runCheck().catch(console.error);
        }
    }

    stop(): void {
        this.cronJob?.stop();
        this.cronJob = null;
        this.minuteCron?.stop();
        this.minuteCron = null;
        if (this.immediateCron) {
            clearInterval(this.immediateCron);
        }
        this.immediateCron = null;
        this.cleanupCron?.stop();
        this.cleanupCron = null;
    }

    restart(runInitialCheck = true): void {
        this.settings.enabled ? this.start(runInitialCheck) : this.stop();
    }

    /** Remove only immediate targets proven absent from their current Compose model. */
    private async removeConfirmedMissingImmediateTargets(): Promise<void> {
        const config = this.settings.autoUpdateConfig ?? {};
        const immediate = immediateUpdateKeys(config);
        if (immediate.length === 0) {
            return;
        }

        let watchedStacks: Map<string, WatchedComposeStack>;
        try {
            watchedStacks = await collectWatchedComposeStacks(STACKS_DIR, this.externalStacks);
        } catch (error) {
            console.warn("[ImageWatcher] Targeted check reconciliation deferred:", error);
            return;
        }

        let registeredExternalStacks: Set<string>;
        try {
            registeredExternalStacks = new Set((await this.externalStacks.list()).map((registration) => registration.name));
        } catch (error) {
            console.warn("[ImageWatcher] Targeted check reconciliation deferred:", error);
            return;
        }

        const availability = new Map<string, ImmediateTargetAvailability>();
        for (const stack of new Set(immediate.map((key) => key.split("::", 1)[0]))) {
            const watched = watchedStacks.get(stack);
            if (!watched) {
                // An inaccessible external stack is skipped by collection; preserve it.
                availability.set(stack, registeredExternalStacks.has(stack) ? {} : { images: new Set() });
                continue;
            }
            availability.set(stack, { images: await inspectImagesForImmediateTarget(watched) });
        }

        const stale = confirmedMissingImmediateTargets(config, availability);
        if (stale.length === 0) {
            return;
        }
        const staleKeys = new Set(stale);
        const ignoredDigests = { ...(this.settings.ignoredDigests ?? {}) };
        for (const key of stale) {
            delete this.settings.autoUpdateConfig[key];
            delete ignoredDigests[key];
            imageStatusStore.delete(key);
        }
        this.settings.ignoredDigests = ignoredDigests;
        this.settings.pendingAutoUpdates = (this.settings.pendingAutoUpdates ?? []).filter((key) => !staleKeys.has(key));
        await this.persistToFile();
        console.info(`[ImageWatcher] ${stale.length} stale targeted check(s) removed.`);
    }

    /** Avoid overlapping a targeted cycle with a full scan or manual updates. */
    private async runImmediateChecks(): Promise<void> {
        if (!this.settings.enabled || this._checkRunning || this._immediateCycleRunning ||
            this.manualBatch.running || this._updatingImages.size > 0) {
            return;
        }
        await this.removeConfirmedMissingImmediateTargets();
        const keys = immediateUpdateKeys(this.effectiveAutoUpdateConfig());
        if (keys.length === 0) {
            return;
        }
        this._immediateCycleRunning = true;
        this.immediateRemoteCache = new Map();
        const startedAt = Date.now();
        let checked = 0;
        let updated = 0;
        let pending = 0;
        let failures = 0;
        try {
            for (const key of keys) {
                if (!this.settings.enabled || this._checkRunning || this.manualBatch.running) {
                    break;
                }
                checked++;
                try {
                    const result = await this.runImmediateCheck(key);
                    if (imageStatusStore.get(key)?.error) {
                        failures++;
                    } else if (result === "updated") {
                        updated++;
                    } else if (result === "pending") {
                        pending++;
                    }
                } catch (error) {
                    failures++;
                    console.warn(`[ImageWatcher] Targeted check ${key} failed:`, error);
                }
            }
        } finally {
            const uniqueManifests = this.immediateRemoteCache?.size ?? 0;
            const durationSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);
            console.log(
                `[ImageWatcher] Targeted check (${this.settings.immediateCheckMinutes} min) : ${checked}/${keys.length} service(s), ` +
                `${uniqueManifests} unique manifest(s), ${updated} update(s), ` +
                `${pending} pending, ${failures} error(s), ${durationSeconds} s`,
            );
            this.immediateRemoteCache = null;
            this._immediateCycleRunning = false;
        }
    }

    // ── Check principal ───────────────────────────────────────────

/* eslint-disable @stylistic/indent -- this legacy watcher uses two-space indentation */
  async runImmediateCheck(key: string): Promise<"up-to-date" | "updated" | "pending" | "skipped"> {
    const sepIdx = key.indexOf("::");
    if (sepIdx <= 0) {
      throw new Error("Clé image invalide");
    }
    const stack = key.slice(0, sepIdx);
    const image = key.slice(sepIdx + 2);
    const cfg = this.getAutoUpdateEntry(key);
    if (!cfg || cfg.mode !== "immediate" || isDockgeEnhancedImage(image)) {
      return "skipped";
    }

    const initialPolicy = JSON.stringify([ cfg.mode, cfg.time ]);
    const watchedStacks = await collectWatchedComposeStacks(STACKS_DIR, this.externalStacks);
    const watched = watchedStacks.get(stack);
    if (!watched) {
      throw new Error(`Stack introuvable: ${stack}`);
    }

    const images = await extractImagesFromCompose(
      watched.composePath,
      watched.project,
      watched.configFiles,
      watched.workingDir,
      watched.envFiles,
    );
    if (!images.includes(image)) {
      throw new Error(`Image introuvable dans la stack: ${image}`);
    }

    const status = await this.checkOneImage(image, stack, watched);
    const skippedDigests = this.settings.ignoredDigests?.[key] ?? [];
    if (status.remoteDigest && skippedDigests.includes(status.remoteDigest)) {
      status.hasUpdate = false;
      status.ignoredDigest = status.remoteDigest;
    }
    imageStatusStore.set(key, status);
    if (status.error) {
      return "pending";
    }
    if (!status.hasUpdate) {
      return "up-to-date";
    }

    if (isUpdatePaused(this.settings.globalUpdatePause) || isUpdatePaused(cfg.pause)) {
      return "pending";
    }
    const globalWindowPolicy = await automaticImageUpdateWindowPolicy();
    // Settings may have changed while the registry request was in flight.
    if (this.settings.autoUpdateConfig?.[key]?.mode === "ignored") {
      imageStatusStore.set(key, { ...status,
        ignored: true,
        hasUpdate: false });
      return "skipped";
    }
    if (globalWindowPolicy.window && !globalWindowPolicy.open) {
      this.settings.pendingAutoUpdates = [ ...new Set([ ...(this.settings.pendingAutoUpdates ?? []), key ]) ];
      await this.persistToFile();
      return "pending";
    }

    const livePolicy = this.getAutoUpdateEntry(key);
    if (JSON.stringify([ livePolicy?.mode, livePolicy?.time ]) !== initialPolicy || isUpdatePaused(livePolicy?.pause)) {
      return "pending";
    }
    const batch = automaticWorkflowBatch([ status ], new Map([[ key, initialPolicy ]]));
    batch.discoverImmediate = true;
    const updated = await this.performAutoUpdate(status, watched, "immediate", false, undefined, batch);
    const completed = batch.completedStatuses.length ? batch.completedStatuses : updated ? [ status ] : [];
    if (completed.length && (this.settings.discordWebhooks.length > 0 || this.settings.appriseServerUrl)) {
      await this.notify(completed, completed.length, completed, this.effectiveAutoUpdateConfig(), globalWindowPolicy.window);
    }
    return completed.length ? "updated" : "pending";
  }

    /* eslint-enable @stylistic/indent */
    async runCheck(): Promise<ImageStatus[]> {
        if (this._checkRunning || this._immediateCycleRunning || this.manualBatch.running) {
            console.log("[ImageWatcher] Check already running, skipped.");
            return [];
        }
        this._checkRunning = true;
        try {
            return await this.runCheckCycle();
        } finally {
            this._checkRunning = false;
        }
    }

    private async runCheckCycle(): Promise<ImageStatus[]> {
        log.info("image-watcher", "Image check started");
        const results: ImageStatus[] = [];

        let watchedStacks: Map<string, WatchedComposeStack>;
        try {
            watchedStacks = await collectWatchedComposeStacks(STACKS_DIR, this.externalStacks);
        } catch {
            console.error(`[ImageWatcher] Unable to read ${STACKS_DIR}`);
            return [];
        }

        // Collecte les clés traitées ce cycle pour purger les entrées obsolètes
        const processedKeys = new Set<string>();
        // Map stack → compose pour l'auto-update
        const composeByStack = new Map<string, WatchedComposeStack>();

        for (const [ stack, watched ] of watchedStacks) {
            try {
                const composePath = watched.composePath;
                composeByStack.set(stack, watched);

                const images = await extractImagesFromCompose(composePath, watched.project, watched.configFiles, watched.workingDir, watched.envFiles);
                if (images.length === 0) {
                    console.log(
            `[ImageWatcher] ${stack}: no image found in ${composePath}`,
                    );
                }
                for (const image of images) {
                    const key = `${stack}::${image}`;
                    processedKeys.add(key);
                    const cfg = this.getAutoUpdateEntry(key);
                    if (cfg?.mode === "ignored") {
                        const prev = imageStatusStore.get(key);
                        const ignored: ImageStatus = prev
                            ? { ...prev,
                                ignored: true,
                                hasUpdate: false }
                            : {
                                image,
                                stack,
                                localDigest: "",
                                remoteDigest: "",
                                hasUpdate: false,
                                lastChecked: new Date().toISOString(),
                                ignored: true,
                            };
                        imageStatusStore.set(key, ignored);
                        continue;
                    }
                    const status = await this.checkOneImage(image, stack, watched);
                    // Digest ignoré → on supprime le flag hasUpdate pour ce cycle
                    const skipped = this.settings.ignoredDigests?.[key] ?? [];
                    if (status.remoteDigest && skipped.includes(status.remoteDigest)) {
                        status.hasUpdate = false;
                        status.ignoredDigest = status.remoteDigest;
                    }
                    results.push(status);
                    imageStatusStore.set(key, status);
                }
            } catch (err) {
                console.error(
          `[ImageWatcher] Error processing stack "${stack}":`,
          err,
                );
            }
        }

        // Supprime les entrées du store qui ne correspondent plus à aucune image active
        for (const key of imageStatusStore.keys()) {
            if (!processedKeys.has(key)) {
                imageStatusStore.delete(key);
            }
        }

        const updates = results.filter((r) => r.hasUpdate && !r.error);

        // ── Auto-update ───────────────────────────────────────────
        const autoUpdateConfig = this.effectiveAutoUpdateConfig();
        const currentPending = new Set(this.settings.pendingAutoUpdates ?? []);

        const toApplyNow: Array<{ status: ImageStatus;
            mode: "immediate" | "scheduled";
            policySignature: string }> = [];
        const newlyPending: string[] = [];

        const globalPaused = isUpdatePaused(this.settings.globalUpdatePause);
        const globalWindowPolicy = await automaticImageUpdateWindowPolicy();
        for (const r of updates) {
            if (isDockgeEnhancedImage(r.image)) {
                continue;
            }
            const key = `${r.stack}::${r.image}`;
            const cfg = autoUpdateConfig[key];
            if (globalPaused || isUpdatePaused(cfg?.pause)) {
                continue;
            }
            const action = resolveAutomaticImageUpdateAction(
                cfg,
                isMandatoryManagedUpdate(r),
                globalWindowPolicy.window,
                globalWindowPolicy.open,
                currentPending.has(key),
            );
            if (action === "immediate" || action === "scheduled") {
                toApplyNow.push({ status: r,
                    mode: action,
                    policySignature: JSON.stringify([ cfg?.mode, cfg?.time ]) });
            } else if (action === "pending") {
                newlyPending.push(key);
            }
        }

        // Enregistre les nouvelles màj en attente (sans restart — watcher déjà actif)
        if (newlyPending.length > 0) {
            const merged = [ ...new Set([ ...currentPending, ...newlyPending ]) ];
            this.settings.pendingAutoUpdates = merged;
            await this.persistToFile();
            console.log(
        `[ImageWatcher] ${newlyPending.length} image(s) queued for scheduled update`,
            );
        }

        // Applique les màj immédiates
        const autoUpdated: ImageStatus[] = [];
        const workflowBatch = automaticWorkflowBatch(toApplyNow.map(item => item.status),
            new Map(toApplyNow.map(item => [ `${item.status.stack}::${item.status.image}`, item.policySignature ])));
        for (const item of toApplyNow) {
            const watched = composeByStack.get(item.status.stack);
            if (watched) {
                const success = await this.performAutoUpdate(
                    item.status,
                    watched,
                    item.mode,
                    false,
                    undefined,
                    workflowBatch,
                );
                if (success) {
                    autoUpdated.push(item.status);
                }
            }
        }

        // Notifications après les màj auto, pour tout signaler en un seul embed
        if (
            updates.length > 0 &&
      (this.settings.discordWebhooks.length > 0 ||
        this.settings.appriseServerUrl)
        ) {
            await this.notify(
                updates,
                results.length,
                autoUpdated,
                this.effectiveAutoUpdateConfig(),
                globalWindowPolicy.window,
            );
        }

        console.log(
      `[ImageWatcher] ${results.length} image(s) checked, ` +
        `${updates.length} update(s) available` +
        (autoUpdated.length
            ? `, ${autoUpdated.length} immediate update(s) completed`
            : "") +
        (newlyPending.length
            ? `, ${newlyPending.length} scheduled update(s) pending`
            : ""),
        );
        return results;
    }

    /** Capture each scheduled slot and retry lock deferrals on subsequent minute ticks. */
    private async applyPendingUpdates(now = new Date()): Promise<void> {
        if (this._pendingUpdatesRunning) {
            return;
        }
        this._pendingUpdatesRunning = true;
        try {
            await this.runPendingUpdates(now);
        } finally {
            this._pendingUpdatesRunning = false;
        }
    }

    private async runPendingUpdates(now: Date): Promise<void> {
        const previousPending = this.settings.pendingAutoUpdates ?? [];
        const pending = previousPending.filter(key => !isDockgeEnhancedImage(key.slice(key.indexOf("::") + 2)));
        if (pending.length !== previousPending.length) {
            this.settings.pendingAutoUpdates = pending;
            for (const key of previousPending) {
                if (!pending.includes(key)) {
                    delete this.settings.pendingAutoUpdateDue?.[key];
                }
            }
            await this.persistToFile();
        }
        if (pending.length === 0) {
            return;
        }

        const clock = schedulingClock(now);
        const currentTime = `${String(clock.hour).padStart(2, "0")}:${String(clock.minute).padStart(2, "0")}`;

        if (isUpdatePaused(this.settings.globalUpdatePause)) {
            return;
        }

        const globalWindowPolicy = await automaticImageUpdateWindowPolicy(now);
        if (globalWindowPolicy.window && !globalWindowPolicy.open) {
            return;
        }

        const due = this.settings.pendingAutoUpdateDue ??= {};
        const signature = (key: string) => JSON.stringify([
            this.getAutoUpdateEntry(key)?.mode,
            this.getAutoUpdateEntry(key)?.time,
        ]);
        let invalidated = false;
        for (const key of Object.keys(due)) {
            if (!pending.includes(key) || due[key] !== signature(key)) {
                delete due[key];
                invalidated = true;
            }
        }
        if (invalidated) {
            await this.persistToFile();
        }
        const toApply = pending.filter((key) => {
            const cfg = this.getAutoUpdateEntry(key);
            const sepIdx = key.indexOf("::");
            if (sepIdx === -1 || isUpdatePaused(cfg?.pause)) {
                return false;
            }
            const mandatory = isMandatoryManagedUpdate({
                stack: key.slice(0, sepIdx),
                image: key.slice(sepIdx + 2),
            });
            return pendingAutomaticImageUpdateMayRun(
                cfg,
                mandatory,
                globalWindowPolicy.window,
                globalWindowPolicy.open,
                currentTime,
                due[key] === signature(key),
            );
        });
        if (toApply.length === 0) {
            return;
        }

        // Persist eligibility before any mutation; a restart must not lose a deferred slot.
        for (const key of toApply) {
            due[key] = signature(key);
        }
        await this.persistToFile();

        console.log(
      `[ImageWatcher] Scheduled update at ${currentTime} : ${toApply.length} image(s)`,
        );

        const applied: ImageStatus[] = [];
        const watchedStacks = await collectWatchedComposeStacks(STACKS_DIR, this.externalStacks);
        const workflowBatch = automaticWorkflowBatch(toApply.map(key => {
            const separator = key.indexOf("::");
            return imageStatusStore.get(key) ?? { stack: key.slice(0, separator),
                image: key.slice(separator + 2),
                hasUpdate: true,
                localDigest: "",
                remoteDigest: "",
                lastChecked: "" };
        }), new Map(toApply.map(key => [ key, due[key] ])));
        for (const key of toApply) {
            if (this.manualBatch.running) {
                break;
            }
            const liveWindow = await automaticImageUpdateWindowPolicy();
            if (liveWindow.window && !liveWindow.open) {
                break;
            }
            const sepIdx = key.indexOf("::");
            if (sepIdx === -1) {
                continue;
            }
            const stack = key.slice(0, sepIdx);
            const image = key.slice(sepIdx + 2);
            const cfg = this.getAutoUpdateEntry(key);
            if (!this.settings.pendingAutoUpdates.includes(key) || due[key] !== signature(key) ||
                cfg?.mode === "ignored" || isUpdatePaused(cfg?.pause) || isUpdatePaused(this.settings.globalUpdatePause)) {
                continue;
            }

            // Trouve le fichier compose (stack native ou externe)
            const watched = watchedStacks.get(stack);
            if (!watched) {
                this.settings.pendingAutoUpdates = this.settings.pendingAutoUpdates.filter(k => k !== key);
                delete due[key];
                await this.persistToFile();
                continue;
            }

            // Récupère le statut connu ou fait un check rapide
            const status: ImageStatus = imageStatusStore.get(key) ?? {
                image,
                stack,
                localDigest: "",
                remoteDigest: "",
                hasUpdate: true,
                lastChecked: new Date().toISOString(),
            };

            let deferred = false;
            const success = await this.performAutoUpdate(
                status,
                watched,
                "scheduled",
                false,
                () => {
                    deferred = true;
                },
                workflowBatch,
            );
            if (!deferred) {
                this.settings.pendingAutoUpdates = this.settings.pendingAutoUpdates.filter(k => k !== key);
                delete due[key];
                await this.persistToFile();
            }
            if (success) {
                applied.push(status);
            }
        }

        if (
            applied.length > 0 &&
      (this.settings.discordWebhooks.length > 0 ||
        this.settings.appriseServerUrl)
        ) {
            await this.notify(
                applied,
                applied.length,
                applied,
                this.effectiveAutoUpdateConfig(),
            );
        }
    }

    private async resolveImageUpdatePlan(
        composePath: string,
        image: string,
        project?: string,
        configFiles?: string[],
        workingDir?: string,
        envFiles?: string[],
    ): Promise<{ services: string[];
        recreateArgs: string[] }> {
        const configCommand = composeExecInvocation(composePath, [ "config", "--format", "json" ], project, configFiles, workingDir, envFiles);
        try {
            const stdout = await docker(configCommand.args, { cwd: configCommand.cwd,
                timeout: 30_000 });
            assertNoUpdateWorkflow(JSON.parse(stdout) as WorkflowModel);
            const plan = buildImageUpdateComposePlan(stdout, image);
            // Namespace dependents are recreated too, even for a different selected image.
            assertNoDockgeRecreation(stdout, plan.recreateArgs);
            return plan;
        } catch (error) {
            throw composeModelReadError(error);
        }
    }

    private async touchUpdatedStackMetadata(stack: string, watched: WatchedComposeStack): Promise<void> {
        await touchImageUpdatedStackMetadata(this.dataDir, stack, watched);
    }

    /** Tire et redémarre une image via docker compose. Retourne true si succès. */
    private async performAutoUpdate(
        status: ImageStatus,
        watched: WatchedComposeStack,
        mode: "immediate" | "scheduled" | "manual" = "immediate",
        respectPaused = false,
        onDeferred?: () => void,
        workflowBatch?: AutomaticWorkflowBatch,
    ): Promise<boolean> {
        if (mode !== "manual" && workflowBatch?.handled.has(status.stack)) {
            if (workflowBatch.deferred.has(status.stack)) {
                onDeferred?.();
            }
            return workflowBatch.completed.has(`${status.stack}::${status.image}`);
        }
        // Last line of defence for stale scheduled work and direct/manual callers.
        if (isDockgeEnhancedImage(status.image)) {
            if (mode === "manual") {
                throw new Error(SELF_UPDATE_REQUIRED);
            }
            return false;
        }
        try {
            return await withStackMutation(path.resolve(watched.workingDir ?? path.dirname(watched.composePath)),
                () => this.performReservedAutoUpdate(status, watched, mode, respectPaused, onDeferred, workflowBatch), mode === "manual" ? "image-update" : "auto-update");
        } catch (error) {
            if (error instanceof Error && error.message.startsWith("Another operation is active on this stack")) {
                onDeferred?.();
                return false;
            }
            throw error;
        }
    }

    private async performReservedAutoUpdate(
        status: ImageStatus,
        watched: WatchedComposeStack,
        mode: "immediate" | "scheduled" | "manual",
        respectPaused: boolean,
        onDeferred?: () => void,
        workflowBatch?: AutomaticWorkflowBatch,
    ): Promise<boolean> {
        const key = `${status.stack}::${status.image}`;
        const { composePath, project, configFiles, workingDir, envFiles } = watched;
        // Read live settings, never the policy captured when a batch was selected.
        // This also excludes stale manual-batch candidates and managed Dozzle.
        const ignored = () => {
            const entry = this.getAutoUpdateEntry(key);
            return entry?.mode === "ignored" || (mode !== "manual" &&
                (entry?.mode === "off" || (!entry && !isMandatoryManagedUpdate(status))));
        };
        if (ignored()) {
            return false;
        }
        const reservation = this.reserveImageMutation(key);
        if (!reservation) {
            onDeferred?.();
            console.log(`[ImageWatcher] Auto-update ${key} deferred: another Docker update is running.`);
            return false;
        }
        const oldDigest = status.localDigest ?? "";
        try {
            if (await isSelfUpdateBlockingImageMutations(this.dataDir)) {
                onDeferred?.();
                console.log(`[ImageWatcher] Auto-update ${key} deferred: a Dockge-Enhanced update is running.`);
                return false;
            }
/* eslint-disable @stylistic/indent -- this legacy watcher uses two-space indentation */
    if (mode !== "manual" || respectPaused) {
      const pausedCommand = composeExecInvocation(composePath, [ "ps", "--status", "paused", "--services" ], project, configFiles, workingDir, envFiles);
      try {
        const pausedServices = await docker(pausedCommand.args, {
          cwd: pausedCommand.cwd,
          timeout: 15000,
        });
        if (pausedServices.trim()) {
          console.log("[ImageWatcher] Auto-update postponed for paused stack", status.stack);
          return false;
        }
      } catch (error) {
        console.warn("[ImageWatcher] Could not check paused state; postponing update:", status.stack, error);
        return false;
      }
    } /* eslint-enable @stylistic/indent */
            const result = await this.performImageWorkflow(status, watched, mode, workflowBatch, onDeferred, respectPaused);
            if (result !== null) {
                return result;
            }
            const { services, recreateArgs } = await this.resolveImageUpdatePlan(
                composePath,
                status.image,
                project,
                configFiles,
                workingDir,
                envFiles,
            );
            await portabaseFor(this.dataDir).beforeUpdate(status.stack);
            const runningCommand = composeExecInvocation(composePath, [ "ps", "--status", "running", "--services" ], project, configFiles, workingDir, envFiles);
            const rolloutInvocation = composeExecInvocation(composePath, [], project, configFiles, workingDir, envFiles);
            const baseCompose = rolloutTransport(rolloutInvocation.args, rolloutInvocation.cwd).compose;
            let checkedCompose = baseCompose;
            const rolloutCompose: ComposeRun = (...args) => checkedCompose(...args);
            const rolloutTargets = recreateArgs.slice(1).filter(arg => !arg.startsWith("-"));
            const rollout = await prepareRollout(rolloutCompose, (args, timeout) => docker(args, { timeout }), rolloutTargets, { stateDir: path.join(this.dataDir, "rolling-updates"),
                projectPath: path.resolve(workingDir ?? path.dirname(composePath)) });
            const runningServices = await docker(runningCommand.args, { cwd: runningCommand.cwd,
                timeout: 15_000 });
            const stoppedTargets = missingRunningComposeTargets(recreateArgs, runningServices);
            if (stoppedTargets.length > 0) {
                console.log(`[ImageWatcher] Update deferred for ${key}: stopped or absent services: ${stoppedTargets.join(", ")}`);
                return false;
            }
            console.log(
        `[ImageWatcher] Auto-update: ${status.stack}/${status.image} (services: ${services.join(", ")})`,
            );
            // Capture l'image *exécutée* : le tag local peut avoir changé quand
            // plusieurs stacks partagent :latest. Un seul rollback ID est pris
            // en charge ; avec plusieurs versions actives, pas de faux rollback.
            let oldImageId = "";
            try {
                const runningIds = await runningComposeImageIds(status.image, watched);
                const distinct = [ ...new Set(runningIds) ];
                if (distinct.length === 1) {
                    oldImageId = distinct[0];
                } else if (distinct.length === 0) {
                    const ref = withExplicitTag(status.image);
                    const stdout = await docker([ "image", "inspect", "--format", "{{.Id}}", ref ], { timeout: 10000 });
                    oldImageId = stdout.trim();
                } else {
                    console.warn("[ImageWatcher] Rollback unavailable: %s is running multiple image versions", key);
                }
            } catch (error) {
                console.warn("[ImageWatcher] Unable to capture pre-update image for %s :", key, error);
            }

            // Rolling services have their own replica/health/draining verification.
            const ordinaryTargets = rolloutTargets.filter(service => !rollout?.services.includes(service) && !rollout?.managedServices.includes(service));
            const runDocker = (args: string[], timeout: number) => docker(args, { timeout });
            const postUpdate = await capturePostUpdateSnapshot(rolloutCompose, runDocker, services);
            const verificationTargets = await captureServiceImageTargets(rolloutCompose, runDocker, ordinaryTargets);
            const pullCommand = composeExecInvocation(composePath, [ "pull", ...services ], project, configFiles, workingDir, envFiles);
            if (rollout && !oldImageId) {
                throw new Error("Rolling update requires a single identifiable previous image for rollback");
            }
            if (ignored()) {
                return false;
            }
            protectPendingPull(key, withExplicitTag(status.image), "", this.dataDir);
            await docker(pullCommand.args, {
                cwd: pullCommand.cwd,
                timeout: 600000,
            });
            const pulled = await getLocalImageInfo(status.image);
            if (!pulled.imageId) {
                throw new ImageUpdateVerificationError("Cannot inspect the downloaded image", "unverified");
            }
            protectPendingPull(key, withExplicitTag(status.image), pulled.imageId, this.dataDir);
            await resolveServiceImageTargets(verificationTargets, runDocker);
            await resolvePostUpdateTargets(postUpdate, runDocker);
            const guarded = await protectedCompose(status.stack, baseCompose, runDocker, rolloutTargets, postUpdate).catch((err) => {
                if (!(err instanceof SecurityHold)) {
                    throw err;
                }
                console.info("[ImageWatcher] Update deferred by image security check");
                throw new UpdateWorkflowDeferredError();
            });
            checkedCompose = guarded;
            // Recheck immediately before up: a service may have stopped during pull.
            const stillRunning = await docker(runningCommand.args, { cwd: runningCommand.cwd,
                timeout: 15_000 });
            const stoppedAfterPull = missingRunningComposeTargets(recreateArgs, stillRunning);
            if (stoppedAfterPull.length > 0) {
                console.log(`[ImageWatcher] Update deferred for ${key}: services stopped during pull: ${stoppedAfterPull.join(", ")}`);
                return false;
            }
            // A pull already in progress is allowed to finish, but must not
            // recreate a service whose policy changed to ignored meanwhile.
            if (ignored()) {
                return false;
            }
            let retirementDeferred = false;
            await this.retainPostUpdateImages(postUpdate.filter(snapshot => snapshot.targetImageId !== snapshot.oldImageId), { ...watched,
                name: status.stack });
            if (rollout) {
                retirementDeferred = (await rollout.execute(() => !ignored(), guarded.reviewed)).pending.length > 0;
            }
            if (ordinaryTargets.length) {
                if (ignored()) {
                    return false;
                }
                await recreateAndVerify(verificationTargets, rolloutCompose, runDocker, () => !ignored());
            }
            // Recheck pour mettre à jour le digest dans le store
            const newStatus = await this.checkOneImage(status.image, status.stack, watched);
            imageStatusStore.set(key, newStatus);
            const verification = retirementDeferred ? { digest: "",
                verification: "unverified" as const,
                error: "Rolling update applied; old connections are draining. Retirement continues automatically." } : updateVerificationResult(newStatus);
            if (!retirementDeferred && verification.verification !== "verified") {
                throw new ImageUpdateVerificationError(verification.error ?? "Image update could not be verified",
                    newStatus.hasUpdate && !newStatus.error ? "failed" : "unverified");
            }
            if (!retirementDeferred) {
                await this.touchUpdatedStackMetadata(status.stack, watched);
                releasePendingPull(key, this.dataDir);
                await this.retainPostUpdateImages(await verifiedPostUpdateSnapshots(postUpdate, rolloutCompose, runDocker), { ...watched,
                    name: status.stack }, true);
            } else {
                // New replicas are healthy/routed; old containers and the durable
                // rollout lock still prevent cleanup until draining has finished.
                await this.retainPostUpdateImages(postUpdate, { ...watched,
                    name: status.stack }, true);
            }
            console.log(
        `[ImageWatcher] Auto-update ${retirementDeferred ? "waiting for drain" : "completed"}: ${status.stack}/${status.image}`,
            );
            await this._recordUpdateHistory({
                timestamp: new Date().toISOString(),
                stack: status.stack,
                image: status.image,
                oldDigest,
                newDigest: verification.digest,
                mode,
                success: !retirementDeferred,
                verification: verification.verification,
                ...(retirementDeferred ? { retirementDeferred: true } : {}),
                error: verification.error,
            });

            return !retirementDeferred;
        } catch (e) {
            if (e instanceof UpdateWorkflowDeferredError) {
                workflowBatch?.deferred.add(status.stack);
                onDeferred?.();
                console.info("[ImageWatcher] Update workflow deferred:", status.stack);
                return false;
            }
            const errMsg = e instanceof Error ? e.message : String(e);
            console.error(
                "[ImageWatcher] Auto-update failed:",
                status.stack,
                status.image,
                e,
            );
            await this._recordUpdateHistory({
                timestamp: new Date().toISOString(),
                stack: status.stack,
                image: status.image,
                oldDigest,
                newDigest: "",
                mode,
                success: false,
                ...(e instanceof ImageUpdateVerificationError && e.verification === "unverified" ? { verification: "unverified" as const } : {}),
                error: errMsg,
            });

            return false;
        } finally {
            this._updatingImages.delete(key);
            reservation.release();
        }
    }

    /** Uses the same workflow engine as stack Update, under the caller's stack and Docker reservations. */
    private async performImageWorkflow(
        status: ImageStatus,
        watched: WatchedComposeStack,
        mode: "immediate" | "scheduled" | "manual",
        suppliedBatch?: AutomaticWorkflowBatch,
        onDeferred?: () => void,
        respectPaused = false,
    ): Promise<boolean | null> {
        const initialEntry = this.getAutoUpdateEntry(`${status.stack}::${status.image}`);
        const batch = suppliedBatch ?? automaticWorkflowBatch([ status ], new Map([
            [ `${status.stack}::${status.image}`, JSON.stringify([ initialEntry?.mode, initialEntry?.time ]) ],
        ]));
        const invocation = composeExecInvocation(watched.composePath, [], watched.project, watched.configFiles, watched.workingDir, watched.envFiles);
        const transport = rolloutTransport(invocation.args, invocation.cwd);
        let model: WorkflowModel;
        try {
            model = JSON.parse(await transport.compose([ "config", "--format", "json" ], 30_000)) as WorkflowModel;
        } catch {
            throw new Error("Unable to read the Compose model for an image update workflow");
        }
        if (watched.batchModel && batchModelId(invocation.cwd, invocation.args, model) !== watched.batchModel) {
            throw new Error("Compose changed since batch admission. Review the stack and restart the batch.");
        }
        const workflow = parseUpdateWorkflow(model);
        if (!workflow) {
            return null;
        }
        if (workflow.services.some(service => isDockgeEnhancedImage(String(model.services[service].image)))) {
            throw new Error(SELF_UPDATE_REQUIRED);
        }
        batch.handled.add(status.stack);
        if (mode !== "manual" && !workflow.automatic) {
            assertNoUpdateWorkflow(model);
        }
        if ((!suppliedBatch || batch.discoverImmediate) && mode === "immediate") {
            // A targeted five-minute check can discover one image first. Check its immediate
            // siblings before entering maintenance, so the cycle does not restart the stack per image.
            for (const image of new Set(workflow.services.map(service => String(model.services[service].image)))) {
                const key = `${status.stack}::${image}`;
                const entry = this.getAutoUpdateEntry(key);
                if (image !== status.image && entry?.mode === "immediate" && !isUpdatePaused(entry.pause)) {
                    batch.policySignatures!.set(key, JSON.stringify([ entry.mode, entry.time ]));
                    const candidate = await this.checkOneImage(image, status.stack, watched);
                    imageStatusStore.set(key, candidate);
                    batch.candidates.push(candidate);
                }
            }
        }
        const candidates: ImageStatus[] = [];
        for (const candidate of batch.candidates.filter(item => item.stack === status.stack && (item.hasUpdate || item.error))) {
            // Registry state is process-local. A persisted due slot after restart must not
            // install a digest the administrator ignored while this instance was offline.
            const current = candidate.remoteDigest && !candidate.error ? candidate : await this.checkOneImage(candidate.image, candidate.stack, watched);
            if (current.error) {
                batch.deferred.add(status.stack);
                onDeferred?.();
                return false;
            }
            candidates.push(current);
        }
        if (batch.policySignatures && candidates.some(candidate => {
            const key = `${candidate.stack}::${candidate.image}`;
            const entry = this.getAutoUpdateEntry(key);
            return JSON.stringify([ entry?.mode, entry?.time ]) !== batch.policySignatures!.get(key);
        })) {
            throw new UpdateWorkflowDeferredError();
        }
        const policy = (candidate: ImageStatus) => this.getAutoUpdateEntry(`${candidate.stack}::${candidate.image}`) ??
            (isMandatoryManagedUpdate(candidate) ? { mode: "immediate" as const } : undefined);
        const policies = new Map<string, string>();
        const selected = candidates.filter(candidate => {
            const key = `${candidate.stack}::${candidate.image}`;
            const entry = policy(candidate);
            // A deliberate image update works with automatic updates disabled. It
            // selects this image only; automatic runs still group eligible siblings.
            if (!candidate.hasUpdate || candidate.error || entry?.mode === "ignored" ||
                (mode !== "manual" && (!entry || entry.mode === "off")) ||
                ((mode !== "manual" || respectPaused) && isUpdatePaused(entry?.pause)) ||
                (candidate.remoteDigest && this.settings.ignoredDigests?.[key]?.includes(candidate.remoteDigest))) {
                return false;
            }
            policies.set(key, JSON.stringify(entry));
            return true;
        });
        if (!selected.length) {
            return false;
        }
        const selectedImages = new Set(selected.map(candidate => candidate.image));
        for (const image of selectedImages) {
            const matches = findComposeServicesByImage(model, image);
            if (!matches.length || matches.some(service => !workflow.services.includes(service))) {
                throw new Error("Image update workflow must include every service using a selected image");
            }
            if (matches.some(service => composeLabelIsFalse(model.services[service].labels as Record<string, unknown> | undefined, LABEL_IMAGEUPDATES_CHECK))) {
                throw new Error("Image update workflow cannot update an image excluded by a service label");
            }
        }
        const pullServices = workflow.services.filter(service => selectedImages.has(String(model.services[service].image)));
        const targets = new Map<string, { imageId: string;
            digest: string;
            repoDigests: string[] }>();
        const pullImages = new Map(pullServices.map(service => {
            const candidate = selected.find(item => item.image === model.services[service].image)!;
            if (!/^sha256:[a-f0-9]{64}$/.test(candidate.remoteDigest)) {
                throw new UpdateWorkflowDeferredError();
            }
            const repository = candidate.image.split("@")[0].replace(/:[^/:]+$/, "");
            return [ service, `${repository}@${candidate.remoteDigest}` ];
        }));
        const validate = async () => {
            const window = mode !== "manual" ? await automaticImageUpdateWindowPolicy() : undefined;
            if (BackupManager.getInstance().isBackupRunActive() || BackupManager.getInstance().isRestoreRunActive() ||
                (mode !== "manual" && (!this.settings.enabled || isUpdatePaused(this.settings.globalUpdatePause) || (window?.window && !window.open))) ||
                selected.some(candidate => {
                    const key = `${candidate.stack}::${candidate.image}`;
                    const entry = policy(candidate);
                    return JSON.stringify(entry) !== policies.get(key) ||
                        ((mode !== "manual" || respectPaused) && isUpdatePaused(entry?.pause)) ||
                        Boolean([ candidate.remoteDigest, ...(targets.get(candidate.image)?.repoDigests ?? []) ]
                            .some(digest => this.settings.ignoredDigests?.[key]?.includes(digest)));
                })) {
                throw new UpdateWorkflowDeferredError();
            }
        };
        await validate();
        const snapshots = await capturePostUpdateSnapshot(transport.compose, transport.docker, workflow.services);
        const changed = () => snapshots.filter(snapshot => snapshot.targetImageId && snapshot.targetImageId !== snapshot.oldImageId);
        const audit = async (phase: string, success = true) => AuditLogger.getInstance().log({
            action: "stack.update_workflow" + (phase ? ".phase" : ""),
            category: "stack",
            targetType: "stack",
            target: status.stack,
            username: "ImageWatcher",
            status: success ? "success" : "failure",
            metadata: { mode,
                ...(phase ? { phase } : {}) },
        });
        try {
            let recoveryOperation: string | undefined;
            await runUpdateWorkflow({ ...transport,
                model,
                workflow,
                journal: workflowJournalPath(this.dataDir, invocation.cwd),
                pullServices,
                pullImages,
                validate,
                beforePull: () => portabaseFor(this.dataDir).beforeUpdate(status.stack),
                onPulled: async images => {
                    await approveWorkflow(status.stack, model, images, snapshots);
                    for (const candidate of selected) {
                        const service = pullServices.find(name => model.services[name].image === candidate.image)!;
                        const imageId = images.get(service)!;
                        const info = await getLocalImageInfo(candidate.image, imageId);
                        // Inspect the immutable config ID, never the mutable tag. An approved
                        // manifest must be tied to the artifact actually pulled before maintenance hooks.
                        if (info.imageId !== imageId || !info.repoDigests.includes(candidate.remoteDigest) ||
                            this.settings.ignoredDigests?.[`${candidate.stack}::${candidate.image}`]?.includes(candidate.remoteDigest)) {
                            throw new UpdateWorkflowDeferredError();
                        }
                        targets.set(candidate.image, { imageId,
                            digest: candidate.remoteDigest,
                            // Other RepoDigests can be historical aliases of the same config ID.
                            // Only this immutable pull's approved manifest identifies this attempt.
                            repoDigests: [ candidate.remoteDigest ] });
                    }
                    for (const snapshot of snapshots) {
                        snapshot.targetImageId = images.get(snapshot.service);
                    }
                },
                beforePublish: async operation => {
                    recoveryOperation = operation;
                    await this.retainPostUpdateImages(changed(), { ...watched,
                        name: status.stack }, false, true, operation);
                },
                progress: phase => audit(phase),
            });
            await this.touchUpdatedStackMetadata(status.stack, watched);
            await this.retainPostUpdateImages(await verifiedPostUpdateSnapshots(changed(), transport.compose, transport.docker), { ...watched,
                name: status.stack }, true, true, recoveryOperation);
            await audit("");
            for (const candidate of selected) {
                const key = `${candidate.stack}::${candidate.image}`;
                const deployed = targets.get(candidate.image)!;
                // Registry freshness is separate from the engine's verified immutable receipt.
                try {
                    imageStatusStore.set(key, await this.checkOneImage(candidate.image, candidate.stack, watched));
                } catch {
                    imageStatusStore.set(key, { ...candidate,
                        localDigest: deployed.digest,
                        error: "Update verified; registry refresh unavailable" });
                }
                await this._recordUpdateHistory({ timestamp: new Date().toISOString(),
                    stack: candidate.stack,
                    image: candidate.image,
                    oldDigest: candidate.localDigest ?? "",
                    newDigest: deployed.digest,
                    mode,
                    success: true,
                    verification: "verified" });
                batch.completed.add(key);
                batch.completedStatuses.push(candidate);
            }
            return batch.completed.has(`${status.stack}::${status.image}`);
        } catch (error) {
            if (!(error instanceof UpdateWorkflowDeferredError)) {
                await audit("", false);
            }
            throw error;
        }
    }

    private async _recordUpdateHistory(entry: UpdateHistoryEntry): Promise<void> {
        updateHistoryStore.unshift(entry);
        if (updateHistoryStore.length > UPDATE_HISTORY_MAX) {
            updateHistoryStore.splice(UPDATE_HISTORY_MAX);
        }
        try {
            await fs.mkdir(this.dataDir, { recursive: true });
            await fs.writeFile(
                this.updateHistoryPath,
                JSON.stringify(updateHistoryStore, null, 2),
            );
        } catch {
            /* non bloquant */
        }
    }

    // ── Ignore digest ─────────────────────────────────────────────────

    async ignoreDigest(key: string, digest: string): Promise<void> {
        const ignoredDigests = { ...(this.settings.ignoredDigests ?? {}) };
        const existing = ignoredDigests[key] ?? [];
        if (!existing.includes(digest)) {
            existing.push(digest);
        }
        ignoredDigests[key] = existing;
        // Mise à jour du store immédiatement sans redémarrer le watcher
        this.settings = { ...this.settings,
            ignoredDigests };
        const current = imageStatusStore.get(key);
        if (current && current.remoteDigest === digest) {
            imageStatusStore.set(key, {
                ...current,
                hasUpdate: false,
                ignoredDigest: digest,
            });
        }
        await this.persistToFile();
    }

    async clearIgnoredDigests(key: string): Promise<void> {
        const ignoredDigests = { ...(this.settings.ignoredDigests ?? {}) };
        delete ignoredDigests[key];
        this.settings = { ...this.settings,
            ignoredDigests };
        const current = imageStatusStore.get(key);
        if (current?.ignoredDigest) {
            const [ stack, image ] = key.split("::");
            if (stack && image) {
                imageStatusStore.set(key, await this.checkOneImage(image, stack));
            } else {
                const { ignoredDigest: _, ...rest } = current;
                imageStatusStore.set(key, { ...rest,
                    hasUpdate: false });
            }
        }
        await this.persistToFile();
    }

    // ── Manual update (on-demand from UI) ─────────────────────────────

    async manualUpdate(key: string, respectPaused = false, batchModel?: string): Promise<boolean> {
        const sepIdx = key.indexOf("::");
        if (sepIdx === -1) {
            throw new Error("Invalid key format — expected 'stack::image'");
        }
        const stack = key.slice(0, sepIdx);
        const image = key.slice(sepIdx + 2);

        if (isDockgeEnhancedImage(image)) {
            throw new Error(SELF_UPDATE_REQUIRED);
        }

        const status = imageStatusStore.get(key);
        if (!status || status.stack !== stack || status.image !== image) {
            throw new Error("Image status not found; run an image check first");
        }
        if (!status.hasUpdate || status.error) {
            throw new Error("No applicable update is available for this image");
        }

        const watchedStacks = await collectWatchedComposeStacks(STACKS_DIR, this.externalStacks);
        const watched = watchedStacks.get(stack);
        if (!watched) {
            throw new Error(`Stack "${stack}" not found`);
        }

        return this.performAutoUpdate(status, { ...watched,
            batchModel }, "manual", respectPaused);
    }

    // ── Rollback ──────────────────────────────────────────────────────

    private cleanupQueue(): PostUpdateCleanupQueue {
        this.postUpdateQueue ??= new PostUpdateCleanupQueue(this.dataDir, async entry => {
            const { AutoPruneManager, ImageRemovalProtectedError } = await import("./auto-prune-manager");
            const { DockerCleanupManager } = await import("../docker-prune-service");
            const manager = AutoPruneManager.getInstance();
            const exclusions = [ ...manager.getSettings().unusedExclusions,
                ...(DockerCleanupManager.getInstance().getSettings().exclusions.images ?? []) ];
            try {
                const inspected = await manager.assertImageRemovalAllowed(entry.imageId);
                if (!inspected) {
                    return { outcome: "absent" };
                }
                const removed = await manager.removePhysicalImageSafely(inspected, entry.references, exclusions);
                return { outcome: removed ? "removed" : "absent" };
            } catch (error) {
                if (error instanceof ImageRemovalProtectedError) {
                    return { outcome: "protected",
                        reason: error.outcome };
                }
                throw error;
            }
        });
        return this.postUpdateQueue;
    }

    async runPostUpdateCleanup(): Promise<void> {
        const now = Date.now();
        const due = this.cleanupQueue().snapshot().some(entry => ![ "removed", "absent" ].includes(entry.outcome) && entry.dueAt <= now);
        if (!due && ![ ...rollbackStore.values() ].some(entry => Date.parse(entry.expiresAt) <= now)) {
            return;
        }
        const { getSelfUpdateBlocker } = await import("../self-update/operation-guard");
        const { hasActiveStackMutations } = await import("../stack-mutation");
        const { isDockerBuildActive } = await import("../docker-operation-state");
        if (hasActiveStackMutations() || isDockerBuildActive() || await getSelfUpdateBlocker()) {
            return;
        }
        await this.cleanExpiredRollbacks();
        if (!tryStartDockerCleanup()) {
            return;
        }
        const reservation = tryReserveDockerUpdate("image-update");
        try {
            if (!reservation || await isSelfUpdateBlockingImageMutations(this.dataDir)
                || await getSelfUpdateBlocker({ ownsImageReservation: true }) || hasActiveStackMutations() || isDockerBuildActive()) {
                return;
            }
            await this.cleanupQueue().run();
        } finally {
            reservation?.release();
            finishDockerCleanup();
        }
    }

    /** Shared by manual stack/service actions and automatic ImageWatcher updates. */
    async retainPostUpdateImages(snapshots: PostUpdateSnapshot[], watched: WatchedComposeStack & { name: string }, completed = false, workflowRecovery = false, workflowOperation?: string): Promise<void> {
        const now = Date.now();
        for (const snapshot of snapshots) {
            if (snapshot.policy.rollback) {
                const parts = [ watched.name, snapshot.image, snapshot.service ];
                if (workflowRecovery) {
                    parts.push(path.resolve(watched.workingDir ?? path.dirname(watched.composePath)), workflowOperation ?? "");
                }
                const identity = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
                await this.saveRollbackEntry({ key: `${workflowRecovery ? "workflow" : "post-update"}::${identity.slice(0, 40)}`,
                    ...(workflowRecovery ? { workflowRecovery: true,
                        workflowOperation } : {}),
                    image: snapshot.image,
                    stack: watched.name,
                    composePath: watched.composePath,
                    project: watched.project,
                    configFiles: watched.configFiles,
                    workingDir: watched.workingDir,
                    envFiles: watched.envFiles,
                    composeBaseArgs: watched.composeBaseArgs,
                    service: snapshot.service,
                    services: [ snapshot.service ],
                    oldImageId: snapshot.oldImageId,
                    updatedAt: new Date(now).toISOString(),
                    expiresAt: new Date(now + ROLLBACK_RETENTION_MS).toISOString() });
            }
            if (completed && snapshot.oldImageId !== snapshot.targetImageId) {
                this.cleanupQueue().enqueue({ stack: watched.name,
                    service: snapshot.service,
                    imageId: snapshot.oldImageId,
                    references: [ snapshot.image ] }, snapshot.policy, now);
            }
        }
    }

    private async loadRollbackRegistry(): Promise<void> {
        try {
            const raw = await fs.readFile(this.rollbackPath, "utf8");
            const entries = JSON.parse(raw) as RollbackEntry[];
            rollbackStore.clear();
            for (const e of entries) {
                // Les entrées expirées doivent rester visibles jusqu'au passage du
                // nettoyeur, sinon leurs tags Docker subsistent indéfiniment.
                rollbackStore.set(e.key, e);
            }
            console.log(
        `[ImageWatcher] Rollback registry loaded — ${rollbackStore.size} entry/entries active`,
            );
        } catch {
            /* première utilisation */
        }
    }

    private rollbackWrites: Promise<void> = Promise.resolve();

    private async saveRollbackRegistry(): Promise<void> {
        const entries = [ ...rollbackStore.values() ];
        const write = this.rollbackWrites.then(() => atomicWriteJson(this.rollbackPath, entries));
        this.rollbackWrites = write.catch(() => {});
        await write;
    }

    private async saveRollbackEntry(entry: RollbackEntry): Promise<void> {
    // Si une entrée existe déjà pour cette clé (double màj dans la fenêtre), retire l'ancien tag
        const existing = rollbackStore.get(entry.key);
        if (existing) {
            try {
                await docker([ "tag", existing.oldImageId, `dockge-retained-${existing.oldImageId.replace(/^sha256:/, "")}:keep` ], { timeout: 10000 });
                await docker([ "rmi", rollbackTag(existing.key) ], { timeout: 10000 });
            } catch {}
        }
        rollbackStore.set(entry.key, entry);
        await this.saveRollbackRegistry();
        // Tague l'ancienne image pour la protéger des `docker image prune`
        try {
            await docker([ "tag", entry.oldImageId, rollbackTag(entry.key) ], { timeout: 10000 });
        } catch {
            /* non-bloquant — l'image sera juste non protégée */
        }
        const exp = new Date(entry.expiresAt).toLocaleString("fr-FR");
        console.log(
      `[ImageWatcher] Rollback available for ${entry.key} until ${exp}`,
        );
    }

    async cleanExpiredRollbacks(): Promise<void> {
        if (!tryStartDockerCleanup()) {
            console.log("[ImageWatcher] Rollback expiry deferred — Docker cleanup already running");
            return;
        }
        const reservation = tryReserveDockerUpdate("image-update");
        if (!reservation) {
            finishDockerCleanup();
            console.log("[ImageWatcher] Rollback expiry deferred — a Docker update is running");
            return;
        }
        try {
            if (await isSelfUpdateBlockingImageMutations(this.dataDir)) {
                console.log("[ImageWatcher] Rollback expiry deferred — a Dockge-Enhanced update is running");
                return;
            }
            const now = new Date();
            let changed = false;
            for (const [ key, entry ] of rollbackStore) {
                if (new Date(entry.expiresAt) <= now && !pendingWorkflowRecovery(entry, this.dataDir)) {
                    rollbackStore.delete(key);
                    changed = true;
                }
            }
            if (changed) {
                await this.saveRollbackRegistry();
            }
            const retired = await reconcileRollbackKeepTags(this.dataDir, now.getTime());
            if (retired.length) {
                console.log(`[ImageWatcher] ${retired.length} expired/orphaned keep tag(s) removed`);
            }
        } finally {
            reservation.release();
            finishDockerCleanup();
        }
    }

    async performRollback(key: string): Promise<void> {
        const entry = rollbackStore.get(key);
        if (!entry) {
            throw new Error("Aucune entrée de rollback pour cette image");
        }
        if (isDockgeEnhancedImage(entry.image)) {
            throw new Error(SELF_UPDATE_REQUIRED);
        }
        return withStackMutation(path.resolve(entry.workingDir ?? path.dirname(entry.composePath)), () => this.performReservedRollback(key), "rollback");
    }

    private async performReservedRollback(key: string): Promise<void> {
        const entry = rollbackStore.get(key);
        if (!entry) {
            throw new Error("Aucune entrée de rollback pour cette image");
        }
        if (entry.workflowRecovery) {
            throw new Error("This image is retained for workflow recovery");
        }
        if (new Date() > new Date(entry.expiresAt)) {
            rollbackStore.delete(key);
            await this.saveRollbackRegistry();
            throw new Error("Fenêtre de rollback expirée (24h dépassées)");
        }
        const reservation = this.reserveImageMutation(key);
        if (!reservation) {
            throw new Error("Une autre opération Docker de mise à jour est en cours");
        }
        try {
            if (await isSelfUpdateBlockingImageMutations(this.dataDir)) {
                throw new Error("Une mise à jour de Dockge-Enhanced est en cours");
            }

            const image = withExplicitTag(entry.image);
            const services = entry.services?.length ? entry.services : entry.service ? [ entry.service ] : [];
            const invocation = (args: string[]) => {
                if (entry.composeBaseArgs) {
                    if (entry.composeBaseArgs[0] !== "compose" || !entry.composeBaseArgs.every(arg => typeof arg === "string")) {
                        throw new Error("Invalid saved Compose invocation");
                    }
                    return { args: [ ...entry.composeBaseArgs, ...args ],
                        cwd: entry.workingDir ?? path.dirname(entry.composePath) };
                }
                return composeExecInvocation(entry.composePath, args, entry.project, entry.configFiles, entry.workingDir, entry.envFiles);
            };
            console.log(
                `[ImageWatcher] Rollback: ${entry.stack}/${entry.image} → ${entry.oldImageId.slice(0, 19)}`,
            );

            let recreateArgs = [ "up", "-d" ];
            const configCommand = invocation([ "config", "--format", "json" ]);
            try {
                const output = await docker(configCommand.args, { cwd: configCommand.cwd,
                    timeout: 30_000 });
                assertNoUpdateWorkflow(JSON.parse(output) as WorkflowModel);
                if (services.length > 0) {
                    recreateArgs = buildRollbackComposeRecreateArgs(output, services);
                }
            } catch (error) {
                throw composeModelReadError(error);
            }

            // Re-tag l'ancienne image pour lui redonner son nom (détache la nouvelle)
            await docker([ "tag", entry.oldImageId, image ], { timeout: 30000 });
            // Retire le tag de protection — l'image est de nouveau la production active
            try {
                await docker([ "rmi", rollbackTag(entry.key) ], { timeout: 10000 });
            } catch {}
            // Redémarre le container avec l'ancienne image
            const upCommand = invocation(recreateArgs);
            await docker(upCommand.args, {
                cwd: upCommand.cwd,
                timeout: recreateTimeoutMs(),
            });

            rollbackStore.delete(key);
            await this.saveRollbackRegistry();

            // Met à jour le status dans le store
            const newStatus = await this.checkOneImage(entry.image, entry.stack);
            imageStatusStore.set(`${entry.stack}::${entry.image}`, newStatus);
            console.log(
                `[ImageWatcher] Rollback completed: ${entry.stack}/${entry.image}`,
            );
        } finally {
            this._updatingImages.delete(key);
            reservation.release();
        }
    }

    async deleteRollbackEntry(key: string): Promise<void> {
        const entry = rollbackStore.get(key);
        if (!entry) {
            return;
        }
        if (entry.workflowRecovery) {
            throw new Error("This image is retained for workflow recovery");
        }
        if (!tryStartDockerCleanup()) {
            throw new Error("Une autre opération Docker est en cours");
        }
        const reservation = tryReserveDockerUpdate("image-update");
        try {
            if (!reservation || await isSelfUpdateBlockingImageMutations(this.dataDir)) {
                throw new Error("Une mise à jour de Dockge-Enhanced est en cours");
            }
            const { getSelfUpdateBlocker } = await import("../self-update/operation-guard");
            const { hasActiveStackMutations } = await import("../stack-mutation");
            const { isDockerBuildActive } = await import("../docker-operation-state");
            if (isDockerBuildActive() || hasActiveStackMutations() || await getSelfUpdateBlocker({ ownsImageReservation: true })) {
                throw new Error("Une autre opération Docker est en cours");
            }
            this._updatingImages.add(key);
            const { AutoPruneManager } = await import("./auto-prune-manager");
            const { DockerCleanupManager } = await import("../docker-prune-service");
            const manager = AutoPruneManager.getInstance();
            const exclusions = [ ...manager.getSettings().unusedExclusions,
                ...(DockerCleanupManager.getInstance().getSettings().exclusions.images ?? []) ];
            // Release only this rollback's retention, without editing its durable
            // registry first. Other services, containers and recovery stay protected.
            const released = { key,
                imageId: entry.oldImageId,
                stack: entry.stack,
                services: entry.services ?? (entry.service ? [ entry.service ] : []) };
            const inspected = await manager.assertImageRemovalAllowed(entry.oldImageId, released);
            if (inspected) {
                await manager.removePhysicalImageSafely(inspected, [ entry.image ], exclusions, released);
            }
            rollbackStore.delete(key);
            await this.saveRollbackRegistry();
        } finally {
            this._updatingImages.delete(key);
            reservation?.release();
            finishDockerCleanup();
        }
    }

    private async checkOneImage(
        image: string,
        stack: string,
        watched?: WatchedComposeStack,
    ): Promise<ImageStatus> {
        const status: ImageStatus = {
            image,
            stack,
            localDigest: "",
            remoteDigest: "",
            hasUpdate: false,
            lastChecked: new Date().toISOString(),
        };
        try {
            let localInfo = await getLocalImageInfo(image);
            const missingLocalTag = !localInfo.imageId;
            if (missingLocalTag && watched) {
                // A container keeps its immutable image even after its tag was removed.
                const runningIds = await runningComposeImageIds(image, watched);
                if (runningIds.length) {
                    localInfo = await getLocalImageInfo(image, runningIds[0]);
                }
            }
            const preferredPlatform =
                this.settings.imagePlatform ||
        (localInfo.platform ? platformToString(localInfo.platform) : "");
            const registry = normalizeImage(image).registry;
            const cooldownUntil = this._immediateCycleRunning ? (this.registryCooldownUntil.get(registry) ?? 0) : 0;
            if (cooldownUntil > Date.now()) {
                status.error = `Registry ${registry} en limitation de débit jusqu'à ${new Date(cooldownUntil).toISOString()}`;
                return status;
            }
            let remoteInfo: RemoteDigestInfo;
            try {
                const fetchRemote = () => getRemoteDigest(image, this.settings.credentials, preferredPlatform);
                const cache = this.immediateRemoteCache;
                remoteInfo = await (cache
                    ? reuseCyclePromise(cache, JSON.stringify([ image, preferredPlatform ]), fetchRemote)
                    : fetchRemote());
            } catch (error) {
                if (this._immediateCycleRunning && axios.isAxiosError(error)) {
                    const response = error.response;
                    const delay = registryRateLimitCooldownMs(response?.status ?? 0, response?.headers?.["retry-after"]);
                    if (delay > 0) {
                        this.registryCooldownUntil.set(registry, Date.now() + delay);
                    }
                }
                throw error;
            }

            status.remoteDigest = remoteInfo.platformDigest || remoteInfo.digest;

            // Self-update pulls an immutable digest and can leave the Compose tag
            // pointing at the previous image. The badge must follow the running
            // service, not that stale tag (also when the tag no longer exists).
            const workflowOwned = watched && await fs.access(workflowJournalPath(this.dataDir,
                path.resolve(watched.workingDir ?? path.dirname(watched.composePath)))).then(() => true, () => false);
            if (watched && (isDockgeEnhancedImage(image) || workflowOwned)) {
                const runningIds = [ ...new Set(await runningComposeImageIds(image, watched)) ];
                if (runningIds.length) {
                    const runningImages: LocalImageInfo[] = [];
                    for (const id of runningIds) {
                        const info = await getLocalImageInfo(image, id);
                        if (!info.comparable) {
                            throw new Error("Unable to verify the running image digest");
                        }
                        runningImages.push(info);
                    }
                    const outdated = runningImages.find(info => !info.repoDigests.some(digest =>
                        digestEquals(digest, remoteInfo.platformDigest) || digestEquals(digest, remoteInfo.indexDigest)));
                    status.hasUpdate = !!outdated;
                    status.localDigest = (outdated ?? runningImages[0]).digest;
                    return status;
                }
            }

            const comparableLocalDigests =
                localInfo.repoDigests.length > 0
                    ? localInfo.repoDigests
                    : localInfo.digest
                        ? [ localInfo.digest ]
                        : [];

            const localMatchesRemote =
                comparableLocalDigests.some((digest) =>
                    digestEquals(digest, remoteInfo.platformDigest),
                ) ||
        comparableLocalDigests.some((digest) =>
            digestEquals(digest, remoteInfo.indexDigest),
        );

            status.localDigest =
                comparableLocalDigests.find((digest) =>
                    digestEquals(digest, remoteInfo.platformDigest),
                ) ??
        comparableLocalDigests.find((digest) =>
            digestEquals(digest, remoteInfo.indexDigest),
        ) ??
        localInfo.digest;

            if (!localInfo.comparable) {
                // Untagging can also erase RepoDigests. A real running image plus a
                // resolved registry target is sufficient to repair the missing tag;
                // never compare a Docker config ID to a manifest digest.
                if (missingLocalTag && watched && localInfo.imageId && status.remoteDigest) {
                    status.hasUpdate = true;
                    return status;
                }
                status.hasUpdate = false;
                if (!localMatchesRemote) {
                    status.error = localInfo.digest
                        ? `Digest local non comparable pour l'image ${image} (${localInfo.source})`
                        : `Aucun digest local comparable pour l'image ${image}. Elle peut avoir été construite, chargée ou retaggée localement.`;
                }
                return status;
            }

            // Docker peut déjà avoir déplacé le tag `latest` vers la nouvelle image
            // alors qu'une autre stack exécute toujours l'ancienne image. Comparer
            // l'ID immuable des conteneurs au tag local, mais seulement si le digest
            // du tag est lui-même cohérent avec la registry.
            let runningDrift = false;
            if (localMatchesRemote && watched && localInfo.imageId && !image.includes("@sha256:")) {
                try {
                    const runningIds = await runningComposeImageIds(image, watched);
                    runningDrift = hasRunningImageDrift(localInfo.imageId, runningIds);
                } catch (error) {
                    // Ne pas inventer un état « à jour » si l'inspection est impossible.
                    status.error = `Impossible de vérifier les conteneurs de ${stack}: ${error instanceof Error ? error.message : String(error)}`;
                    return status;
                }
            }
            // RepoDigests peut contenir le manifest plateforme ou l'index multi-arch.
            status.hasUpdate = missingLocalTag || (comparableLocalDigests.length > 0 && !localMatchesRemote) || runningDrift;
        } catch (e: unknown) {
            status.error = imageCheckErrorMessage(image, e);
            console.warn(`[ImageWatcher] ${stack}/${image}: ${status.error}`);
        }
        return status;
    }

    private async notify(
        updates: ImageStatus[],
        totalChecked: number,
        autoUpdated: ImageStatus[] = [],
        cfg: Record<string, AutoUpdateEntry> = {},
        globalWindow: AutomaticImageUpdateWindow | null = null,
    ): Promise<void> {
        for (const webhook of new Set(this.settings.discordWebhooks)) {
            await this.updateNotifications.dispatch([ "discord", webhook ], updates, autoUpdated, selected =>
                this.sendUpdateNotification(selected, totalChecked, autoUpdated, cfg, globalWindow, webhook))
                .catch(() => console.error("[ImageWatcher] Discord delivery or receipt persistence failed; retrying on the next check."));
        }
        if (new AppriseNotifier(this.settings.appriseServerUrl, this.settings.appriseUrls).isConfigured) {
            await this.updateNotifications.dispatch(
                [ "apprise", this.settings.appriseServerUrl, ...[ ...this.settings.appriseUrls ].sort() ],
                updates, autoUpdated, selected =>
                    this.sendUpdateNotification(selected, totalChecked, autoUpdated, cfg, globalWindow),
            ).catch(() => console.error("[ImageWatcher] Apprise delivery or receipt persistence failed; retrying on the next check."));
        }
    }

    private async sendUpdateNotification(
        updates: ImageStatus[],
        totalChecked: number,
        autoUpdated: ImageStatus[],
        cfg: Record<string, AutoUpdateEntry>,
        globalWindow: AutomaticImageUpdateWindow | null,
        discordWebhook?: string,
    ): Promise<boolean> {
        const discordNotifier =
            discordWebhook
                ? new DiscordNotifier(discordWebhook)
                : null;
        const appriseNotifier = !discordWebhook && this.settings.appriseServerUrl
            ? new AppriseNotifier(
                this.settings.appriseServerUrl,
                this.settings.appriseUrls,
            )
            : null;
        const uiUrl = this.baseUrl || null;
        const lang = await getNotificationLang();
        const locale = getNotificationLocale(lang);
        const t = (fr: string, en: string, es: string, zhCN: string) => notificationText(lang, fr, en, es, zhCN);
        const hostname: string = (await Settings.get("primaryHostname")) || "";
        const hostnamePrefix = hostname ? `[${hostname}] ` : "";
        const footerHost = hostname ? ` · ${hostname}` : "";

        const autoUpdatedKeys = new Set(
            autoUpdated.map((u) => `${u.stack}::${u.image}`),
        );
        const notAuto = updates.filter(
            (u) => !autoUpdatedKeys.has(`${u.stack}::${u.image}`),
        );
        const scheduledKeys = new Set(notAuto
            .filter((u) => (this.settings.pendingAutoUpdates ?? []).includes(`${u.stack}::${u.image}`)
        || cfg[`${u.stack}::${u.image}`]?.mode === "scheduled")
            .map((u) => `${u.stack}::${u.image}`));
        const scheduled = notAuto.filter((u) => scheduledKeys.has(`${u.stack}::${u.image}`));
        const manual = notAuto.filter(
            (u) => !scheduledKeys.has(`${u.stack}::${u.image}`),
        );

        // Titre selon ce qui s'est passé
        let title: string;
        if (autoUpdated.length > 0 && notAuto.length === 0) {
            title = `${hostnamePrefix}${t(
        `✅ ${autoUpdated.length} image(s) mise(s) à jour automatiquement`,
        `✅ ${autoUpdated.length} image(s) auto-updated`,
        `✅ ${autoUpdated.length} imagen(es) actualizada(s) automáticamente`,
        `✅ ${autoUpdated.length} 个镜像已自动更新`,
            )}`;
        } else if (autoUpdated.length > 0) {
            const parts = [
                autoUpdated.length > 0
                    ? `${autoUpdated.length} ${t("auto", "auto", "auto", "自动")}`
                    : "",
                scheduled.length > 0
                    ? `${scheduled.length} ${t("planifiée(s)", "scheduled", "programada(s)", "计划")}`
                    : "",
                manual.length > 0
                    ? `${manual.length} ${t("manuelle(s)", "manual", "manual(es)", "手动")}`
                    : "",
            ]
                .filter(Boolean)
                .join(", ");
            title = `${hostnamePrefix}${t(
        `🐳 ${updates.length} mise(s) à jour — ${parts}`,
        `🐳 ${updates.length} update(s) — ${parts}`,
        `🐳 ${updates.length} actualización(es) — ${parts}`,
        `🐳 ${updates.length} 个更新 — ${parts}`,
            )}`;
        } else {
            title = `${hostnamePrefix}${t(
        `🐳 ${updates.length} mise(s) à jour disponible(s)`,
        `🐳 ${updates.length} update(s) available`,
        `🐳 ${updates.length} actualización(es) disponible(s)`,
        `🐳 ${updates.length} 个更新可用`,
            )}`;
        }

        const makeField = (u: ImageStatus, wasAutoUpdated: boolean) => {
            const key = `${u.stack}::${u.image}`;
            const entry = cfg[key];
            const isPending = (this.settings.pendingAutoUpdates ?? []).includes(key);
            const isSched = !wasAutoUpdated && (isPending || entry?.mode === "scheduled");
            return {
                name: wasAutoUpdated
                    ? `✅ \`${u.image}\``
                    : isSched
                        ? `🕐 \`${u.image}\``
                        : `🔄 \`${u.image}\``,
                value:
          `${t("Stack", "Stack", "Stack", "堆栈")} : **${u.stack}**\n` +
          (wasAutoUpdated
              ? t("Mise à jour immédiate effectuée.", "Immediate update applied.", "Actualización inmediata aplicada.", "已执行即时更新。")
              : isSched
                  ? globalWindow
                      ? t(
                    `Mise à jour mise en attente du créneau global **${globalWindow.start}–${globalWindow.end}**.`,
                    `Update queued for the global **${globalWindow.start}–${globalWindow.end}** window.`,
                    `Actualización en espera de la ventana global **${globalWindow.start}–${globalWindow.end}**.`,
                    `更新已排队，等待全局时段 **${globalWindow.start}–${globalWindow.end}**。`,
                      )
                      : t(
                    `Mise à jour planifiée à **${entry!.time}**.`,
                    `Scheduled update at **${entry!.time}**.`,
                    `Actualización programada a las **${entry!.time}**.`,
                    `计划于 **${entry!.time}** 更新。`,
                      )
                  : `${t("Distant", "Remote", "Remoto", "远程")} : \`${u.remoteDigest.slice(0, 19)}…\`\n` +
                (u.localDigest
                    ? `${t("Local", "Local", "Local", "本地")}   : \`${u.localDigest.slice(0, 19)}…\``
                    : t(
                        "⚠️ Image non présente localement",
                        "⚠️ Image not present locally",
                        "⚠️ La imagen no está disponible localmente",
                        "⚠️ 本地不存在该镜像",
                    ))),
                inline: false,
            };
        };

        const description =
      `${totalChecked} ${t("image(s) vérifiée(s)", "image(s) checked", "imagen(es) comprobada(s)", "个镜像已检查")} · ${new Date().toLocaleString(locale)}\n` +
      (notAuto.length > 0
          ? uiUrl
              ? `[${t("Ouvrir Dockge", "Open Dockge", "Abrir Dockge", "打开 Dockge")}](${uiUrl}) ${t("pour décider des mises à jour en attente.", "to review pending updates.", "para revisar las actualizaciones pendientes.", "以查看待处理更新。")}`
              : t(
                  "Connectez-vous à **Dockge** pour décider des mises à jour en attente.",
                  "Log in to **Dockge** to review pending updates.",
                  "Inicia sesión en **Dockge** para revisar las actualizaciones pendientes.",
                  "登录 **Dockge** 以查看待处理更新。",
              )
          : "");

        const fields = [
            ...autoUpdated.map((u) => makeField(u, true)),
            ...notAuto.map((u) => makeField(u, false)),
        ];

        if (discordNotifier) {
            return discordNotifier.sendEmbed({
                title,
                color:
                    autoUpdated.length > 0 && notAuto.length === 0 ? 0x22c55e : 0xf59e0b,
                url: uiUrl ?? undefined,
                description,
                fields,
                footer: `Dockge Enhanced — Image Watcher${footerHost}`,
            });
        }

        if (appriseNotifier) {
            const imageLines = fields
                .map((f) => `**${f.name}**\n${f.value}`)
                .join("\n\n");
            return appriseNotifier.send({
                title,
                body: `${description}\n\n${imageLines}`.trim(),
                type:
                    autoUpdated.length > 0 && notAuto.length === 0
                        ? "success"
                        : "warning",
            });
        }
        return false;
    }
}
