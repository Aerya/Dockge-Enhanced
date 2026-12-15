import { tryReserveApplicationData } from "../application-data-operation";
import { coverageHostPath, coverageDestination, type CoverageEvidence } from "../backup-coverage-policy";
import { isZerobyteApplicationBackupActive } from "../integrations/zerobyte-coordination";
/**
 * BackupManager — Gère les sauvegardes Restic des compose.yaml et .env
 * Supporte : local, SFTP, S3/B2, Restic REST server
 * Fichier : backend/watchers/backup-manager.ts
 */

import { scheduleInTimezone } from "../scheduling-cron";
import { exec, execFile } from "../buffered-process";
import { spawn } from "node:child_process";
import { promisify } from "util";
import * as readline from "readline";
import * as fs from "fs/promises";
import * as fsSync from "fs";
import * as path from "path";
import { planSnapshotCleanup } from "./restic-retention";
import { randomBytes, createHash } from "node:crypto";
import { resticRepositoryExcludes, assertLocalRepositoryLocation, resolveHostRepositoryPath, checkRepositorySourceOverlap, canonicalRepositoryPaths, RepositoryOverlapWarning } from "./backup-repository-safety";
import { resolveCurrentContainer } from "../current-container";
import * as yaml from "js-yaml";
import { DiscordNotifier } from "../notification/discord";
import { AppriseNotifier } from "../notification/apprise";
import { getNotificationLang, getNotificationLocale, notificationText, NotificationLang } from "../notification/notification-lang";
import { Settings } from "../settings";
import { ValidationError } from "../util-server";
import { resolveDataDir } from "../data-dir";
import { log } from "../log";
import { RestoreTestCandidateSelector } from "./backup-restore-test";
import { ExternalStackManager } from "../external-stacks";

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

const STACKS_DIR = process.env.DOCKGE_STACKS_DIR ?? "/opt/stacks";
const DATA_DIR = resolveDataDir();
const SETTINGS_PATH = path.join(DATA_DIR, "backup-settings.json");
const HISTORY_PATH = path.join(DATA_DIR, "backup-history.json");

// ─── Types ────────────────────────────────────────────────────────

export type DestinationType = "local" | "sftp" | "s3" | "rest";

export interface LocalConfig {
    path: string;                   // ex: /opt/backups/dockge
}

export interface SftpConfig {
    host: string;
    port: number;                   // défaut 22
    user: string;
    path: string;                   // ex: /backups/dockge
    authMode: "key" | "password";   // mode d'authentification SSH
    keyPath?: string;               // chemin clé SSH (authMode = "key")
    password?: string;              // mot de passe SSH (authMode = "password") — via sshpass
}

export interface S3Config {
    endpoint?: string;              // vide pour AWS, ou URL Backblaze/Minio
    bucket: string;
    path: string;                   // préfixe dans le bucket
    accessKeyId: string;
    secretAccessKey: string;
    region?: string;                // ex: us-east-1
}

export interface RestConfig {
    url: string;                    // ex: https://restic.example.com/dockge
    user?: string;
    password?: string;
}

export interface BackupDestination {
    label: string;                  // nom affiché (ex: "NAS local", "Backblaze B2")
    enabled: boolean;               // activer/désactiver sans supprimer
    type: DestinationType;
    local?: LocalConfig;
    sftp?: SftpConfig;
    s3?: S3Config;
    rest?: RestConfig;
    resticPassword: string;         // mot de passe de chiffrement du repo
}

export interface RetentionPolicy {
    keepLast: number;               // garde les N derniers snapshots
    keepDaily: number;              // garde 1 snapshot par jour sur N jours
    keepWeekly: number;
    keepMonthly: number;
}

export interface VolumeBackupConfig {
    selectedVolumes: string[];  // chemins à sauvegarder : volume entier ou sous-dossiers spécifiques
}

export type StackBackupMode = "hot" | "stop" | "hooks";

export interface StackBackupPolicy {
    mode: StackBackupMode;
    applicationProfile?: "custom" | "postgresql" | "mysql" | "redis" | "sqlite";
    hookService?: string;
    preHook?: string;
    postHook?: string;
}

interface PreparedStack {
    stack: string;
    policy: StackBackupPolicy;
    composeFile: string;
    configFiles?: string[];
    project?: string;
    workingDir: string;
    envFiles?: string[];
    runningServices: string[];
}

interface BackupStackSource {
    name: string;
    composeFile: string;
    configFiles?: string[];
    envFiles?: string[];
    metadataFile?: string;
    workingDir: string;
    project?: string;
}

export interface MountedVolume {
    source: string;       // chemin sur l'hôte (ex: /home/aerya/docker)
    destination: string;  // chemin dans le conteneur (ex: /dockers-data)
}

// Volumes à exclure de la liste (système + gérés séparément + destinations backup)
const EXCLUDED_VOL_DESTINATIONS = new Set([
    DATA_DIR,
    STACKS_DIR,
    "/backup",
    "/var/run/docker.sock",
    "/etc/hosts",
    "/etc/hostname",
    "/etc/resolv.conf",
]);
const EXCLUDED_VOL_PREFIXES = [ "/proc", "/sys", "/dev", "/run", "/tmp" ];

export async function readDiskUsage(dir: string, timeout = 15_000): Promise<string> {
    const { stdout } = await execFileAsync("du", [ "-sh", "--", dir ], { timeout });
    return stdout.split("\t")[0].trim() || "?";
}

export interface BackupSettings {
    enabled: boolean;
    intervalHours: number;
    destinations: BackupDestination[];   // tableau de destinations (migration auto depuis destination)
    retention: RetentionPolicy;
    discordWebhooks: string[];
    appriseUrls: string[];               // URLs Apprise propres aux sauvegardes
    includeEnvFiles: boolean;
    extraPaths: string[];
    volumeBackup: VolumeBackupConfig;
    notificationLang: NotificationLang;
    backupOnSave: boolean;               // déclenche un backup immédiat quand un compose est sauvegardé
    preventConcurrentBackups: boolean;   // refuse un nouveau backup tant que le précédent tourne
    excludedStacks: string[];            // stacks exclues de la sauvegarde
    stackPolicies: Record<string, StackBackupPolicy>; // cohérence applicative par stack
    excludePatterns: string[];           // patterns restic --exclude supplémentaires (ex: *.wal, *.tmp)
    restoreTest: boolean;                // lit un fichier depuis chaque snapshot pour vérifier la lisibilité
}

export interface ResticSnapshot {
    id: string;
    short_id: string;
    time: string;
    hostname: string;
    tags?: string[];
    paths: string[];
    size?: number;
    fileCount?: number;
    summary?: {
        files_new: number;
        files_changed: number;
        files_unmodified: number;
        data_added: number;         // bytes
        total_bytes_processed?: number;
        total_files_processed: number;
    };
}

export interface ResticSnapshotStats {
    repositorySize?: number;
    repositoryFileCount?: number;
    snapshots: Record<string, {
        size?: number;
        fileCount?: number;
    }>;
    errors?: Record<string, string>;
}

export interface SnapshotFile {
    path: string;
    name: string;
    stack: string;
    relativePath?: string;     // chemin relatif depuis le mount point (volumes uniquement)
    services?: string[];       // noms de services (compose uniquement)
    aliases?: string[];        // chemins alternatifs dans le snapshot (même fichier physique)
    type: "compose" | "env" | "volume" | "other";
    size: number;
    mtime: string;
    /** Statut vs fichier actuellement sur le disque */
    diskStatus: "unchanged" | "modified" | "missing";
    /** Statut vs snapshot précédent (restic diff) */
    snapDiff: "added" | "modified" | "unchanged";
    /** ID court du snapshot précédent utilisé pour la comparaison (null = premier snapshot) */
    prevSnapshotId: string | null;
}

export interface BackupSearchDocument {
    snapshotId: string;
    timestamp: string;
    stackName: string;
    source: "compose" | "override" | "env";
    content: string;
}

export interface BackupSearchDocumentBatch {
    documents: BackupSearchDocument[];
    truncated: boolean;
}

export interface RestoreTestResult {
    ok: boolean;
    skipped?: boolean;
    testedFile?: string;
    error?: string;
}

export interface DestinationResult {
    label: string;
    type: string;
    success: boolean;
    snapshotId?: string;
    dataAdded?: number;
    error?: string;
    warnings?: string[];
    restoreTest?: RestoreTestResult;
}

export interface BackupResult {
    coverage?: CoverageEvidence;
    success: boolean;               // true si toutes les destinations ont réussi
    trigger?: "scheduled" | "manual" | "on-save";
    snapshotId?: string;            // premier snapshotId réussi (affichage)
    duration: number;               // ms
    dataAdded?: number;             // bytes (somme)
    filesNew?: number;
    filesChanged?: number;
    error?: string;                 // première erreur rencontrée
    warnings?: string[];            // chemins demandés mais absents / ignorés
    timestamp: string;
    destinations?: DestinationResult[];
}

export interface BackupProgress {
    phase: "backup" | "verification" | "retention";
    label: string;
    completed?: number;
    total?: number;
    filesDone?: number;
    totalFiles?: number;
    destinationIndex?: number;
    destinationCount?: number;
    snapshotsToRemove?: number;
    ok?: boolean;
}

export class BackupAlreadyRunningError extends Error {
    constructor() {
        super("Un backup Restic est déjà en cours");
        this.name = "BackupAlreadyRunningError";
    }
}

export class BackupRunLock {
    private activeRuns = 0;

    acquire(preventConcurrent: boolean): boolean {
        if (preventConcurrent && this.activeRuns > 0) {
            return false;
        }
        this.activeRuns++;
        return true;
    }

    release(): void {
        this.activeRuns = Math.max(0, this.activeRuns - 1);
    }

    isActive(): boolean {
        return this.activeRuns > 0;
    }
}

interface BackupPathsResult {
    paths: string[];
    warnings: string[];
}

// Historique persisté sur disque (les 20 derniers) — rechargé au démarrage
const backupHistory: BackupResult[] = [];

async function loadHistory(): Promise<void> {
    try {
        const raw = await fs.readFile(HISTORY_PATH, "utf8");
        const arr = JSON.parse(raw) as BackupResult[];
        backupHistory.splice(0, backupHistory.length, ...arr.slice(0, 20));
        console.log(`[BackupManager] History loaded — ${backupHistory.length} entry/entries`);
    } catch { /* première utilisation */ }
}

async function saveHistory(): Promise<void> {
    try {
        await fs.mkdir(DATA_DIR, { recursive: true });
        await fs.writeFile(HISTORY_PATH, JSON.stringify(backupHistory, null, 2));
    } catch (e) {
        console.error("[BackupManager] Unable to save history:", e);
    }
}

// ─── Helpers ──────────────────────────────────────────────────────

function shellQuote(value: string): string {
    return `"${String(value).replace(/(["\\$`])/g, "\\$1")}"`;
}

function sanitizeIntervalHours(value: unknown, fallback = 24): number {
    const interval = Number(value);
    if (!Number.isFinite(interval)) {
        return fallback;
    }
    return Math.min(168, Math.max(1, Math.floor(interval)));
}

function cronExpressionForIntervalHours(intervalHours: number): string {
    if (intervalHours >= 168) {
        return "0 0 * * 0";
    }      // une fois par semaine
    if (intervalHours >= 48) {
        return "0 0 */2 * *";
    }      // tous les 2 jours
    if (intervalHours === 24) {
        return "0 0 * * *";
    }       // une fois par jour
    return `0 */${Math.max(1, Math.min(23, intervalHours))} * * *`;
}

function sanitizePort(value: unknown, fallback = 22): number {
    const port = Number(value);
    if (!Number.isFinite(port)) {
        return fallback;
    }
    return Math.min(65535, Math.max(1, Math.floor(port)));
}

function sanitizeRetention(value: unknown): number {
    const n = Number(value);
    if (!Number.isFinite(n)) {
        return 0;
    }
    return Math.max(0, Math.floor(n));
}

export interface BackupArgsOptions {
    paths: string[];
    tags: string[];
    excludes: string[];
    host: string;
}

/**
 * Identité Restic aléatoire, stable et non sensible, propre à l'installation.
 */
export function buildResticHostId(randomId: Uint8Array): string {
    if (randomId.byteLength !== 8) {
        throw new Error("Restic host identity requires exactly 8 random bytes");
    }
    return `dockge-${Buffer.from(randomId).toString("hex")}`;
}

/** Arguments `restic backup`, regroupés par installation stable. */
export function buildBackupArgs(options: BackupArgsOptions): string[] {
    return [
        "backup", "-q", ...options.paths,
        ...options.tags.flatMap(tag => [ "--tag", tag ]),
        ...options.excludes.flatMap(pattern => [ "--exclude", pattern ]),
        "--host", options.host,
        "--group-by", "host",
    ];
}

/**
 * Arguments `restic forget` limités à la même installation stable. Le filtre `--host`
 * empêche une instance de toucher aux snapshots d'une autre instance sur un dépôt partagé.
 */
export function buildRetentionArgs(retention: RetentionPolicy, host: string): string[] {
    return [
        "forget",
        "--group-by", "host",
        "--host", host,
        "--keep-last", String(sanitizeRetention(retention.keepLast)),
        "--keep-daily", String(sanitizeRetention(retention.keepDaily)),
        "--keep-weekly", String(sanitizeRetention(retention.keepWeekly)),
        "--keep-monthly", String(sanitizeRetention(retention.keepMonthly)),
        "--tag", "dockge-enhanced",
        "--keep-tag", "self-update",
        "--prune",
    ];
}

/**
 * Restic transmet certaines options SFTP à ssh sous forme de chaînes ensuite
 * découpées en argv. Les champs utilisateur qui entrent dans ces chaînes ne
 * doivent donc jamais pouvoir créer un nouvel argument SSH.
 */
export function assertSafeSftpConfig(config: SftpConfig): SftpConfig {
    const host = String(config.host ?? "");
    const user = String(config.user ?? "");
    const remotePath = String(config.path ?? "");
    const keyPath = config.keyPath == null ? undefined : String(config.keyPath);

    if (
        host.length < 1 ||
        host.length > 255 ||
        host.startsWith("-") ||
        /[\s\x00-\x1f\x7f]/.test(host)
    ) {
        throw new ValidationError("Hôte SFTP invalide");
    }

    if (
        user.length < 1 ||
        user.length > 128 ||
        /[\s\x00-\x1f\x7f]/.test(user)
    ) {
        throw new ValidationError("Utilisateur SFTP invalide");
    }

    if (
        remotePath.length < 1 ||
        remotePath.length > 2000 ||
        !remotePath.startsWith("/") ||
        /[\x00-\x1f\x7f]/.test(remotePath)
    ) {
        throw new ValidationError("Chemin SFTP invalide");
    }

    if (config.authMode === "key" && keyPath) {
        if (
            !path.isAbsolute(keyPath) ||
            keyPath.length > 2000 ||
            /[\s\x00-\x1f\x7f]/.test(keyPath)
        ) {
            throw new ValidationError("Chemin de clé SSH invalide");
        }
    }

    return {
        ...config,
        host,
        user,
        path: remotePath,
        keyPath,
        port: sanitizePort(config.port),
    };
}

function assertSafeResticId(id: string): string {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
        throw new Error("Identifiant de snapshot invalide");
    }
    return id;
}

function parseResticStats(stdout: string): { size?: number;
    fileCount?: number } {
    const lines = stdout.split("\n").map(line => line.trim()).filter(Boolean).reverse();
    for (const line of lines) {
        try {
            const obj = JSON.parse(line) as Record<string, unknown>;
            const size = Number(obj.total_size ?? obj.total_size_bytes ?? obj.total_bytes);
            const fileCount = Number(obj.total_file_count ?? obj.total_files ?? obj.files);
            return {
                size: Number.isFinite(size) ? size : undefined,
                fileCount: Number.isFinite(fileCount) ? fileCount : undefined,
            };
        } catch { /* try previous line */ }
    }
    return {};
}

export function normalizeStackBackupPolicy(value: unknown): StackBackupPolicy {
    if (!value || typeof value !== "object") {
        return { mode: "hot" };
    }
    const raw = value as Record<string, unknown>;
    if (raw.applicationProfile === "sqlite" && raw.mode !== "hooks") {
        throw new ValidationError("SQLite requires hooks mode with a WAL checkpoint and a coherent .backup command");
    }
    const mode: StackBackupMode = raw.mode === "stop" || raw.mode === "hooks" ? raw.mode : "hot";
    const clean = (field: unknown): string | undefined => {
        if (typeof field !== "string") {
            return undefined;
        }
        const trimmed = field.trim();
        return trimmed || undefined;
    };
    const policy: StackBackupPolicy = { mode };
    if (mode === "hooks") {
        if ([ "custom", "postgresql", "mysql", "redis", "sqlite" ].includes(String(raw.applicationProfile))) {
            policy.applicationProfile = raw.applicationProfile as StackBackupPolicy["applicationProfile"];
        }
        policy.hookService = clean(raw.hookService);
        policy.preHook = clean(raw.preHook);
        policy.postHook = clean(raw.postHook);
    }
    return policy;
}

async function mapLimit<T, R>(
    items: T[],
    limit: number,
    worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const index = next++;
            results[index] = await worker(items[index], index);
        }
    });
    await Promise.all(runners);
    return results;
}

function buildResticEnv(dest: BackupDestination): Record<string, string> {
    const env: Record<string, string> = {
        RESTIC_PASSWORD: dest.resticPassword,
        RESTIC_REPOSITORY: buildRepoUrl(dest),   // toujours défini
    };

    if (dest.type === "s3" && dest.s3) {
        env.AWS_ACCESS_KEY_ID = dest.s3.accessKeyId;
        env.AWS_SECRET_ACCESS_KEY = dest.s3.secretAccessKey;
        if (dest.s3.region) {
            env.AWS_DEFAULT_REGION = dest.s3.region;
        }
    }

    // REST : les credentials sont déjà encodés dans l'URL par buildRepoUrl()
    // Aucune variable d'env supplémentaire nécessaire.

    return env;
}

/**
 * Construit les options supplémentaires à passer à restic pour le mode SFTP.
 * - Clé SSH    : -o sftp.args pour forcer l'usage de la clé
 * - Mot de passe : -o sftp.command utilisant sshpass -f <tmpFile>
 *   (le chemin du fichier temporaire est créé par resticFor() avant l'appel)
 */
function buildSftpOptions(dest: BackupDestination, tmpFile?: string): string[] {
    if (dest.type !== "sftp" || !dest.sftp) {
        return [];
    }
    const s = assertSafeSftpConfig(dest.sftp);
    const port = s.port;

    if (s.authMode === "password" && tmpFile) {
        // Restic parse la valeur de -o sftp.command= avec le parseur CSV de Go :
        // les guillemets " dans un champ non-quoté provoquent "bare quote" error.
        // Restic split ensuite la valeur par espace pour construire ses argv →
        // pas besoin de shell-quoting ici, juste les valeurs brutes.
        const sshCommand = [
            "/usr/bin/sshpass",
            "-f", tmpFile,
            "/usr/bin/ssh",
            "-l", s.user,
            "-p", String(port),
            "-o", "StrictHostKeyChecking=no",
            "-o", "PreferredAuthentications=password",
            "-o", "BatchMode=no",
            s.host,
            "-s", "sftp",
        ].join(" ");
        return [ "-o", `sftp.command=${sshCommand}` ];
    }

    if (s.authMode === "key") {
        // Même raison : pas de guillemets dans sftp.args
        const sshArgs = [
            ...(s.keyPath ? [ "-i", s.keyPath ] : []),
            "-p", String(port),
            "-o", "StrictHostKeyChecking=no",
        ].join(" ");
        return [ "-o", `sftp.args=${sshArgs}` ];
    }

    return [];
}

export function buildResticCommandArgs(repo: string, sftpOptions: string[], args: string[], json = true): string[] {
    return [ "--repo", repo, ...(json ? [ "--json" ] : []), ...sftpOptions, ...args ];
}

export function buildComposeCommandArgs(
    composeFile: string,
    args: string[],
    project?: string,
    configFiles?: string[],
    workingDir?: string,
    envFiles?: string[],
): string[] {
    const composeDir = path.dirname(composeFile);
    const cwd = workingDir ? path.resolve(workingDir) : composeDir;
    const files = configFiles?.length ? configFiles : [ composeFile ];
    const fileArgs = files.flatMap((file) => {
        const resolved = path.resolve(file);
        return [ "-f", path.dirname(resolved) === cwd ? path.basename(resolved) : resolved ];
    });
    const envArgs = (envFiles ?? []).flatMap((file) => [ "--env-file", path.resolve(file) ]);
    return [ "compose", ...(workingDir ? [ "--project-directory", cwd ] : []), ...(project ? [ "-p", project ] : []), ...envArgs, ...fileArgs, ...args ];
}

export function assertPathWithinRoots(candidate: string, roots: string[]): string {
    if (!path.isAbsolute(candidate) || candidate.length > 1000) {
        throw new ValidationError("Chemin invalide");
    }
    const resolved = path.resolve(candidate);
    for (const root of roots) {
        const resolvedRoot = path.resolve(root);
        const relative = path.relative(resolvedRoot, resolved);
        if (relative === "") {
            return resolvedRoot;
        }
        const segments = relative.split(path.sep);
        if (!path.isAbsolute(relative) && segments.every(segment => segment !== "." && segment !== ".." && /^(?:[a-zA-Z0-9]|\.[a-zA-Z0-9_])[a-zA-Z0-9_. -]*$/.test(segment))) {
            return path.join(resolvedRoot, ...segments);
        }
    }
    throw new ValidationError("Chemin hors des emplacements autorisés");
}

export async function assertExistingPathWithinRoots(candidate: string, roots: string[]): Promise<string> {
    const validatedCandidate = assertPathWithinRoots(candidate, roots);

    // CodeQL modélise realpathSync() comme normalisation de chemin pour
    // js/path-injection. La vérification post-canonisation ci-dessous
    // conserve en plus la protection contre les liens symboliques sortants.
    const realCandidate = fsSync.realpathSync(validatedCandidate);
    const realRoots = roots.map(root => {
        try {
            return fsSync.realpathSync(path.resolve(root));
        } catch {
            return null;
        }
    }).filter((root): root is string => root !== null);

    for (const root of realRoots) {
        const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
        if (realCandidate === root || realCandidate.startsWith(prefix)) {
            return realCandidate;
        }
    }
    throw new ValidationError("Chemin hors des emplacements autorisés");
}

export function buildVolumeBrowseRoots(volumes: MountedVolume[], dataDir = DATA_DIR): string[] {
    return [ ...new Set([
        path.resolve(dataDir),
        path.resolve("/app/data"),
        ...volumes.map(volume => path.resolve(volume.destination)),
    ]) ];
}

function buildRepoUrl(dest: BackupDestination): string {
    switch (dest.type) {
        case "local":
            return dest.local!.path;

        case "sftp": {
            const s = assertSafeSftpConfig(dest.sftp!);
            // Le port est passé via sftp.args/-o sftp.command, pas dans l'URL
            return `sftp:${s.user}@${s.host}:${s.path}`;
        }

        case "s3": {
            const s = dest.s3!;
            if (s.endpoint) {
                // Backblaze B2, Minio, etc.
                const url = s.endpoint.replace(/\/$/, "");
                return `s3:${url}/${s.bucket}/${s.path}`;
            }
            // AWS S3 standard
            return `s3:s3.amazonaws.com/${s.bucket}/${s.path}`;
        }

        case "rest": {
            const r = dest.rest!;
            if (r.user && r.password) {
                const urlObj = new URL(r.url);
                urlObj.username = r.user;
                urlObj.password = r.password;
                return `rest:${urlObj.toString()}`;
            }
            return `rest:${r.url}`;
        }
    }
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 ** 2) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }
    if (bytes < 1024 ** 3) {
        return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
    }
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function formatDuration(ms: number): string {
    if (ms < 1000) {
        return `${ms}ms`;
    }
    if (ms < 60000) {
        return `${(ms / 1000).toFixed(1)}s`;
    }
    return `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`;
}

/**
 * Fusionne les webhooks entrants (potentiellement masqués) avec les webhooks
 * existants en mémoire.
 * - URLs réelles (non masquées) → conservées telles quelles
 * - URLs masquées ("/***")      → on cherche l'URL réelle dans `existing`
 * - Si TOUTES les URLs sont masquées ET qu'aucune n'a pu être restaurée
 *   (ex : mémoire corrompue) → on retourne les existantes pour éviter d'écraser
 *   les vrais tokens par `***`
 * - Tableau vide → l'utilisateur a tout supprimé, on respecte ça
 */
export function mergeWebhooks(incoming: string[], existing: string[]): string[] {
    if (incoming.length === 0) {
        return [];
    }

    const processed = incoming.map(url => {
        if (!url.endsWith("/***")) {
            return url;
        }
        const prefix = url.slice(0, -3);
        return existing.find(e => e.startsWith(prefix)) ?? null;
    }).filter((u): u is string => !!u);

    // Tous masqués et aucun restauré → mémoire hors-sync, on garde l'existant
    const allMasked = incoming.every(u => u.endsWith("/***"));
    if (allMasked && processed.length === 0 && existing.length > 0) {
        return existing;
    }
    return processed;
}

// ─── Classe principale ────────────────────────────────────────────

/** Only recognisable "missing repository" errors permit automatic initialization. */
export function isResticRepositoryMissingError(error: unknown): boolean {
    const e = error as { message?: string;
        stderr?: string } | null;
    const message = `${e?.message ?? ""} ${e?.stderr ?? ""}`.toLowerCase();
    if (/wrong password|no key found|access denied|permission denied|unauthorized|forbidden|timed? out|connection refused|no such host|network is unreachable/.test(message)) {
        return false;
    }
    return /(?:config file|repository config).*?(?:does not exist|not found|no such file|not exist)|(?:does not exist|not found|no such file).*?(?:config file|repository config)|repository does not exist|no repository found/.test(message);
}

export class BackupManager {
    private static _instance: BackupManager;
    private cronJob: ReturnType<typeof scheduleInTimezone> | null = null;
    private stalenessCron: ReturnType<typeof scheduleInTimezone> | null = null;
    private lastStalenessNotif = 0;
    private lastOnSaveTrigger = 0;
    private backupRunLock = new BackupRunLock();
    private restoreRunLock = new BackupRunLock();
    private resticHostIdPromise: Promise<string> | null = null;
    private lastBlockedBackup: { trigger: "scheduled" | "manual" | "on-save";
        timestamp: number } | null = null;

    private readonly externalStackManager: ExternalStackManager;
    private readonly dataDir: string;
    private readonly settingsPath: string;
    private repositoryResetting = false;
    private pendingRemoteResets = new Map<string, {
        token: string;
        expires: number;
        fingerprint: string;
        oldUrl: string;
        next: BackupDestination;
    }>();

    private pendingRepositoryResets = new Map<string, {
        token: string;
        expires: number;
        fingerprint: string;
        repoPath: string;
    }>();

    constructor(externalStackManager = new ExternalStackManager(DATA_DIR, STACKS_DIR), dataDir = DATA_DIR) {
        this.externalStackManager = externalStackManager;
        this.dataDir = dataDir;
        this.settingsPath = path.join(dataDir, "backup-settings.json");
    }

    // Destinations dont le backup est actuellement en cours { label → timestamp démarrage }
    private runningDests = new Map<string, number>();

    getRunningDests(): { label: string;
        startedAt: number }[] {
        return Array.from(this.runningDests.entries()).map(([ label, startedAt ]) => ({ label,
            startedAt }));
    }

    isBackupRunActive(): boolean {
        return this.backupRunLock.isActive();
    }

    isRestoreRunActive(): boolean {
        return this.restoreRunLock.isActive();
    }

    getLastBlockedBackup(): { trigger: "scheduled" | "manual" | "on-save";
        timestamp: number } | null {
        return this.lastBlockedBackup;
    }

    recordBlockedBackup(trigger: "scheduled" | "manual" | "on-save"): void {
        this.lastBlockedBackup = { trigger,
            timestamp: Date.now() };
        console.warn(`[BackupManager] Backup ${trigger} blocked: a Restic backup is already running`);
    }

    settings: BackupSettings = {
        enabled: false,
        intervalHours: 24,
        destinations: [
            {
                label: "Local",
                enabled: true,
                type: "local",
                resticPassword: "",
                local: { path: "/app/data/backups" },
            },
        ],
        retention: {
            keepLast: 10,
            keepDaily: 7,
            keepWeekly: 4,
            keepMonthly: 3,
        },
        discordWebhooks: [],
        appriseUrls: [],
        includeEnvFiles: true,
        extraPaths: [],
        notificationLang: "fr",
        volumeBackup: { selectedVolumes: [] },
        backupOnSave: true,
        preventConcurrentBackups: true,
        excludedStacks: [],
        stackPolicies: {},
        excludePatterns: [],
        restoreTest: true,
    };

    static getInstance(): BackupManager {
        if (!BackupManager._instance) {
            BackupManager._instance = new BackupManager();
        }
        return BackupManager._instance;
    }

    private async getResticHostId(): Promise<string> {
        if (!this.resticHostIdPromise) {
            this.resticHostIdPromise = (async () => {
                const existing = await Settings.get("resticHostId");
                if (typeof existing === "string" && /^dockge-[a-f0-9]{16}$/.test(existing)) {
                    return existing;
                }
                const created = buildResticHostId(randomBytes(8));
                await Settings.set("resticHostId", created);
                return created;
            })().catch(error => {
                this.resticHostIdPromise = null;
                throw error;
            });
        }
        return this.resticHostIdPromise;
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

            // Migration : ancien champ destination (objet) → destinations (tableau)
            if (data.destination && !data.destinations) {
                const old = data.destination as BackupDestination;
                data.destinations = [{
                    ...old,
                    label: old.type === "local" ? "Local" : old.type.toUpperCase(),
                    enabled: true,
                }];
                delete data.destination;
            }

            this.settings = { ...this.settings,
                ...data as Partial<BackupSettings> };
        } catch { /* première utilisation */ }
    }

    private async repositoryOverlapWarnings(settings: BackupSettings): Promise<RepositoryOverlapWarning[]> {
        // Disabled destinations may still contain repository data to exclude.
        const repositories = settings.destinations
            .filter(destination => destination.type === "local" && destination.local?.path)
            .map(destination => destination.local!.path);
        const sources = [ ...(settings.volumeBackup?.selectedVolumes ?? []), ...(settings.extraPaths ?? []) ];
        if (repositories.length === 0 || sources.length === 0) {
            return [];
        }
        return checkRepositorySourceOverlap(sources, repositories, await this.getAllHostBackupMounts());
    }

    async getRepositoryOverlapWarnings(): Promise<RepositoryOverlapWarning[]> {
        return this.repositoryOverlapWarnings(this.settings);
    }

    async saveSettings(partial: Partial<BackupSettings>): Promise<RepositoryOverlapWarning[]> {
        if (this.repositoryResetting) {
            throw new Error("Local Restic repository reset in progress");
        }
        // Deep-merge destinations[] : pour chaque destination entrante, restaure
        // les secrets masqués ("***") depuis les destinations existantes (même index).
        if (partial.destinations) {
            partial.destinations = partial.destinations.map((incoming, idx) => {
                const orig = this.settings.destinations[idx];
                const merged: BackupDestination = orig ? { ...orig,
                    ...incoming } : { ...incoming };

                if (merged.resticPassword === "***") {
                    merged.resticPassword = orig?.resticPassword ?? "";
                }
                if (merged.sftp?.password === "***") {
                    merged.sftp!.password = orig?.sftp?.password;
                }
                if (merged.sftp?.authMode === "key") {
                    merged.sftp!.password = undefined;
                } else if (merged.sftp?.authMode === "password") {
                    merged.sftp!.keyPath = undefined;
                }
                if (merged.s3?.secretAccessKey === "***") {
                    merged.s3!.secretAccessKey = orig?.s3?.secretAccessKey ?? "";
                }
                if (merged.rest?.password === "***") {
                    merged.rest!.password = orig?.rest?.password;
                }

                return merged;
            });
        }
        const candidateSettings = { ...this.settings,
            ...partial };
        const warnings = await this.repositoryOverlapWarnings(candidateSettings);
        this.settings = candidateSettings;
        await fs.mkdir(this.dataDir, { recursive: true });
        await fs.writeFile(this.settingsPath, JSON.stringify(this.settings, null, 2));
        this.restart();
        return warnings;
    }

    /** Retourne les settings sans exposer les secrets */
    getSettingsSafe(): BackupSettings {
        const s = JSON.parse(JSON.stringify(this.settings)) as BackupSettings;
        for (const dest of s.destinations) {
            if (dest.resticPassword) {
                dest.resticPassword = "***";
            }
            if (dest.sftp?.password) {
                dest.sftp.password = "***";
            }
            if (dest.s3?.secretAccessKey) {
                dest.s3.secretAccessKey = "***";
            }
            if (dest.rest?.password) {
                dest.rest.password = "***";
            }
        }
        return s;
    }

    // ── Cycle de vie ──────────────────────────────────────────────

    async startIfEnabled(): Promise<void> {
        await this.loadSettings();
        await loadHistory();
        if (this.settings.enabled) {
            this.start();
        }
    }

    start(): void {
        this.stop();
        const intervalHours = sanitizeIntervalHours(this.settings.intervalHours);
        this.settings.intervalHours = intervalHours;
        const cronExpr = cronExpressionForIntervalHours(intervalHours);
        console.log(`[BackupManager] Starting — backup every ${intervalHours}h (${cronExpr})`);
        this.cronJob = scheduleInTimezone(cronExpr, () => {
            this.runBackup({ trigger: "scheduled" }).catch(e => {
                if (e instanceof BackupAlreadyRunningError) {
                    console.log("[BackupManager] Scheduled backup skipped: a Restic backup is already running");
                } else {
                    console.error("[BackupManager] Scheduled backup failed:", e);
                }
            });
        });
        this.stalenessCron = scheduleInTimezone("0 * * * *", () => this.checkStaleness().catch(console.error));
    }

    stop(): void {
        this.cronJob?.stop();
        this.cronJob = null;
        this.stalenessCron?.stop();
        this.stalenessCron = null;
    }

    restart(): void {
        if (this.settings.enabled) {
            this.start();
        } else {
            this.stop();
        }
    }

    // ── Restic helpers ────────────────────────────────────────────

    private async resticFor(
        dest: BackupDestination,
        args: string[],
        extraEnv: Record<string, string> = {},
        toleratedExitCodes: number[] = [],
        timeoutMs: number = 2 * 60 * 60 * 1000,
        onProgress?: (progress: Omit<BackupProgress, "phase" | "label">) => void,
    ): Promise<string> {
        const repoEnv = buildResticEnv(dest);
        const repo = buildRepoUrl(dest);
        const allEnv = { ...repoEnv,
            ...extraEnv };

        // SFTP + mot de passe → écrit dans un fichier tmp (chmod 600) pour sshpass -f
        // On ne passe PAS le mot de passe via env var car restic spawne sshpass
        // dans un sous-processus où l'héritage de SSHPASS n'est pas fiable.
        let tmpFile: string | null = null;
        try {
            if (dest.type === "sftp" && dest.sftp?.authMode === "password" && dest.sftp.password) {
                tmpFile = `/tmp/dockge_sshpass_${Date.now()}_${Math.random().toString(36).slice(2)}`;
                await fs.writeFile(tmpFile, dest.sftp.password, { mode: 0o600 });
            }

            const sftpOpts = buildSftpOptions(dest, tmpFile ?? undefined);
            try {
                if (onProgress) {
                    return await this.streamResticFor(dest, repo, sftpOpts, [ ...args.filter((arg) => arg !== "-q"), "--json" ], allEnv, toleratedExitCodes, timeoutMs, onProgress);
                }
                const { stdout } = await execFileAsync("restic", buildResticCommandArgs(repo, sftpOpts, args), {
                    maxBuffer: 20 * 1024 * 1024,
                    timeout: timeoutMs,
                    env: {
                        PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
                        ...process.env,
                        ...allEnv,
                    },
                });
                return stdout.trim();
            } catch (e: unknown) {
                const error = e as { code?: number;
                    stdout?: string } | null;
                if (error?.code !== undefined && toleratedExitCodes.includes(error.code) && typeof error.stdout === "string") {
                    return error.stdout.trim();
                }
                throw e;
            }
        } finally {
            if (tmpFile) {
                await fs.unlink(tmpFile).catch(() => {});
            }
        }
    }

    private streamResticFor(
        dest: BackupDestination,
        repo: string,
        sftpOpts: string[],
        args: string[],
        env: Record<string, string>,
        toleratedExitCodes: number[],
        timeoutMs: number,
        onProgress: (progress: Omit<BackupProgress, "phase" | "label">) => void,
    ): Promise<string> {
        return new Promise((resolve, reject) => {
            const proc = spawn("restic", buildResticCommandArgs(repo, sftpOpts, args), {
                env: { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
                    ...process.env,
                    ...env },
            });
            const lines: string[] = [];
            let stderr = "";
            const timer = setTimeout(() => proc.kill(), timeoutMs);
            const rl = readline.createInterface({ input: proc.stdout,
                crlfDelay: Infinity });
            rl.on("line", (line) => {
                if (!line) {
                    return;
                }
                lines.push(line);
                try {
                    const status = JSON.parse(line) as Record<string, unknown>;
                    if (status.message_type === "status") {
                        onProgress({
                            completed: Number(status.bytes_done ?? 0),
                            total: Number(status.total_bytes ?? 0),
                            filesDone: Number(status.files_done ?? 0),
                            totalFiles: Number(status.total_files ?? 0),
                        });
                    }
                } catch { /* non-JSON output is retained for the caller */ }
            });
            proc.stderr.on("data", (chunk: Buffer) => {
                stderr += chunk.toString();
            });
            proc.on("error", (error) => {
                clearTimeout(timer);
                reject(error);
            });
            proc.on("close", (code) => {
                clearTimeout(timer);
                const stdout = lines.join("\n").trim();
                if (code === 0 || toleratedExitCodes.includes(code ?? -1)) {
                    return resolve(stdout);
                }
                const error = Object.assign(new Error(stderr.trim() || `restic exited with code ${code}`), { code,
                    stdout,
                    stderr });
                reject(error);
            });
        });
    }

    /**
     * Streams `restic ls <snapshotId> --json --long [paths...]` via spawn + readline.
     * Évite la limite maxBuffer de execAsync sur les snapshots de grande taille.
     * Attend la fermeture de readline (toutes les lignes traitées) avant de résoudre,
     * puis vérifie le code de sortie pour rejeter en cas d'erreur.
     * Timeout configurable (défaut 120 s).
     */
    /**
     * onLine traite chaque ligne au fil de l'eau sans accumuler la sortie en mémoire.
     */
    private resticLsLines(
        dest: BackupDestination,
        snapshotId: string,
        timeoutMs: number = 120_000,
        onLine: (line: string) => void,
    ): Promise<void> {
        return new Promise((resolve, reject) => {
            void (async () => {
                const repoEnv = buildResticEnv(dest);
                const repo = buildRepoUrl(dest);
                let tmpFile: string | null = null;
                let settled = false;
                let timer: ReturnType<typeof setTimeout> | null = null;

                const cleanup = (tf: string | null) => {
                    if (timer) {
                        clearTimeout(timer);
                        timer = null;
                    }
                    if (tf) {
                        fs.unlink(tf).catch(() => {});
                    }
                };
                const fail = (err: unknown, tf: string | null) => {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    cleanup(tf);
                    reject(err);
                };

                try {
                    if (dest.type === "sftp" && dest.sftp?.authMode === "password" && dest.sftp.password) {
                        tmpFile = `/tmp/dockge_sshpass_${Date.now()}_${Math.random().toString(36).slice(2)}`;
                        await fs.writeFile(tmpFile, dest.sftp.password, { mode: 0o600 });
                    }

                    const sftpOpts = buildSftpOptions(dest, tmpFile ?? undefined);
                    const safeId = assertSafeResticId(snapshotId);
                    // Pas de restriction de chemin : restic ls /chemin ne liste que les
                    // enfants directs (non récursif). On filtre en streaming à la place.
                    const resticArgs = buildResticCommandArgs(repo, sftpOpts, [ "ls", safeId, "--json", "--long" ]);

                    console.log("[BackupManager] resticLsLines started");

                    const proc = spawn("restic", resticArgs, {
                        env: {
                            PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
                            ...process.env,
                            ...repoEnv,
                        },
                    });

                    // Timeout watchdog
                    timer = setTimeout(() => {
                        proc.kill();
                        fail(new Error(`restic ls timed out after ${timeoutMs / 1000}s`), tmpFile);
                    }, timeoutMs);

                    const rl = readline.createInterface({ input: proc.stdout,
                        crlfDelay: Infinity });
                    rl.on("line", (line: string) => {
                        if (!line) {
                            return;
                        }
                        onLine(line);
                    });

                    let exitCode: number | null = null;
                    let stderr = "";
                    proc.stderr.on("data", (chunk: Buffer) => {
                        stderr += chunk.toString();
                    });

                    // Capture exit code early; resolution happens on rl 'close'
                    // (guarantees all line events have fired before we resolve)
                    proc.on("exit", (code) => {
                        exitCode = code;
                    });

                    rl.on("close", () => {
                        if (settled) {
                            return;
                        }
                        settled = true;
                        cleanup(tmpFile);
                        if (exitCode === 0 || exitCode === null) {
                            console.log("[BackupManager] resticLsLines completed");
                            resolve();
                        } else {
                            reject(new Error(`restic ls exited with code ${exitCode}: ${stderr.slice(0, 500)}`));
                        }
                    });

                    proc.on("error", (err: Error) => fail(err, tmpFile));

                } catch (err) {
                    fail(err, tmpFile);
                }
            })().catch(reject);
        });
    }

    /** Read-only repository status; never attempts initialization or destructive changes. */
    private async repositoryStatusFor(dest: BackupDestination): Promise<{ label: string;
        state: "ready" | "missing" | "error";
        detail?: string }> {
        if (!dest.resticPassword) {
            return { label: dest.label,
                state: "error",
                detail: "Mot de passe Restic non configuré" };
        }
        // A missing config alone does not prove the repository is absent.
        // A non-empty directory may contain a damaged Restic repository.
        if (dest.type === "local") {
            const location = dest.local?.path;
            if (!location) {
                return { label: dest.label,
                    state: "error",
                    detail: "Chemin du dépôt manquant" };
            }
            try {
                const stats = await fs.lstat(location);
                if (!stats.isDirectory() || stats.isSymbolicLink()) {
                    return { label: dest.label,
                        state: "error",
                        detail: "Emplacement du dépôt invalide" };
                }
                const entries = await fs.readdir(location);
                if (!entries.includes("config")) {
                    if (entries.length === 0) {
                        return { label: dest.label,
                            state: "missing" };
                    }
                    return { label: dest.label,
                        state: "error",
                        detail: "Dossier non vide sans configuration Restic" };
                }
            } catch (error: unknown) {
                if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                    // Only initialize if the parent exists and is accessible.
                    try {
                        const parent = await fs.stat(path.dirname(location));
                        if (parent.isDirectory()) {
                            return { label: dest.label,
                                state: "missing" };
                        }
                    } catch { /* parent inaccessible: never initialize */ }
                }
                return { label: dest.label,
                    state: "error",
                    detail: "Dépôt inaccessible" };
            }
        }
        try {
            // Decrypt the repository configuration without listing every snapshot.
            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    await this.resticFor(dest, [ "cat", "config" ], {}, [], 60_000);
                    break;
                } catch (error) {
                    const failure = error as { killed?: boolean;
                        code?: string };
                    if (!failure.killed && failure.code !== "ETIMEDOUT") {
                        throw error;
                    }
                    if (attempt === 1) {
                        return { label: dest.label,
                            state: "error",
                            detail: "Délai dépassé après deux tentatives Restic de 60 s" };
                    }
                }
            }
            return { label: dest.label,
                state: "ready" };
        } catch (e: unknown) {
            if (dest.type !== "local" && isResticRepositoryMissingError(e)) {
                return { label: dest.label,
                    state: "missing" };
            }
            const code = (e as { code?: number }).code;
            const detail = code === 12 ? "Mot de passe Restic incorrect" :
                code === 11 ? "Dépôt Restic verrouillé" : "Dépôt Restic inaccessible";
            return { label: dest.label,
                state: "error",
                detail };
        }
    }

    /** State of enabled destinations, no side effects; never expose credentials. */
    async getRepositoryStatuses(): Promise<Array<{ label: string;
        state: "ready" | "missing" | "error";
        detail?: string }>> {
        return Promise.all(this.settings.destinations.filter(dest => dest.enabled).map(dest => this.repositoryStatusFor(dest)));
    }

    /** Initialise le repo d'une destination si pas encore fait */
    async initRepoFor(dest: BackupDestination): Promise<void> {
        const status = await this.repositoryStatusFor(dest);
        if (status.state === "ready") {
            log.info("backup", `Repository already initialized — label=${dest.label} type=${dest.type}`);
            return;
        }
        if (status.state !== "missing") {
            throw new Error(`"${dest.label}" — ${status.detail ?? "Dépôt inaccessible"}. Initialisation refusée.`);
        }
        // Only a demonstrably absent repository is initialized. Even an init race
        // must be rechecked (never silently accept an existing repository).
        try {
            await this.resticFor(dest, [ "init" ]);
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            if (!message.includes("config file already exists")) {
                throw error;
            }
        }
        const verified = await this.repositoryStatusFor(dest);
        if (verified.state !== "ready") {
            throw new Error(`"${dest.label}" — Initialisation non vérifiée (${verified.detail ?? verified.state})`);
        }
        log.info("backup", `Repository initialized and verified — label=${dest.label} type=${dest.type}`);
    }

    /** Initialise la première destination activée (compat route /backup/init) */
    async initRepo(): Promise<void> {
        if (this.repositoryResetting) {
            throw new Error("Local Restic repository reset in progress");
        }
        const dest = this.settings.destinations.find(d => d.enabled);
        if (!dest) {
            throw new Error("Aucune destination activée");
        }
        await this.initRepoFor(dest);
    }

    /** Full mount inventory, even mounts hidden from the backup volume selector. */
    async getAllHostBackupMounts(): Promise<MountedVolume[]> {
        const inspected = await resolveCurrentContainer();
        if (!Array.isArray(inspected.Mounts)) {
            throw new Error("Cannot inspect Docker mounts; repository safety check failed");
        }
        return inspected.Mounts.filter(m =>
            (m.Type === "bind" || m.Type === "volume") &&
            typeof m.Source === "string" && typeof m.Destination === "string"
        ).map(m => ({ source: m.Source!,
            destination: m.Destination! }));
    }

    private localDestinationForReset(label: string): BackupDestination {
        const matches = this.settings.destinations.filter(d => d.label === label);
        if (matches.length !== 1 || !matches[0].enabled || matches[0].type !== "local") {
            throw new Error("Choose exactly one enabled local Restic destination");
        }
        return matches[0];
    }

    private async inspectLocalRepositoryReset(label: string, guarded = false): Promise<{
        repoPath: string;
        fingerprint: string;
        snapshots: number;
    }> {
        if (!guarded && (this.repositoryResetting || this.isBackupRunActive() || this.isRestoreRunActive())) {
            throw new Error("A backup, restore or repository reset is running");
        }
        const destination = this.localDestinationForReset(label);
        const raw = destination.local?.path ?? "";
        const mounts = await this.getAllHostBackupMounts();
        // Forbid mount roots, host filesystem roots, symlinked parents and any
        // path outside a persistent mount. This is also repeated at confirmation.
        const repoPath = assertLocalRepositoryLocation(raw, mounts, [
            this.dataDir, STACKS_DIR, "/app/data", "/opt/stacks",
        ]);
        const mapped = resolveHostRepositoryPath(repoPath, mounts);
        if (this.settings.destinations.some(other => {
            if (other === destination || other.type !== "local" || !other.local?.path) {
                return false;
            }
            const another = resolveHostRepositoryPath(other.local.path, mounts);
            return another === mapped || another.startsWith(`${mapped}${path.sep}`) || mapped.startsWith(`${another}${path.sep}`);
        })) {
            throw new Error("Another configured local repository overlaps this repository");
        }
        // Canonicalize BEFORE accessing on-disk files, reject symlink aliases.
        const canonicalRepo = fsSync.realpathSync(repoPath);
        if (canonicalRepo !== repoPath) {
            throw new Error("Repository path contains symbolic links");
        }
        const stat = await fs.lstat(canonicalRepo);
        if (!stat.isDirectory() || stat.isSymbolicLink()) {
            throw new Error("Repository is missing, redirected or not a real directory");
        }
        const configPath = path.join(canonicalRepo, "config");
        const configStat = await fs.lstat(configPath);
        if (!configStat.isFile() || configStat.isSymbolicLink()) {
            throw new Error("Invalid or symlinked Restic config");
        }
        if (!destination.resticPassword || destination.resticPassword === "***") {
            throw new Error("Configure the existing Restic password before resetting");
        }
        // Wrong passwords cannot trigger an automatic reset.
        const output = await this.resticFor(destination, [ "snapshots" ], {}, [], 60_000);
        const snapshots = JSON.parse(output) as unknown;
        if (!Array.isArray(snapshots)) {
            throw new Error("Unable to inspect Restic snapshots");
        }
        const fingerprint = [ stat.dev, stat.ino, stat.ctimeMs, stat.mtimeMs,
            configStat.ctimeMs, configStat.mtimeMs,
            createHash("sha256").update(output).digest("hex") ].join(":");
        return { repoPath,
            fingerprint,
            snapshots: snapshots.length };
    }

    /** Remove only the reset destination from active history. Other destinations survive. */
    private async clearResetDestinationHistory(label: string): Promise<void> {
        const saved = backupHistory.map(entry => ({ ...entry,
            destinations: entry.destinations?.map(d => ({ ...d })) }));
        const filtered = saved.flatMap(entry => {
            if (!entry.destinations?.some(d => d.label === label)) {
                return [ entry ];
            }
            const remaining = entry.destinations.filter(d => d.label !== label);
            if (remaining.length === 0) {
                return [];
            }
            return [{ ...entry,
                destinations: remaining,
                success: remaining.every(d => d.success),
                snapshotId: remaining.find(d => d.snapshotId)?.snapshotId,
                dataAdded: remaining.reduce((n, d) => n + (d.dataAdded ?? 0), 0),
            }];
        });
        const historical = backupHistory.splice(0, backupHistory.length, ...filtered);
        try {
            // Unlike saveHistory(), failures are fatal here: never silently claim a clean history.
            const temp = `${HISTORY_PATH}.reset-${randomBytes(8).toString("hex")}`;
            await fs.writeFile(temp, JSON.stringify(backupHistory, null, 2), { mode: 0o600 });
            await fs.rename(temp, HISTORY_PATH);
        } catch (error) {
            backupHistory.splice(0, backupHistory.length, ...historical);
            throw error;
        }
    }

    private remoteResetDestination(label: string): BackupDestination {
        const matches = this.settings.destinations.filter(d => d.enabled && d.label === label);
        if (matches.length !== 1 || matches[0].type === "local") {
            throw new Error("Choose exactly one enabled remote Restic destination");
        }
        if (!matches[0].resticPassword || matches[0].resticPassword === "***") {
            throw new Error("The current Restic password is required");
        }
        return matches[0];
    }

    /** Generate a new distinct remote address: old remote bytes are never renamed or deleted. */
    private nextRemoteResetDestination(dest: BackupDestination): BackupDestination {
        const next = structuredClone(dest);
        const suffix = `-dockge-reset-${randomBytes(8).toString("hex")}`;
        const append = (p: string): string => {
            if (!p || p === "/" || p === "." || p.includes("..") || p.includes("\\")) {
                throw new Error("Unsafe remote repository path");
            }
            return p.replace(/\/+$/, "") + suffix;
        };
        if (next.type === "sftp" && next.sftp) {
            next.sftp.path = append(next.sftp.path);
        } else if (next.type === "s3" && next.s3) {
            next.s3.path = append(next.s3.path);
        } else if (next.type === "rest" && next.rest) {
            const url = new URL(next.rest.url);
            if (!url.pathname || url.pathname === "/" || url.search || url.hash || ![ "http:", "https:" ].includes(url.protocol)) {
                throw new Error("REST repository URL must contain a dedicated path, without query or fragment");
            }
            url.pathname = append(url.pathname);
            next.rest.url = url.toString();
        } else {
            throw new Error("Unsupported remote destination");
        }
        return next;
    }

    private async inspectRemoteReset(label: string, guarded = false): Promise<{
        current: BackupDestination;
        oldUrl: string;
        fingerprint: string;
        snapshots: number;
    }> {
        if (!guarded && (this.repositoryResetting || this.isBackupRunActive() || this.isRestoreRunActive())) {
            throw new Error("A backup, restore or reset is in progress");
        }
        const current = this.remoteResetDestination(label);
        const oldUrl = buildRepoUrl(current);
        const output = await this.resticFor(current, [ "snapshots" ], {}, [], 60_000);
        const snapshots = JSON.parse(output) as unknown;
        if (!Array.isArray(snapshots)) {
            throw new Error("Unable to inspect existing remote snapshots");
        }
        const fingerprint = createHash("sha256").update(JSON.stringify(current) + output).digest("hex");
        return { current,
            oldUrl,
            fingerprint,
            snapshots: snapshots.length };
    }

    async previewRepositoryReset(label: string): Promise<{
        label: string;
        path: string;
        archivedPath?: string;
        snapshots: number;
        token: string;
        confirmation: string;
    }> {
        const matches = this.settings.destinations.filter(d => d.label === label && d.enabled);
        if (matches.length !== 1) {
            throw new Error("Unknown or ambiguous enabled destination");
        }
        if (matches[0].type === "local") {
            return this.previewLocalRepositoryReset(label);
        }
        const info = await this.inspectRemoteReset(label);
        const next = this.nextRemoteResetDestination(info.current);
        const newUrl = buildRepoUrl(next);
        if (this.settings.destinations.some(d => buildRepoUrl(d) === newUrl)) {
            throw new Error("New repository conflicts with an existing destination");
        }
        const token = randomBytes(24).toString("hex");
        this.pendingRemoteResets.set(label, { token,
            expires: Date.now() + 5 * 60_000,
            fingerprint: info.fingerprint,
            oldUrl: info.oldUrl,
            next });
        return { label,
            path: next.type === "rest" ? next.rest!.url : newUrl,
            archivedPath: info.current.type === "rest" ? info.current.rest!.url : info.oldUrl,
            snapshots: info.snapshots,
            token,
            confirmation: `RÉINITIALISER ${label}` };
    }

    async confirmRepositoryReset(value: unknown): Promise<{ label: string;
        path: string;
        archivedPath: string }> {
        const body = value as Record<string, unknown> | null;
        const label = typeof body?.label === "string" ? body.label : "";
        const matches = this.settings.destinations.filter(d => d.label === label && d.enabled);
        if (matches.length !== 1) {
            throw new Error("Unknown or ambiguous destination");
        }
        if (matches[0].type === "local") {
            return this.confirmLocalRepositoryReset(value);
        }
        const pending = this.pendingRemoteResets.get(label);
        if (!pending || Date.now() >= pending.expires || body?.token !== pending.token ||
            body?.acknowledgeLoss !== true || body?.acknowledgeArchive !== true ||
            body?.confirmation !== `RÉINITIALISER ${label}`) {
            throw new Error("Fresh preview and all confirmations required");
        }
        this.pendingRemoteResets.delete(label);
        if (this.repositoryResetting || this.isBackupRunActive() || this.isRestoreRunActive()) {
            throw new Error("A backup, restore or reset is already running");
        }
        this.repositoryResetting = true;
        if (!this.backupRunLock.acquire(true)) {
            this.repositoryResetting = false;
            throw new Error("Backup already running");
        }
        try {
            const info = await this.inspectRemoteReset(label, true);
            if (info.fingerprint !== pending.fingerprint || info.oldUrl !== pending.oldUrl) {
                throw new Error("Remote repository changed since preview");
            }
            const next = pending.next;
            // A network/auth error must NOT be mistaken for a missing repository.
            const status = await this.repositoryStatusFor(next);
            if (status.state !== "missing") {
                throw new Error(`New remote repository is not provably absent: ${status.detail ?? status.state}`);
            }
            await this.resticFor(next, [ "init" ]);
            const verified = await this.repositoryStatusFor(next);
            if (verified.state !== "ready") {
                throw new Error("New remote repository could not be verified");
            }
            const previous = this.settings.destinations;
            const modified = previous.map(d => d === info.current ? next : d);
            const temp = `${this.settingsPath}.reset-${randomBytes(8).toString("hex")}`;
            try {
                await fs.writeFile(temp, JSON.stringify({ ...this.settings,
                    destinations: modified }, null, 2), { mode: 0o600 });
                await fs.rename(temp, this.settingsPath);
                this.settings.destinations = modified;
            } catch (error) {
                await fs.unlink(temp).catch(() => {});
                throw error;
            }
            // Configuration has switched; old repository remains untouched at oldUrl.
            await this.clearResetDestinationHistory(label);
            log.info("backup", `Remote Restic repository switched: ${label}, old endpoint preserved`);
            return { label,
                path: next.type === "rest" ? next.rest!.url : buildRepoUrl(next),
                archivedPath: info.current.type === "rest" ? info.current.rest!.url : info.oldUrl };
        } finally {
            this.backupRunLock.release();
            this.repositoryResetting = false;
        }
    }

    /** Read-only preview: five-minute, one-time token; never deletes a repository. */
    async previewLocalRepositoryReset(label: string): Promise<{
        label: string;
        path: string;
        snapshots: number;
        token: string;
        confirmation: string;
    }> {
        const info = await this.inspectLocalRepositoryReset(label);
        const token = randomBytes(24).toString("hex");
        this.pendingRepositoryResets.set(label, {
            token,
            expires: Date.now() + 5 * 60_000,
            fingerprint: info.fingerprint,
            repoPath: info.repoPath,
        });
        return { label,
            path: info.repoPath,
            snapshots: info.snapshots,
            token,
            confirmation: `RÉINITIALISER ${label}` };
    }

    /** Archive by atomic rename, create a fresh repo; never remove archived data. */
    async confirmLocalRepositoryReset(value: unknown): Promise<{ label: string;
        path: string;
        archivedPath: string }> {
        const body = value as Record<string, unknown> | null;
        const label = typeof body?.label === "string" ? body.label : "";
        const pending = this.pendingRepositoryResets.get(label);
        if (!pending || Date.now() >= pending.expires || body?.token !== pending.token ||
            body?.acknowledgeLoss !== true || body?.acknowledgeArchive !== true ||
            body?.confirmation !== `RÉINITIALISER ${label}`) {
            throw new Error("Fresh preview, acknowledgements and exact confirmation are required");
        }
        this.pendingRepositoryResets.delete(label);
        if (this.repositoryResetting || this.isBackupRunActive() || this.isRestoreRunActive()) {
            throw new Error("A backup, restore or repository reset is running");
        }
        this.repositoryResetting = true;
        if (!this.backupRunLock.acquire(true)) {
            this.repositoryResetting = false;
            throw new Error("Backup already in progress");
        }
        try {
            // All checks are repeated while other BackupManager backups are blocked.
            const current = await this.inspectLocalRepositoryReset(label, true);
            if (current.repoPath !== pending.repoPath || current.fingerprint !== pending.fingerprint) {
                throw new Error("Repository changed since preview; create a new preview");
            }
            const destination = this.localDestinationForReset(label);
            const repoPath = current.repoPath;
            const parent = path.dirname(repoPath);
            const base = path.basename(repoPath);
            const archivePath = path.join(parent, `.${base}.dockge-restic-archive-${Date.now()}-${randomBytes(8).toString("hex")}`);
            await fs.rename(repoPath, archivePath);
            try {
                await fs.mkdir(repoPath, { mode: 0o700 });
                await this.resticFor(destination, [ "init" ]);
                // Fail if we cannot verify the fresh repository after initialization.
                const state = await this.repositoryStatusFor(destination);
                if (state.state !== "ready") {
                    throw new Error(`New repository not verified: ${state.detail ?? state.state}`);
                }
            } catch (error: unknown) {
                // Preserve incomplete output; restore the original path if possible.
                const failedPath = `${repoPath}.failed-init-${randomBytes(8).toString("hex")}`;
                try {
                    // mkdir may have failed before creating anything: ENOENT is OK.
                    let newPathExists = false;
                    try {
                        await fs.lstat(repoPath);
                        newPathExists = true;
                    } catch (statError: unknown) {
                        if ((statError as NodeJS.ErrnoException).code !== "ENOENT") {
                            throw statError;
                        }
                    }
                    if (newPathExists) {
                        await fs.rename(repoPath, failedPath);
                    }
                    await fs.rename(archivePath, repoPath);
                } catch (rollbackError: unknown) {
                    throw new AggregateError([ error, rollbackError ], `Restic initialization failed; original repository retained at ${archivePath}, rollback also failed`, { cause: rollbackError });
                }
                throw error;
            }
            await this.clearResetDestinationHistory(label);
            log.info("backup", `Local Restic repository reset; previous repository archived: ${archivePath}`);
            return { label,
                path: repoPath,
                archivedPath: archivePath };
        } finally {
            this.backupRunLock.release();
            this.repositoryResetting = false;
        }
    }

    /**
     * Rétention dédiée aux snapshots créés juste avant un self-update.
     * Le tag d'installation est stable et propre à cette instance, afin qu'un
     * dépôt Restic partagé ne soit jamais nettoyé pour le compte d'une autre instance.
     * Cette méthode n'est appelée qu'après vérification du nouveau snapshot.
     */
    async pruneSelfUpdateSnapshots(
        backup: BackupResult,
        instanceTag: string,
        keepLast = 2,
        onProgress?: (progress: BackupProgress) => void,
    ): Promise<Array<{ label: string;
        removed: number;
        error?: string }>> {
        if (!/^self-update-instance-[a-f0-9]{16}$/.test(instanceTag)) {
            throw new ValidationError("Tag de rétention self-update invalide");
        }
        const keep = Math.max(1, Math.floor(keepLast));
        const results: Array<{ label: string;
            removed: number;
            error?: string }> = [];
        const successfulDestinations = (backup.destinations ?? []).filter(destination => destination.success);
        let destinationIndex = 0;

        for (const backedUp of successfulDestinations) {
            destinationIndex += 1;
            onProgress?.({
                phase: "retention",
                label: backedUp.label,
                destinationIndex,
                destinationCount: successfulDestinations.length,
            });
            const dest = this.settings.destinations.find(candidate => candidate.enabled && candidate.label === backedUp.label);
            if (!dest) {
                results.push({ label: backedUp.label,
                    removed: 0,
                    error: "Destination de backup introuvable" });
                continue;
            }

            try {
                try {
                    await this.resticFor(dest, [ "unlock" ]);
                } catch { /* ignore stale lock cleanup */ }

                const raw = await this.resticFor(dest, [ "snapshots", "--tag", instanceTag ]);
                const snapshots = JSON.parse(raw) as ResticSnapshot[];
                const ordered = snapshots
                    .filter(snapshot => typeof snapshot.id === "string" && typeof snapshot.time === "string")
                    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time));

                const expired = ordered.slice(keep);
                onProgress?.({
                    phase: "retention",
                    label: dest.label,
                    destinationIndex,
                    destinationCount: successfulDestinations.length,
                    snapshotsToRemove: expired.length,
                });
                if (expired.length === 0) {
                    results.push({ label: dest.label,
                        removed: 0 });
                    continue;
                }

                const ids = expired.map(snapshot => assertSafeResticId(snapshot.id));
                // Forget only these expired snapshots. Repository-wide repacking belongs to
                // regular backup retention, not the critical path of each application update.
                await this.resticFor(dest, [ "forget", ...ids ], {}, [], 5 * 60_000);
                results.push({ label: dest.label,
                    removed: ids.length });
                log.info(
                    "self-update",
                    `Self-update Restic retention — label=${dest.label} removed=${ids.length} retained=${Math.min(keep, ordered.length)}`,
                );
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                results.push({ label: dest.label,
                    removed: 0,
                    error: message });
                log.warn("self-update", `Self-update Restic retention failed — label=${dest.label} error=${message}`);
            }
        }

        return results;
    }

    // ── Backup ────────────────────────────────────────────────────

    /**
     * Déclenche un backup immédiat si le backup est activé et si l'option
     * backupOnSave est activée. Un cooldown de 60 s évite les déclenchements
     * en rafale lors de sauvegardes successives rapides.
     */
    triggerBackupOnSave(stackName: string): void {
        if (!this.settings.enabled || !this.settings.backupOnSave) {
            return;
        }
        const now = Date.now();
        if (now - this.lastOnSaveTrigger < 60_000) {
            console.log(`[BackupManager] on-save skipped (cooldown) — stack "${stackName}"`);
            return;
        }
        this.lastOnSaveTrigger = now;
        console.log(`[BackupManager] Backup triggered by saving "${stackName}"`);
        this.runBackup({ skipForget: true,
            tag: "on-save",
            trigger: "on-save" })
            .catch(e => console.error("[BackupManager] on-save backup failed:", e));
    }

    async runBackup(opts: {
        skipForget?: boolean;
        tag?: string;
        trigger?: "scheduled" | "manual" | "on-save";
        stackName?: string;
        onProgress?: (progress: BackupProgress) => void;
        additionalPaths?: string[];
        selfUpdateOnly?: boolean;
        suppressNotification?: boolean;
        additionalTags?: string[];
    } = {}): Promise<BackupResult> {
        if (isZerobyteApplicationBackupActive()) {
            throw new Error("Zerobyte application backup in progress; native backup deferred");
        }
        if (this.repositoryResetting) {
            throw new Error("Local Restic repository reset in progress");
        }
        const applicationAdmission = tryReserveApplicationData("backup");
        if (!applicationAdmission) {
            throw new Error("Application update in progress; native backup deferred");
        }
        if (!this.backupRunLock.acquire(this.settings.preventConcurrentBackups)) {
            applicationAdmission.release();
            this.recordBlockedBackup(opts.trigger ?? (opts.tag === "on-save" ? "on-save" : "manual"));
            throw new BackupAlreadyRunningError();
        }
        try {
            return await this.runBackupUnlocked(opts);
        } finally {
            this.backupRunLock.release();
            applicationAdmission.release();
        }
    }

    private async runBackupUnlocked(opts: {
        skipForget?: boolean;
        tag?: string;
        trigger?: "scheduled" | "manual" | "on-save";
        stackName?: string;
        onProgress?: (progress: BackupProgress) => void;
        additionalPaths?: string[];
        selfUpdateOnly?: boolean;
        suppressNotification?: boolean;
        additionalTags?: string[];
    } = {}): Promise<BackupResult> {
        const start = Date.now();
        const trigger = opts.trigger ?? (opts.tag === "on-save" ? "on-save" : "manual");
        const result: BackupResult = {
            success: false,
            trigger,
            duration: 0,
            timestamp: new Date().toISOString(),
            destinations: [],
        };

        const activeDests = this.settings.destinations.filter(d => d.enabled);
        if (activeDests.length === 0) {
            result.error = "Aucune destination de backup activée";
            backupHistory.unshift(result);
            if (backupHistory.length > 20) {
                backupHistory.splice(20);
            }
            await saveHistory();
            return result;
        }

        const { paths, warnings } = await this.buildBackupPaths(
            opts.stackName,
            opts.additionalPaths,
            !opts.selfUpdateOnly,
        );
        result.warnings = warnings;
        if (paths.length === 0) {
            result.error = warnings.length > 0
                ? `Aucun fichier à sauvegarder — ${warnings.join(" ; ")}`
                : "Aucun fichier à sauvegarder";
            backupHistory.unshift(result);
            if (backupHistory.length > 20) {
                backupHistory.splice(20);
            }
            await saveHistory();
            return result;
        }

        const tags = [ "dockge-enhanced", new Date().toISOString().slice(0, 10), trigger ];
        if (opts.tag && !tags.includes(opts.tag)) {
            tags.push(opts.tag);
        }
        for (const additionalTag of opts.additionalTags ?? []) {
            const tag = additionalTag.trim();
            if (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(tag)) {
                throw new ValidationError("Tag Restic additionnel invalide");
            }
            if (!tags.includes(tag)) {
                tags.push(tag);
            }
        }
        const builtinExcludes = [ "*.log", "__pycache__", "node_modules" ];
        const userExcludes = this.settings.excludePatterns ?? [];
        const installationHost = await this.getResticHostId();
        // Exclude Restic repositories *and* archived versions, including aliases
        // of the same Docker bind mount. If discovery fails, abort this backup.
        const localRepositories = this.settings.destinations.filter(d => d.type === "local" && d.local?.path).map(d => d.local!.path);
        const repositoryMounts = await this.getAllHostBackupMounts();
        await checkRepositorySourceOverlap(paths, localRepositories, repositoryMounts);
        const repoExcludes = resticRepositoryExcludes(
            paths,
            [ ...new Set([ ...localRepositories, ...await canonicalRepositoryPaths(localRepositories) ]) ],
            repositoryMounts,
        );
        result.coverage = {
            paths: paths.map(p => coverageHostPath(p, repositoryMounts)).filter((p): p is string => p !== null),
            excludes: [ ...builtinExcludes, ...userExcludes, ...repoExcludes ],
            destinations: activeDests.map(coverageDestination),
        };
        const resticArgs = buildBackupArgs({
            paths,
            tags,
            excludes: [ ...builtinExcludes, ...userExcludes, ...repoExcludes ],
            // Les backups minimaux de self-update forment une chaîne distincte : ils ne
            // deviennent ni parents ni candidats à la rétention des backups ordinaires.
            host: opts.selfUpdateOnly ? `${installationHost}-self-update` : installationHost,
        });

        let totalDataAdded = 0;
        let allSuccess = true;
        let preparedStacks: PreparedStack[];

        console.log(`[BackupManager] ▶ Backup started (${activeDests.length} destination(s))`);

        try {
            preparedStacks = await this.prepareStacksForBackup(opts.stackName);
        } catch (e: unknown) {
            const message = e instanceof Error ? e.message : String(e);
            result.error = `Préparation des stacks échouée : ${message}`;
            result.duration = Date.now() - start;
            backupHistory.unshift(result);
            if (backupHistory.length > 20) {
                backupHistory.splice(20);
            }
            await saveHistory();
            if (!opts.suppressNotification) {
                await this.sendNotification(result);
            }
            return result;
        }

        try {
            for (const dest of activeDests) {
                const destResult: DestinationResult = {
                    label: dest.label,
                    type: dest.type,
                    success: false,
                    warnings,
                };

                const destStart = Date.now();
                this.runningDests.set(dest.label, destStart);
                log.info("backup", `Destination started — label=${dest.label} type=${dest.type} trigger=${trigger}`);

                try {
                    if (!dest.resticPassword) {
                        throw new Error(`Restic password is not configured for "${dest.label}"`);
                    }

                    // Libère un éventuel verrou obsolète avant toute opération restic
                    try {
                        await this.resticFor(dest, [ "unlock" ]);
                    } catch { /* ignore */ }

                    await this.initRepoFor(dest);

                    const stdout = await this.resticFor(dest, resticArgs, {}, [ 3 ], undefined, (progress) => {
                        opts.onProgress?.({ phase: "backup",
                            label: dest.label,
                            ...progress });
                    });

                    const lines = stdout.split("\n").filter(Boolean);
                    const summary = lines.reduce<Record<string, unknown> | null>((acc, line) => {
                        try {
                            const obj = JSON.parse(line) as Record<string, unknown>;
                            return obj.message_type === "summary" ? obj : acc;
                        } catch {
                            return acc;
                        }
                    }, null);

                    // Collecte les fichiers non lisibles signalés par restic (exit 3)
                    const resticErrors = lines.flatMap(line => {
                        try {
                            const obj = JSON.parse(line) as Record<string, unknown>;
                            if (obj.message_type === "error") {
                                const msg = (obj.error as Record<string, unknown>)?.message ?? obj.item ?? line;
                                return [ String(msg) ];
                            }
                        } catch { /* ignore */ }
                        return [];
                    });
                    if (resticErrors.length > 0) {
                        if (!result.warnings) {
                            result.warnings = [];
                        }
                        result.warnings.push(...resticErrors.map(m => `[${dest.label}] ${m}`));
                        if (!destResult.warnings) {
                            destResult.warnings = [];
                        }
                        destResult.warnings.push(...resticErrors);
                    }

                    destResult.success = true;
                    destResult.snapshotId = (summary?.snapshot_id as string)?.slice(0, 8);
                    destResult.dataAdded = summary?.data_added as number ?? 0;
                    totalDataAdded += destResult.dataAdded;

                    if (!result.snapshotId) {
                        result.snapshotId = destResult.snapshotId;
                    }
                    if (!result.filesNew) {
                        result.filesNew = summary?.files_new as number ?? 0;
                    }
                    if (!result.filesChanged) {
                        result.filesChanged = summary?.files_changed as number ?? 0;
                    }

                    console.log(
                    `[BackupManager] ✓ "${dest.label}" completed in ${formatDuration(Date.now() - destStart)}` +
                    ` — Snapshot ${destResult.snapshotId} +${formatBytes(destResult.dataAdded)}` +
                    (opts.skipForget ? " [on-save, pruning deferred]" : "")
                    );
                } catch (e: unknown) {
                    destResult.error = e instanceof Error ? e.message : String(e);
                    allSuccess = false;
                    if (!result.error) {
                        result.error = destResult.error;
                    }
                    console.error(
                        "[BackupManager] Destination failed:",
                        dest.label,
                    `after ${formatDuration(Date.now() - destStart)}:`,
                    destResult.error
                    );
                } finally {
                    this.runningDests.delete(dest.label);
                }

                result.destinations!.push(destResult);
            }
        } finally {
            const cleanupErrors = await this.restorePreparedStacks(preparedStacks);
            if (cleanupErrors.length > 0) {
                allSuccess = false;
                result.warnings = [ ...(result.warnings ?? []), ...cleanupErrors ];
                if (!result.error) {
                    result.error = cleanupErrors[0];
                }
            }
        }

        // La rétention et le test de lecture n'exigent pas que les applications restent arrêtées.
        if (!opts.skipForget && opts.tag !== "self-update") {
            for (let i = 0; i < activeDests.length; i++) {
                const dest = activeDests[i];
                const destResult = result.destinations![i];
                if (!destResult?.success) {
                    continue;
                }
                try {
                    await this.runForgetFor(dest);
                    if (this.settings.restoreTest && destResult.snapshotId) {
                        destResult.restoreTest = await this.runRestoreTest(dest, destResult.snapshotId);
                        if (!destResult.restoreTest.ok && !destResult.restoreTest.skipped) {
                            const msg = destResult.restoreTest.error ?? "Lecture du snapshot impossible";
                            result.warnings = [ ...(result.warnings ?? []), `[${dest.label}] Restore test échoué : ${msg}` ];
                        }
                    }
                } catch (e: unknown) {
                    const msg = e instanceof Error ? e.message : String(e);
                    allSuccess = false;
                    destResult.success = false;
                    destResult.error = msg;
                    if (!result.error) {
                        result.error = msg;
                    }
                }
            }
        }

        console.log(`[BackupManager] ✓ Backup completed in ${formatDuration(Date.now() - start)} — ${allSuccess ? "success" : "failure(s)"}`);

        result.success = allSuccess;
        result.dataAdded = totalDataAdded;
        result.duration = Date.now() - start;

        backupHistory.unshift(result);
        if (backupHistory.length > 20) {
            backupHistory.splice(20);
        }
        await saveHistory();

        if (!opts.suppressNotification) {
            await this.sendNotification(result);
        }

        return result;
    }

    private async getExternalStackSources(): Promise<{ sources: BackupStackSource[];
        warnings: string[] }> {
        const sources: BackupStackSource[] = [];
        const warnings: string[] = [];
        for (const registration of await this.externalStackManager.list()) {
            try {
                const verified = await this.externalStackManager.assertRegisteredPath(registration);
                sources.push({
                    name: verified.name,
                    project: verified.project,
                    composeFile: verified.composeFile,
                    configFiles: verified.configFiles,
                    envFiles: verified.envFiles,
                    metadataFile: path.join(DATA_DIR, "external-stack-meta", `${verified.name}.json`),
                    workingDir: verified.workingDir,
                });
            } catch (e: unknown) {
                warnings.push(`Stack externe "${registration.name}" ignorée : ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        return { sources,
            warnings };
    }

    private async findManagedStackSource(stack: string): Promise<BackupStackSource> {
        const stacksRoot = path.resolve(STACKS_DIR);
        const stackDir = path.resolve(stacksRoot, stack);
        if (stackDir === stacksRoot || !stackDir.startsWith(stacksRoot + path.sep)) {
            throw new Error(`Nom de stack invalide : "${stack}"`);
        }
        for (const name of [ "compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml" ]) {
            const candidate = path.join(stackDir, name);
            try {
                await fs.access(candidate);
                return { name: stack,
                    composeFile: candidate,
                    configFiles: [ candidate ],
                    metadataFile: path.join(stackDir, ".dockge-meta.json"),
                    workingDir: stackDir };
            } catch { /* next */ }
        }
        throw new Error(`Compose introuvable pour la stack "${stack}"`);
    }

    private async findStackSource(stack: string): Promise<BackupStackSource> {
        try {
            return await this.findManagedStackSource(stack);
        } catch (managedError) {
            const registration = await this.externalStackManager.get(stack);
            if (!registration) {
                throw managedError;
            }
            const verified = await this.externalStackManager.assertRegisteredPath(registration);
            return {
                name: verified.name,
                project: verified.project,
                composeFile: verified.composeFile,
                configFiles: verified.configFiles,
                envFiles: verified.envFiles,
                metadataFile: path.join(DATA_DIR, "external-stack-meta", `${verified.name}.json`),
                workingDir: verified.workingDir,
            };
        }
    }

    private async prepareStacksForBackup(stackName?: string): Promise<PreparedStack[]> {
        const prepared: PreparedStack[] = [];
        const excluded = new Set(this.settings.excludedStacks ?? []);
        try {
            const configuredStacks = Object.keys(this.settings.stackPolicies ?? {}).sort();
            const stacks = stackName ? configuredStacks.filter(stack => stack === stackName) : configuredStacks;
            for (const stack of stacks) {
                if (excluded.has(stack)) {
                    continue;
                }
                const policy = normalizeStackBackupPolicy(this.settings.stackPolicies[stack]);
                if (policy.mode === "hot") {
                    continue;
                }
                const source = await this.findStackSource(stack);
                const { composeFile, configFiles, envFiles, project, workingDir: cwd } = source;
                const entry: PreparedStack = { stack,
                    policy,
                    composeFile,
                    configFiles,
                    envFiles,
                    project,
                    workingDir: cwd,
                    runningServices: [] };

                if (policy.mode === "stop") {
                    const { stdout } = await execFileAsync("docker", buildComposeCommandArgs(composeFile, [ "ps", "--status", "running", "--services" ], project, configFiles, cwd, envFiles), {
                        cwd,
                        timeout: 30_000,
                    });
                    entry.runningServices = stdout.split("\n").map(s => s.trim()).filter(Boolean);
                    prepared.push(entry);
                    if (entry.runningServices.length > 0) {
                        await execFileAsync("docker", buildComposeCommandArgs(composeFile, [ "stop", ...entry.runningServices ], project, configFiles, cwd, envFiles), { cwd,
                            timeout: 5 * 60_000 });
                    }
                } else {
                    // Enregistrer avant le pre-hook : le post-hook doit pouvoir réparer
                    // un état partiellement modifié même si la commande retourne une erreur.
                    prepared.push(entry);
                    await this.runStackHook(composeFile, policy, "pre", project, configFiles, cwd, envFiles);
                }
            }
            return prepared;
        } catch (e) {
            const cleanupErrors = await this.restorePreparedStacks(prepared);
            if (cleanupErrors.length > 0) {
                throw new Error(`${e instanceof Error ? e.message : String(e)} ; ${cleanupErrors.join(" ; ")}`, { cause: e });
            }
            throw e;
        }
    }

    private async restorePreparedStacks(prepared: PreparedStack[]): Promise<string[]> {
        const errors: string[] = [];
        for (const entry of [ ...prepared ].reverse()) {
            try {
                const cwd = entry.workingDir;
                if (entry.policy.mode === "stop" && entry.runningServices.length > 0) {
                    await execFileAsync("docker", buildComposeCommandArgs(entry.composeFile, [ "start", ...entry.runningServices ], entry.project, entry.configFiles, cwd, entry.envFiles), { cwd,
                        timeout: 5 * 60_000 });
                } else if (entry.policy.mode === "hooks") {
                    await this.runStackHook(entry.composeFile, entry.policy, "post", entry.project, entry.configFiles, cwd, entry.envFiles);
                }
            } catch (e: unknown) {
                errors.push(`Stack "${entry.stack}" non restaurée correctement : ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        return errors;
    }

    private async runStackHook(composeFile: string, policy: StackBackupPolicy, phase: "pre" | "post", project?: string, configFiles?: string[], workingDir?: string, envFiles?: string[]): Promise<void> {
        const command = phase === "pre" ? policy.preHook : policy.postHook;
        if (!command?.trim()) {
            return;
        }
        if (!policy.hookService?.trim()) {
            throw new Error("Service requis pour les hooks applicatifs");
        }
        const args = buildComposeCommandArgs(composeFile, [ "exec", "-T", policy.hookService.trim(), "sh", "-c", command ], project, configFiles, workingDir, envFiles);
        await execFileAsync("docker", args, {
            cwd: workingDir ?? path.dirname(composeFile),
            timeout: 5 * 60_000,
            maxBuffer: 2 * 1024 * 1024,
        });
    }

    private async buildBackupPaths(
        stackName?: string,
        additionalPaths: string[] = [],
        includeConfiguredData = true,
    ): Promise<BackupPathsResult> {
        const paths: string[] = [];
        const warnings: string[] = [];
        const seen = new Set<string>();

        const addExistingPath = async (candidate: string, label: string): Promise<void> => {
            const p = candidate.trim();
            if (!p) {
                return;
            }
            try {
                await fs.access(p);
                if (!seen.has(p)) {
                    seen.add(p);
                    paths.push(p);
                }
            } catch {
                warnings.push(`${label} absent ou non monté : ${p}`);
            }
        };

        for (const additionalPath of additionalPaths) {
            await addExistingPath(additionalPath, "Chemin obligatoire");
        }

        // Parcourt les stacks natives et externes enregistrées.
        const excludedSet = new Set(this.settings.excludedStacks ?? []);
        const addStackFiles = async (source: BackupStackSource): Promise<void> => {
            if (excludedSet.has(source.name)) {
                console.log(`[BackupManager] Stack "${source.name}" excluded from backup — skipped`);
                return;
            }
            for (const composeConfig of source.configFiles?.length ? source.configFiles : [ source.composeFile ]) {
                await addExistingPath(composeConfig, `Compose de la stack ${source.name}`);
            }

            if (source.metadataFile) {
                try {
                    await fs.access(source.metadataFile);
                    await addExistingPath(source.metadataFile, "Métadonnées");
                } catch { /* optionnel */ }
            }

            if (this.settings.includeEnvFiles) {
                const envCandidates = source.envFiles?.length ? source.envFiles : [ path.join(source.workingDir, ".env") ];
                for (const envPath of envCandidates) {
                    try {
                        await fs.access(envPath);
                        await addExistingPath(envPath, "Fichier d'environnement");
                    } catch { /* optionnel */ }
                }
            }
        };

        if (stackName) {
            try {
                await addStackFiles(await this.findStackSource(stackName));
            } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                warnings.push(`Impossible de préparer les fichiers de la stack "${stackName}" : ${msg}`);
            }
        } else {
            const managedNames = new Set<string>();
            try {
                for (const stack of await fs.readdir(STACKS_DIR)) {
                    try {
                        const source = await this.findManagedStackSource(stack);
                        managedNames.add(stack);
                        await addStackFiles(source);
                    } catch { /* dossier sans Compose */ }
                }
            } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                warnings.push(`Impossible de lire STACKS_DIR (${STACKS_DIR}) : ${msg}`);
            }

            const external = await this.getExternalStackSources();
            warnings.push(...external.warnings);
            for (const source of external.sources) {
                if (managedNames.has(source.name)) {
                    warnings.push(`Stack externe "${source.name}" ignorée : ce nom est déjà utilisé dans STACKS_DIR`);
                    continue;
                }
                await addStackFiles(source);
            }
        }

        // Les backups de self-update sont volontairement minimaux :
        // compose/.env/.dockge-meta + données Dockge explicitement ajoutées.
        // Les volumes applicatifs et extraPaths appartiennent aux backups généraux.
        if (!stackName && includeConfiguredData) {
            for (const selected of this.settings.volumeBackup?.selectedVolumes ?? []) {
                await addExistingPath(selected, "Volume sélectionné");
            }

            // Chemins supplémentaires configurés
            for (const extra of this.settings.extraPaths ?? []) {
                await addExistingPath(extra, "Chemin supplémentaire");
            }
        }

        return { paths,
            warnings };
    }

    /** Retourne la taille sur disque de DATA_DIR et des volumes sélectionnés */
    async getDirSizes(selectedVolumes: string[] = []): Promise<{ appData: string;
        volumes: Record<string, string> }> {
        const du = async (dir: string): Promise<string> => {
            try {
                return await readDiskUsage(dir);
            } catch {
                return "?";
            }
        };
        const appData = await du(DATA_DIR);
        const volumes: Record<string, string> = {};
        await Promise.all(
            selectedVolumes.filter(v => v.trim()).map(async v => {
                volumes[v] = await du(v);
            })
        );
        return { appData,
            volumes };
    }

    /** Retourne les volumes montés dans le conteneur (filtrés) via docker inspect */
    async getMountedVolumes(): Promise<MountedVolume[]> {
        try {
            const { stdout: hostOut } = await execAsync("hostname", { timeout: 5000 });
            const containerId = hostOut.trim();
            const { stdout } = await execAsync(
                `docker inspect --format '{{json .Mounts}}' ${shellQuote(containerId)}`,
                { timeout: 10000 }
            );
            const raw = JSON.parse(stdout) as Array<{
                Type: string;
                Source: string;
                Destination: string;
            }>;
            return raw.filter(m => {
                if (m.Type === "tmpfs") {
                    return false;
                }
                if (EXCLUDED_VOL_DESTINATIONS.has(m.Destination)) {
                    return false;
                }
                if (EXCLUDED_VOL_PREFIXES.some(p => m.Destination.startsWith(p))) {
                    return false;
                }
                return true;
            }).map(m => ({ source: m.Source,
                destination: m.Destination }));
        } catch {
            return [];
        }
    }

    /** Liste les sous-dossiers immédiats d'un chemin (sans tailles, rapide) */
    async getVolumeDirs(volPath: string): Promise<string[]> {
        const browseRoots = buildVolumeBrowseRoots(await this.getMountedVolumes());
        const checkedPath = await assertExistingPathWithinRoots(volPath, browseRoots);
        const safePath = fsSync.realpathSync(checkedPath);
        if (safePath !== checkedPath) {
            throw new ValidationError("Le chemin a changé pendant la vérification");
        }
        const entries = await fs.readdir(safePath, { withFileTypes: true });
        return entries.filter(e => e.isDirectory()).map(e => e.name).sort();
    }

    /** Retourne les stacks natives et les stacks externes enregistrées et accessibles. */
    async listStacks(): Promise<string[]> {
        const names = new Set<string>();
        try {
            const entries = await fs.readdir(STACKS_DIR, { withFileTypes: true });
            for (const entry of entries) {
                if (entry.isDirectory()) {
                    names.add(entry.name);
                }
            }
        } catch { /* STACKS_DIR indisponible */ }
        const external = await this.getExternalStackSources();
        for (const source of external.sources) {
            names.add(source.name);
        }
        return [ ...names ].sort();
    }

    private async getAuthorizedBackupRoots(): Promise<string[]> {
        const external = await this.getExternalStackSources();
        return [ ...new Set([
            STACKS_DIR,
            ...external.sources.flatMap(source => [
                source.workingDir,
                ...(source.configFiles ?? [ source.composeFile ]),
                ...(source.envFiles ?? []),
                ...(source.metadataFile ? [ source.metadataFile ] : []),
            ]),
            ...(this.settings.volumeBackup?.selectedVolumes ?? []),
            ...(this.settings.extraPaths ?? []),
        ].map(candidate => path.resolve(candidate))) ];
    }

    /** Calcule la taille de chaque sous-dossier d'un chemin (du -sh, à la demande) */
    async getVolumeSubdirSizes(volPath: string): Promise<Record<string, string>> {
        const browseRoots = buildVolumeBrowseRoots(await this.getMountedVolumes());
        const safePath = await assertExistingPathWithinRoots(volPath, browseRoots);
        const dirs = await this.getVolumeDirs(safePath);
        const results: Record<string, string> = {};
        await Promise.all(dirs.map(async dir => {
            const p = await assertExistingPathWithinRoots(path.join(safePath, dir), [ safePath ]);
            try {
                results[dir] = await readDiskUsage(p, 60_000);
            } catch {
                results[dir] = "?";
            }
        }));
        return results;
    }

    private async runForgetFor(dest: BackupDestination): Promise<void> {
        // Libère un éventuel verrou laissé par le backup (ex: crash, timeout)
        try {
            await this.resticFor(dest, [ "unlock" ]);
        } catch { /* ignore */ }

        await this.resticFor(dest, buildRetentionArgs(this.settings.retention, await this.getResticHostId()));
    }

    /** Retourne la première destination activée (pour snapshots/restore) */
    private primaryDest(): BackupDestination {
        const d = this.settings.destinations.find(dest => dest.enabled);
        if (!d) {
            throw new Error("Aucune destination de backup activée");
        }
        return d;
    }

    // ── Snapshots ─────────────────────────────────────────────────

    private cleanupPreview?: { token: string;
        fingerprint: string;
        expires: number };

    async cleanupSnapshots(legacy: unknown, confirmation?: unknown) {
        if (this.repositoryResetting || this.isRestoreRunActive() || isZerobyteApplicationBackupActive() ||
            !this.backupRunLock.acquire(true)) {
            throw new Error("Backup operation in progress");
        }
        this.repositoryResetting = true;
        try {
            const dest = this.primaryDest();
            const current = await this.getResticHostId();
            const repo = JSON.parse(await this.resticFor(dest, [ "cat", "config" ]));
            if (!/^[a-f0-9]{64}$/.test(repo.id)) {
                throw new Error("Invalid repository identity");
            }
            const snapshots: ResticSnapshot[] = JSON.parse(await this.resticFor(dest, [ "snapshots", "--tag", "dockge-enhanced" ]));
            const ids = planSnapshotCleanup(snapshots, current, legacy, this.settings.retention);
            const fingerprint = createHash("sha256").update(JSON.stringify([
                repo.id, current, legacy, ids, snapshots.map(s => s.id).sort(), this.settings.retention,
            ])).digest("hex");
            if (confirmation === undefined) {
                const token = randomBytes(32).toString("hex");
                this.cleanupPreview = { token,
                    fingerprint,
                    expires: Date.now() + 300_000 };
                return { ids,
                    token };
            }
            const preview = this.cleanupPreview;
            this.cleanupPreview = undefined;
            if (!preview || preview.expires <= Date.now() || preview.token !== confirmation ||
                preview.fingerprint !== fingerprint || !ids.length) {
                throw new Error("Fresh cleanup preview required");
            }
            await this.resticFor(dest, [ "unlock" ]);
            // Only confirmed full IDs. Repacking is deferred to routine maintenance.
            await this.resticFor(dest, [ "forget", ...ids ]);
            return { ids };
        } finally {
            this.repositoryResetting = false;
            this.backupRunLock.release();
        }
    }

    async listSnapshots(): Promise<ResticSnapshot[]> {
        try {
            const stdout = await this.resticFor(this.primaryDest(), [ "snapshots", "--tag", "dockge-enhanced" ]);
            return JSON.parse(stdout) as ResticSnapshot[];
        } catch {
            return [];
        }
    }

    async getSnapshotStats(ids: string[] = []): Promise<ResticSnapshotStats> {
        const dest = this.primaryDest();
        const stats: ResticSnapshotStats = { snapshots: {},
            errors: {} };

        const snapshots = await this.listSnapshots();
        const wanted = new Set(ids.map(assertSafeResticId));
        const selectedSnapshots = wanted.size > 0
            ? snapshots.filter(snapshot => wanted.has(snapshot.short_id) || wanted.has(snapshot.id))
            : snapshots.slice(0, 10);

        try {
            const stdout = await this.resticFor(dest, [ "stats", "--mode", "raw-data" ], {}, [], 15_000);
            const repoStats = parseResticStats(stdout);
            stats.repositorySize = repoStats.size;
            stats.repositoryFileCount = repoStats.fileCount;
        } catch (e) {
            stats.errors!.repository = e instanceof Error ? e.message : String(e);
        }

        await mapLimit(selectedSnapshots, 2, async (snapshot) => {
            const id = assertSafeResticId(snapshot.short_id || snapshot.id);
            try {
                if (typeof snapshot.summary?.total_bytes_processed === "number") {
                    stats.snapshots[snapshot.short_id] = {
                        size: snapshot.summary.total_bytes_processed,
                        fileCount: snapshot.summary.total_files_processed,
                    };
                    return;
                }

                const stdout = await this.resticFor(dest, [ "stats", "--mode", "restore-size", id ], {}, [], 8_000);
                const parsed = parseResticStats(stdout);
                stats.snapshots[snapshot.short_id] = {
                    size: parsed.size,
                    fileCount: parsed.fileCount,
                };
            } catch (e) {
                stats.errors![snapshot.short_id] = e instanceof Error ? e.message : String(e);
            }
        });

        if (Object.keys(stats.errors ?? {}).length === 0) {
            delete stats.errors;
        }
        return stats;
    }

    async deleteSnapshot(id: string): Promise<void> {
        if (this.repositoryResetting) {
            throw new Error("Local Restic repository reset in progress");
        }
        const dest = this.primaryDest();
        try {
            await this.resticFor(dest, [ "unlock" ]);
        } catch { /* ignore */ }
        await this.resticFor(dest, [ "forget", assertSafeResticId(id), "--prune" ]);
    }

    /**
     * Liste les fichiers d'un snapshot avec :
     *   - déduplication des alias (même fichier physique accessible via plusieurs chemins montés)
     *   - extraction des noms de services depuis les compose.yaml sur disque
     *   - diskStatus  : comparaison vs fichier actuellement sur le disque
     *   - snapDiff    : comparaison vs snapshot précédent (via restic diff)
     */
    async listSnapshotFiles(snapshotId: string): Promise<SnapshotFile[]> {
        try {
            // ── 1. Trouve le snapshot précédent ─────────────────────────
            const allSnaps = await this.listSnapshots();
            allSnaps.sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());
            const idx = allSnaps.findIndex(
                s => s.id.startsWith(snapshotId) || s.short_id === snapshotId
            );
            const prevSnap = idx > 0 ? allSnaps[idx - 1] : null;
            const currentSnap = idx >= 0 ? allSnaps[idx] : null;
            const external = await this.getExternalStackSources();
            const externalByDir = new Map(external.sources.map(source => [ path.resolve(source.workingDir), source ]));
            const externalByFile = new Map<string, BackupStackSource>();
            for (const source of external.sources) {
                for (const file of [ ...(source.configFiles ?? [ source.composeFile ]), ...(source.envFiles ?? []), ...(source.metadataFile ? [ source.metadataFile ] : []) ]) {
                    externalByFile.set(path.resolve(file), source);
                }
            }

            // ── 1b. Charge les volumes montés pour identifier les fichiers de données ──
            let mountedVols: MountedVolume[] = [];
            try {
                mountedVols = await this.getMountedVolumes();
            } catch {}
            // Plus long en premier → on prend toujours le mount le plus spécifique
            const sortedVols = [ ...mountedVols ].sort((a, b) => b.destination.length - a.destination.length);

            // ── 2. Liste les fichiers du snapshot en deux passes ─────────────
            // restic ls /chemin est NON-RÉCURSIF (enfants directs seulement).
            // Passe A : ls /opt/stacks → liste les sous-dossiers de stacks.
            // Passe B : ls /opt/stacks/stack1 /opt/stacks/stack2 … → liste les
            //           fichiers directement dans chaque stack (compose.yaml, .env).
            // Les deux appels sont petits → resticFor (exec) convient.
            const safeId = assertSafeResticId(snapshotId);

            // Passe A — sous-dossiers de STACKS_DIR
            let passA = "";
            try {
                passA = await this.resticFor(this.primaryDest(), [ "ls", safeId, STACKS_DIR, "--json", "--long" ]);
            } catch { /* backup ciblé externe sans chemin sous STACKS_DIR */ }
            const stackPaths: string[] = [];
            for (const line of passA.split("\n").filter(Boolean)) {
                try {
                    const e = JSON.parse(line) as Record<string, unknown>;
                    if (e.type === "dir" && typeof e.path === "string" && e.path !== STACKS_DIR) {
                        const parentDir = path.dirname(e.path as string);
                        if (parentDir === STACKS_DIR) {
                            stackPaths.push(e.path as string);
                        }
                    }
                } catch { /* ignore */ }
            }
            for (const snapshotPath of currentSnap?.paths ?? []) {
                const candidate = path.resolve(path.dirname(snapshotPath));
                if (externalByDir.has(candidate)) {
                    stackPaths.push(candidate);
                }
                const resolved = path.resolve(snapshotPath);
                if (externalByDir.has(resolved) || externalByFile.has(resolved)) {
                    stackPaths.push(resolved);
                }
            }
            const uniqueStackPaths = [ ...new Set(stackPaths) ];
            console.log(`[BackupManager] listSnapshotFiles: ${uniqueStackPaths.length} stacks detected`);

            if (uniqueStackPaths.length === 0) {
                return [];
            }

            // Passe B — fichiers dans chaque stack (compose.yaml, .env…)
            const passB = await this.resticFor(this.primaryDest(), [ "ls", safeId, ...uniqueStackPaths, "--json", "--long" ]);
            const lsLines = passB.split("\n").filter(line => line.includes("\"type\":\"file\""));
            console.log(`[BackupManager] listSnapshotFiles: ${lsLines.length} files found`);

            // ── 3. Parse et groupe par (stack, name) pour dédupliquer ────
            // Un fichier est "direct dans la stack" s'il se trouve exactement au niveau
            // <stacksBase>/<stack>/<file> — compose.yaml et .env uniquement.
            // Les fichiers imbriqués plus profond (volumes) restent individuels.
            const stacksBase = path.basename(STACKS_DIR);
            type RawEntry = { path: string;
                name: string;
                stack: string;
                size: number;
                mtime: string;
                volumeRelPath?: string };
            const groups = new Map<string, RawEntry[]>();
            const standalones: RawEntry[] = [];

            for (const line of lsLines) {
                let entry: Record<string, unknown>;
                try {
                    entry = JSON.parse(line);
                } catch {
                    continue;
                }
                // restic ls --json : les nodes ont { type: "file"|"dir" }
                // la ligne de résumé du snapshot n'a pas de champ "type"
                if (entry.type !== "file") {
                    continue;
                }

                const filePath = entry.path as string;
                const name = path.basename(filePath);
                const parts = filePath.split("/");
                const stacksIdx = parts.lastIndexOf(stacksBase);
                const externalSource = externalByFile.get(path.resolve(filePath)) ?? externalByDir.get(path.resolve(path.dirname(filePath)));
                const isDirectInManagedStack = stacksIdx >= 0 && parts.length - 1 === stacksIdx + 2;
                const isDirectInStack = isDirectInManagedStack || Boolean(externalSource);
                const stack = externalSource?.name ?? (isDirectInManagedStack ? parts[stacksIdx + 1] : "unknown");

                const raw: RawEntry = {
                    path: filePath,
                    name,
                    stack,
                    size: (entry.size as number) ?? 0,
                    mtime: entry.mtime as string,
                };

                if (isDirectInStack) {
                    const key = `${stack}::${name}`;
                    if (!groups.has(key)) {
                        groups.set(key, []);
                    }
                    groups.get(key)!.push(raw);
                } else {
                    // Tente de rattacher à un volume monté (plus long en premier = plus spécifique)
                    for (const vol of sortedVols) {
                        const prefix = vol.destination.endsWith("/") ? vol.destination : vol.destination + "/";
                        if (filePath.startsWith(prefix)) {
                            const rel = filePath.slice(prefix.length);
                            const firstSeg = rel.split("/")[0];
                            raw.stack = firstSeg || path.basename(vol.destination);
                            raw.volumeRelPath = rel;
                            break;
                        }
                    }
                    standalones.push(raw);
                }
            }

            // ── 4. Construit les SnapshotFile (chemin canonique + aliases) ──
            const fileMap = new Map<string, SnapshotFile>();

            const makeFile = async (entries: RawEntry[]): Promise<SnapshotFile> => {
                // Préfère le chemin sous STACKS_DIR comme canonique, sinon le plus court
                entries.sort((a, b) => {
                    const aCanon = a.path.startsWith(STACKS_DIR + "/") || externalByDir.has(path.resolve(path.dirname(a.path)));
                    const bCanon = b.path.startsWith(STACKS_DIR + "/") || externalByDir.has(path.resolve(path.dirname(b.path)));
                    if (aCanon !== bCanon) {
                        return aCanon ? -1 : 1;
                    }
                    return a.path.length - b.path.length;
                });
                const canon = entries[0];
                const aliases = entries.length > 1 ? entries.slice(1).map(e => e.path) : undefined;

                const externalSource = externalByFile.get(path.resolve(canon.path)) ?? externalByDir.get(path.resolve(path.dirname(canon.path)));
                const isCompose = /^(compose|docker-compose)(\.ya?ml)?$/.test(canon.name)
                    || Boolean(externalSource?.configFiles?.some(file => path.resolve(file) === path.resolve(canon.path)));
                const isEnv = canon.name === ".env"
                    || Boolean(externalSource?.envFiles?.some(file => path.resolve(file) === path.resolve(canon.path)));
                const isVolume = !!canon.volumeRelPath;

                // Statut vs disque
                let diskStatus: "unchanged" | "modified" | "missing";
                try {
                    const stat = await fs.stat(canon.path);
                    diskStatus = stat.mtime.getTime() > new Date(canon.mtime).getTime() + 2000
                        ? "modified" : "unchanged";
                } catch {
                    diskStatus = "missing";
                }

                // Noms de services depuis le compose.yaml sur disque (non-bloquant)
                let services: string[] | undefined;
                if (isCompose && diskStatus !== "missing") {
                    try {
                        const raw = await fs.readFile(canon.path, "utf8");
                        const doc = yaml.load(raw) as Record<string, unknown>;
                        if (doc?.services && typeof doc.services === "object") {
                            services = Object.keys(doc.services as object).filter(Boolean);
                        }
                    } catch { /* non-bloquant */ }
                }

                return {
                    path: canon.path,
                    name: canon.name,
                    stack: canon.stack,
                    ...(canon.volumeRelPath ? { relativePath: canon.volumeRelPath } : {}),
                    services,
                    aliases,
                    type: isCompose ? "compose" : isEnv ? "env" : isVolume ? "volume" : "other",
                    size: canon.size,
                    mtime: canon.mtime,
                    diskStatus,
                    snapDiff: prevSnap ? "unchanged" : "added",
                    prevSnapshotId: prevSnap?.short_id ?? null,
                };
            };

            const allGroups = [
                ...[ ...groups.values() ],
                ...standalones.map(r => [ r ]),
            ];
            console.log(`[BackupManager] listSnapshotFiles: ${allGroups.length} files, building metadata…`);
            const files = await Promise.all(allGroups.map(makeFile));
            console.log("[BackupManager] listSnapshotFiles: metadata ready, starting diff…");

            // Enregistre canonical + aliases dans la map pour la résolution du diff
            for (const file of files) {
                fileMap.set(file.path, file);
                for (const alias of (file.aliases ?? [])) {
                    fileMap.set(alias, file);
                }
            }

            // ── 5. Diff vs snapshot précédent (timeout 15 s — info cosmétique) ─
            // restic diff traverse les deux arbres complets ; sur les gros repos ça
            // peut prendre plusieurs minutes. On abandonne si ça prend trop longtemps
            // et on conserve "unchanged" comme valeur par défaut.
            if (prevSnap) {
                const DIFF_TIMEOUT_MS = 15_000;
                try {
                    const diffPromise = this.resticFor(
                        this.primaryDest(),
                        [ "diff", assertSafeResticId(prevSnap.short_id), assertSafeResticId(snapshotId) ]
                    );
                    const timeoutPromise = new Promise<never>((_, rej) =>
                        setTimeout(() => rej(new Error("restic diff timeout")), DIFF_TIMEOUT_MS)
                    );
                    const diffOut = await Promise.race([ diffPromise, timeoutPromise ]);
                    for (const line of diffOut.split("\n").filter(Boolean)) {
                        let change: Record<string, unknown>;
                        try {
                            change = JSON.parse(line);
                        } catch {
                            continue;
                        }
                        if (change.message_type !== "change") {
                            continue;
                        }
                        const f = fileMap.get(change.path as string);
                        if (!f) {
                            continue;
                        }
                        const mod = change.modifier as string;
                        if (mod === "+") {
                            f.snapDiff = "added";
                        } else if (mod === "M") {
                            f.snapDiff = "modified";
                        }
                    }
                    console.log("[BackupManager] listSnapshotFiles: diff completed");
                } catch (e) {
                    // Timeout ou erreur → on garde "unchanged" par défaut, pas bloquant
                    console.warn(`[BackupManager] listSnapshotFiles: diff skipped (${(e as Error).message})`);
                }
            }

            // ── 6. Dossiers de volumes depuis snapshot.paths ──────────────
            // Les chemins hors STACKS_DIR sont des dossiers de volumes — on les
            // ajoute directement sans restic ls supplémentaire.
            // snapDiff : "added" si le chemin n'était pas dans le snapshot précédent,
            // "unchanged" sinon (on ne peut pas calculer "modified" sans restic diff).
            if (currentSnap) {
                const prevPaths = new Set(prevSnap?.paths ?? []);
                for (const p of currentSnap.paths) {
                    if (p.startsWith(STACKS_DIR + "/") || p === STACKS_DIR) {
                        continue;
                    }
                    if (p === "/var/run/docker.sock" || p === "/etc/hosts" || p === "/etc/hostname") {
                        continue;
                    }
                    const volName = path.basename(p);
                    let diskStatus: "unchanged" | "modified" | "missing" = "missing";
                    try {
                        await fs.stat(p);
                        diskStatus = "unchanged";
                    } catch { /* absent */ }
                    files.push({
                        path: p,
                        name: volName,
                        stack: volName,
                        type: "volume",
                        size: 0,
                        mtime: currentSnap.time,
                        diskStatus,
                        snapDiff: prevPaths.has(p) ? "unchanged" : "added",
                        prevSnapshotId: prevSnap?.short_id ?? null,
                    });
                }
            }

            const typeOrder: Record<string, number> = { compose: 0,
                env: 1,
                volume: 2,
                other: 3 };
            return files.sort((a, b) => {
                if (a.stack !== b.stack) {
                    return a.stack.localeCompare(b.stack);
                }
                const ao = typeOrder[a.type] ?? 3;
                const bo = typeOrder[b.type] ?? 3;
                if (ao !== bo) {
                    return ao - bo;
                }
                return (a.relativePath ?? a.name).localeCompare(b.relativePath ?? b.name);
            });
        } catch (e) {
            console.error("[BackupManager] listSnapshotFiles error:", e);
            return [];
        }
    }

    /**
     * Liste les enfants directs d'un chemin dans un snapshot (non-récursif).
     * Utilisé pour le lazy-loading du navigateur de volumes.
     */
    async browseSnapshotPath(snapshotId: string, dirPath: string): Promise<Array<{
        name: string;
        path: string;
        type: "file" | "dir";
        size: number;
        mtime: string;
    }>> {
        const safeId = assertSafeResticId(snapshotId);
        const out = await this.resticFor(this.primaryDest(), [ "ls", safeId, dirPath, "--json", "--long" ]);
        const results: Array<{ name: string;
            path: string;
            type: "file" | "dir";
            size: number;
            mtime: string }> = [];
        for (const line of out.split("\n").filter(Boolean)) {
            try {
                const e = JSON.parse(line) as Record<string, unknown>;
                if ((e.type === "file" || e.type === "dir") && typeof e.path === "string" && e.path !== dirPath) {
                    results.push({
                        name: e.name as string ?? "",
                        path: e.path as string,
                        type: e.type as "file" | "dir",
                        size: (e.size as number) ?? 0,
                        mtime: (e.mtime as string) ?? "",
                    });
                }
            } catch { /* ignore */ }
        }
        return results;
    }

    /** Restaure une liste de fichiers depuis un snapshot à leur emplacement d'origine */
    async restoreFiles(snapshotId: string, filePaths: string[]): Promise<{ restored: number;
        errors: string[] }> {
        if (isZerobyteApplicationBackupActive()) {
            throw new Error("Zerobyte application backup in progress; native restore deferred");
        }
        if (this.repositoryResetting) {
            throw new Error("Local Restic repository reset in progress");
        }
        if (filePaths.length === 0) {
            return { restored: 0,
                errors: [] };
        }
        const applicationAdmission = tryReserveApplicationData("restore");
        if (!applicationAdmission) {
            throw new Error("Application update in progress; native restore deferred");
        }
        this.restoreRunLock.acquire(false);
        try {
            const safeSnapshotId = assertSafeResticId(snapshotId);
            const roots = await this.getAuthorizedBackupRoots();
            const includes = filePaths
                .map(p => p.trim())
                .filter(Boolean)
                .map(p => assertPathWithinRoots(p, roots));
            try {
                await this.resticFor(this.primaryDest(), [ "restore", safeSnapshotId, "--target", "/", ...includes.flatMap(p => [ "--include", p ]) ]);
                return { restored: filePaths.length,
                    errors: [] };
            } catch (e: unknown) {
                const msg = e instanceof Error ? e.message : String(e);
                return { restored: 0,
                    errors: [ msg ] };
            }
        } finally {
            this.restoreRunLock.release();
            applicationAdmission.release();
        }
    }

    /** Retourne une copie de l'historique en lecture seule */
    getHistory(): Readonly<BackupResult[]> {
        return backupHistory;
    }

    /**
     * Charge un échantillon borné des fichiers Compose/.env des snapshots récents.
     * Cette méthode n'est pas exposée par le router : elle sert uniquement à la
     * recherche globale historique déclenchée explicitement par l'utilisateur.
     */
    async getRecentConfigurationSearchDocuments(maxSnapshots = 5, maxFiles = 80, stackHint = ""): Promise<BackupSearchDocumentBatch> {
        const snapshotCap = Math.max(1, Math.min(10, Math.floor(maxSnapshots)));
        const fileCap = Math.max(1, Math.min(160, Math.floor(maxFiles)));
        const normalizedStackHint = stackHint.trim().toLocaleLowerCase();
        const snapshots = (await this.listSnapshots())
            .slice()
            .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
        const selected = snapshots.slice(0, snapshotCap);
        if (selected.length === 0) {
            return { documents: [],
                truncated: false };
        }

        const candidates: Array<{ snapshotId: string;
            timestamp: string;
            stackName: string;
            source: "compose" | "override" | "env";
            path: string }> = [];
        let truncated = snapshots.length > selected.length;
        const dest = this.primaryDest();
        const perSnapshotCap = normalizedStackHint ? fileCap : Math.max(1, Math.ceil(fileCap / Math.max(1, selected.length)));

        for (const snapshot of selected) {
            if (candidates.length >= fileCap) {
                truncated = true;
                break;
            }
            let snapshotCandidateCount = 0;
            const snapshotId = assertSafeResticId(snapshot.short_id || snapshot.id);
            try {
                const passA = await this.resticFor(dest, [ "ls", snapshotId, STACKS_DIR, "--json", "--long" ], {}, [], 12_000);
                const stackPaths: string[] = [];
                for (const line of passA.split("\n").filter(Boolean)) {
                    try {
                        const entry = JSON.parse(line) as Record<string, unknown>;
                        if (entry.type !== "dir" || typeof entry.path !== "string" || entry.path === STACKS_DIR) {
                            continue;
                        }
                        if (path.dirname(entry.path) === STACKS_DIR) {
                            stackPaths.push(entry.path);
                        }
                    } catch { /* entrée restic invalide : ignorée */ }
                }
                if (stackPaths.length === 0) {
                    continue;
                }

                const passB = await this.resticFor(dest, [ "ls", snapshotId, ...stackPaths, "--json", "--long" ], {}, [], 12_000);
                for (const line of passB.split("\n").filter(Boolean)) {
                    if (candidates.length >= fileCap || snapshotCandidateCount >= perSnapshotCap) {
                        truncated = true;
                        break;
                    }
                    let entry: Record<string, unknown>;
                    try {
                        entry = JSON.parse(line) as Record<string, unknown>;
                    } catch {
                        continue;
                    }
                    if (entry.type !== "file" || typeof entry.path !== "string") {
                        continue;
                    }
                    const filePath = entry.path;
                    const relative = path.relative(STACKS_DIR, filePath);
                    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
                        continue;
                    }
                    const parts = relative.split(path.sep);
                    if (parts.length !== 2) {
                        continue;
                    }
                    const [ stackName, name ] = parts;
                    if (normalizedStackHint && !stackName.toLocaleLowerCase().includes(normalizedStackHint)) {
                        continue;
                    }
                    const isEnv = name === ".env";
                    const isCompose = /^(?:compose|docker-compose)(?:\.override)?\.ya?ml$/i.test(name);
                    if (!isEnv && !isCompose) {
                        continue;
                    }
                    candidates.push({
                        snapshotId,
                        timestamp: snapshot.time,
                        stackName,
                        source: isEnv ? "env" : /override/i.test(name) ? "override" : "compose",
                        path: filePath,
                    });
                    snapshotCandidateCount++;
                }
            } catch {
                // La recherche historique est optionnelle : un snapshot inaccessible
                // ne doit pas casser les résultats courants.
            }
        }

        const loaded = await mapLimit(candidates.slice(0, fileCap), 4, async (candidate) => {
            try {
                const content = await this.resticDump(dest, candidate.snapshotId, candidate.path, 8_000);
                if (content.length > 512 * 1024) {
                    return null;
                }
                return {
                    snapshotId: candidate.snapshotId,
                    timestamp: candidate.timestamp,
                    stackName: candidate.stackName,
                    source: candidate.source,
                    content,
                } satisfies BackupSearchDocument;
            } catch {
                return null;
            }
        });

        return {
            documents: loaded.filter((item): item is BackupSearchDocument => item !== null),
            truncated,
        };
    }

    // ── Contenu de fichier dans un snapshot ──────────────────────

    /**
     * Teste la lisibilité d'un repo en lisant un fichier réel depuis le snapshot.
     * Préfère un Compose non vide, puis n'importe quel fichier non vide : un backup
     * Dockge valide n'est pas obligé de contenir un compose.yaml.
     * Aucun fichier temporaire n'est créé sur le disque — tout reste en mémoire.
     */
    private async runRestoreTest(dest: BackupDestination, snapshotId: string): Promise<RestoreTestResult> {
        try {
            const safeId = assertSafeResticId(snapshotId);
            // Sélection au fil de l'eau : la consommation mémoire reste constante,
            // quelle que soit la taille de la sortie de `restic ls`.
            const selector = new RestoreTestCandidateSelector();
            await this.resticLsLines(
                dest,
                safeId,
                120_000,
                (line) => selector.addLine(line),
            );
            const candidate = selector.getCandidate();

            if (!candidate) {
                return { ok: false,
                    error: "Aucun fichier trouvé dans le snapshot" };
            }

            if (candidate.size === 0) {
                console.log(`[BackupManager] Restore test "${dest.label}" — snapshot has no non-empty file, content test skipped`);
                return { ok: true,
                    skipped: true,
                    testedFile: candidate.path };
            }

            const content = await this.resticDump(dest, safeId, candidate.path);
            if (content.length === 0) {
                return { ok: false,
                    testedFile: candidate.path,
                    error: "Fichier vide retourné par le snapshot" };
            }

            return { ok: true,
                testedFile: candidate.path };
        } catch (e: unknown) {
            const raw = e instanceof Error ? e.message : String(e);
            return { ok: false,
                error: raw.slice(0, 300) };
        }
    }

    async verifyFreshBackup(
        result: BackupResult,
        expectedFilePath: string,
        expectedRecoveryId?: string,
        onProgress?: (progress: BackupProgress) => void,
    ): Promise<Array<{ label: string;
        ok: boolean;
        output: string }>> {
        const destinations = result.destinations ?? [];
        const enabled = this.settings.destinations.filter(dest => dest.enabled);
        const checks: Array<{ label: string;
            ok: boolean;
            output: string }> = [];

        if (!path.isAbsolute(expectedFilePath)) {
            throw new ValidationError("Le fichier de vérification Restic doit utiliser un chemin absolu");
        }

        for (let i = 0; i < destinations.length; i++) {
            const destResult = destinations[i];
            const dest = enabled[i];
            onProgress?.({
                phase: "verification",
                label: destResult?.label ?? dest?.label ?? `destination-${i + 1}`,
                destinationIndex: i + 1,
                destinationCount: destinations.length,
            });
            if (!dest || !destResult?.success || !destResult.snapshotId) {
                checks.push({ label: destResult?.label ?? dest?.label ?? `destination-${i + 1}`,
                    ok: false,
                    output: "Snapshot fraîchement créé introuvable" });
                continue;
            }
            try {
                const safeId = assertSafeResticId(destResult.snapshotId);
                const content = await this.resticDump(dest, safeId, expectedFilePath, 5 * 60_000);
                if (content.trim().length === 0) {
                    checks.push({ label: dest.label,
                        ok: false,
                        output: `Fichier de recovery vide: ${expectedFilePath}` });
                    continue;
                }

                if (expectedRecoveryId) {
                    try {
                        const recovery = JSON.parse(content) as Record<string, unknown>;
                        if (recovery.id !== expectedRecoveryId) {
                            checks.push({ label: dest.label,
                                ok: false,
                                output: `Fichier de recovery incohérent: ${expectedFilePath}` });
                            continue;
                        }
                    } catch {
                        checks.push({ label: dest.label,
                            ok: false,
                            output: `Fichier de recovery JSON illisible: ${expectedFilePath}` });
                        continue;
                    }
                }

                checks.push({ label: dest.label,
                    ok: true,
                    output: `Lecture ciblée OK: ${expectedFilePath}` });
            } catch (error) {
                checks.push({ label: dest.label,
                    ok: false,
                    output: error instanceof Error ? error.message : String(error) });
            }
        }
        return checks;
    }

    /** Exécute `restic dump` sans `--json` pour récupérer le contenu brut d'un fichier */
    private async resticDump(dest: BackupDestination, snapshotId: string, filePath: string, timeoutMs = 30_000): Promise<string> {
        const repoEnv = buildResticEnv(dest);
        const repo = buildRepoUrl(dest);
        let tmpFile: string | null = null;
        try {
            if (dest.type === "sftp" && dest.sftp?.authMode === "password" && dest.sftp.password) {
                tmpFile = `/tmp/dockge_sshpass_${Date.now()}_${Math.random().toString(36).slice(2)}`;
                await fs.writeFile(tmpFile, dest.sftp.password, { mode: 0o600 });
            }
            const sftpOpts = buildSftpOptions(dest, tmpFile ?? undefined);
            const { stdout } = await execFileAsync("restic", buildResticCommandArgs(repo, sftpOpts, [ "dump", snapshotId, filePath ], false), {
                maxBuffer: 10 * 1024 * 1024,
                timeout: timeoutMs,
                env: { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
                    ...process.env,
                    ...repoEnv },
            });
            return stdout;
        } catch (error) {
            if ((error as { killed?: boolean }).killed) {
                throw new Error(`Restic file verification timed out after ${timeoutMs / 1000} seconds; the snapshot could not be validated`, { cause: error });
            }
            throw error;
        } finally {
            if (tmpFile) {
                await fs.unlink(tmpFile).catch(() => {});
            }
        }
    }

    /** Exécute `restic check` sans `--json` pour vérifier l'intégrité d'un repo */
    private async resticCheck(dest: BackupDestination): Promise<string> {
        // Libère un éventuel verrou obsolète avant le check (comme pour backup/forget)
        try {
            await this.resticFor(dest, [ "unlock" ]);
        } catch { /* ignore */ }

        const repoEnv = buildResticEnv(dest);
        const repo = buildRepoUrl(dest);
        let tmpFile: string | null = null;
        try {
            if (dest.type === "sftp" && dest.sftp?.authMode === "password" && dest.sftp.password) {
                tmpFile = `/tmp/dockge_sshpass_${Date.now()}_${Math.random().toString(36).slice(2)}`;
                await fs.writeFile(tmpFile, dest.sftp.password, { mode: 0o600 });
            }
            const sftpOpts = buildSftpOptions(dest, tmpFile ?? undefined);
            try {
                const { stdout } = await execFileAsync("restic", buildResticCommandArgs(repo, sftpOpts, [ "check" ], false), {
                    maxBuffer: 2 * 1024 * 1024,
                    timeout: 5 * 60_000,
                    env: { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
                        ...process.env,
                        ...repoEnv },
                });
                return stdout;
            } catch (e: unknown) {
                // execAsync échoue avec exit code non-zéro → on retourne le stdout réel (2>&1 le contient)
                const failure = e as { stdout?: string;
                    stderr?: string;
                    message?: string } | null;
                const output = (failure?.stdout || failure?.stderr || failure?.message || String(e)).trim();
                throw new Error(output, { cause: e });
            }
        } finally {
            if (tmpFile) {
                await fs.unlink(tmpFile).catch(() => {});
            }
        }
    }

    /** Vérifie l'intégrité de chaque destination activée */
    async runCheck(destIndex?: number, onProgress?: (progress: BackupProgress) => void): Promise<Array<{ destIndex: number;
        label: string;
        ok: boolean;
        output: string }>> {
        const activeDests = this.settings.destinations
            .map((d, i) => ({ dest: d,
                idx: i }))
            .filter(({ dest, idx }) => dest.enabled && (destIndex === undefined || idx === destIndex));

        if (activeDests.length === 0) {
            throw new Error("Aucune destination de backup activée");
        }

        return Promise.all(activeDests.map(async ({ dest, idx }, destinationIndex) => {
            onProgress?.({ phase: "verification",
                label: dest.label,
                destinationIndex: destinationIndex + 1,
                destinationCount: activeDests.length });
            try {
                const output = await this.resticCheck(dest);
                onProgress?.({ phase: "verification",
                    label: dest.label,
                    destinationIndex: destinationIndex + 1,
                    destinationCount: activeDests.length,
                    ok: true });
                return { destIndex: idx,
                    label: dest.label,
                    ok: true,
                    output };
            } catch (e: unknown) {
                const raw = e instanceof Error ? e.message : String(e);
                onProgress?.({ phase: "verification",
                    label: dest.label,
                    destinationIndex: destinationIndex + 1,
                    destinationCount: activeDests.length,
                    ok: false });
                return { destIndex: idx,
                    label: dest.label,
                    ok: false,
                    output: raw };
            }
        }));
    }

    /** Retourne le contenu d'un fichier texte depuis un snapshot + sa version disque actuelle + version snapshot précédent */
    async getSnapshotFileContent(snapshotId: string, filePath: string, prevSnapshotId?: string): Promise<{ snapshot: string;
        disk: string | null;
        prev: string | null }> {
        const safeId = assertSafeResticId(snapshotId);
        const backupRoots = await this.getAuthorizedBackupRoots();
        const checkedFilePath = await assertExistingPathWithinRoots(filePath, backupRoots);
        const safeFilePath = fsSync.realpathSync(checkedFilePath);
        if (safeFilePath !== checkedFilePath) {
            throw new ValidationError("Le chemin a changé pendant la vérification");
        }
        const snapshotContent = await this.resticDump(this.primaryDest(), safeId, safeFilePath);
        let disk: string | null = null;
        try {
            const stat = await fs.stat(safeFilePath);
            if (stat.size <= 500 * 1024) {
                disk = await fs.readFile(safeFilePath, "utf8");
            }
        } catch { /* fichier absent */ }
        let prev: string | null = null;
        if (prevSnapshotId) {
            try {
                const safePrev = assertSafeResticId(prevSnapshotId);
                prev = await this.resticDump(this.primaryDest(), safePrev, safeFilePath);
            } catch { /* fichier absent du snapshot précédent */ }
        }
        return { snapshot: snapshotContent,
            disk,
            prev };
    }

    // ── Surveillance de fraîcheur ────────────────────────────────

    private async checkStaleness(): Promise<void> {
        if (!this.settings.enabled) {
            return;
        }
        const intervalHours = sanitizeIntervalHours(this.settings.intervalHours);
        const maxAgeMs = 2 * intervalHours * 3_600_000;
        const lastSuccess = backupHistory.find(h => h.success);
        if (!lastSuccess) {
            return;
        } // pas encore de backup — pas d'alerte
        const ageMs = Date.now() - new Date(lastSuccess.timestamp).getTime();
        if (ageMs < maxAgeMs) {
            return;
        }
        // En retard — n'envoyer qu'une notif par fenêtre d'intervalHours
        if (Date.now() - this.lastStalenessNotif < intervalHours * 3_600_000) {
            return;
        }
        this.lastStalenessNotif = Date.now();
        await this.sendStalenessNotification(ageMs);
    }

    private async sendStalenessNotification(ageMs: number): Promise<void> {
        const discord = this.settings.discordWebhooks.length > 0
            ? new DiscordNotifier(this.settings.discordWebhooks)
            : null;
        const apprise = await this.loadAppriseNotifier();
        if (!discord && !apprise) {
            return;
        }

        const lang = await getNotificationLang();
        const locale = getNotificationLocale(lang);
        const t = (fr: string, en: string, es: string, zhCN: string) => notificationText(lang, fr, en, es, zhCN);
        const hostname: string = await Settings.get("primaryHostname") || "";
        const hostnamePrefix = hostname ? `[${hostname}] ` : "";
        const footerHost = hostname ? ` · ${hostname}` : "";
        const hours = Math.floor(ageMs / 3_600_000);
        const title = `${hostnamePrefix}${t(
            "⚠️ Backup Dockge en retard",
            "⚠️ Dockge backup overdue",
            "⚠️ Copia de Dockge atrasada",
            "⚠️ Dockge 备份已逾期",
        )}`;
        const descr = t(
            `Aucun backup réussi depuis **${hours}h**. Vérifiez votre configuration de backup.`,
            `No successful backup in the last **${hours}h**. Please check your backup configuration.`,
            `No hay ninguna copia correcta desde hace **${hours} h**. Comprueba la configuración de copias de seguridad.`,
            `过去 **${hours} 小时**没有成功备份。请检查备份配置。`,
        );

        if (discord) {
            await discord.sendEmbed({
                title,
                color: 0xf59e0b,
                description: descr,
                fields: [],
                footer: `Dockge Enhanced — Backup${footerHost} · ${new Date().toLocaleString(locale)}`,
            });
        }
        if (apprise) {
            await apprise.send({ title,
                body: descr,
                type: "failure" });
        }
    }

    // ── Notifications (Discord + Apprise) ────────────────────────

    /** Reuse configured backup notification channels for integration failures. */
    async notifyIntegrationFailure(title: string, message: string): Promise<void> {
        const tasks: Promise<unknown>[] = [];
        if (this.settings.discordWebhooks?.length) {
            tasks.push(new DiscordNotifier(this.settings.discordWebhooks).sendEmbed({ title,
                description: message,
                color: 0xe74c3c }));
        }
        const apprise = await this.loadAppriseNotifier();
        if (apprise) {
            tasks.push(apprise.send({ title,
                body: message,
                type: "failure" }));
        }
        await Promise.allSettled(tasks);
    }

    /** Charge l'AppriseNotifier : serverUrl partagé (watcher-settings) + URLs propres au backup */
    private async loadAppriseNotifier(): Promise<AppriseNotifier | null> {
        try {
            const raw = await fs.readFile(path.join(this.dataDir, "watcher-settings.json"), "utf8");
            const data = JSON.parse(raw) as Record<string, unknown>;
            const serverUrl = typeof data.appriseServerUrl === "string" ? data.appriseServerUrl : "";
            if (!serverUrl) {
                return null;
            }
            // URLs spécifiques au backup (pas les URLs globales images)
            const urls = (this.settings.appriseUrls ?? []).filter(Boolean);
            const notifier = new AppriseNotifier(serverUrl, urls);
            return notifier.isConfigured ? notifier : null;
        } catch {
            return null;
        }
    }

    private async sendNotification(result: BackupResult): Promise<void> {
        const discord = this.settings.discordWebhooks.length > 0
            ? new DiscordNotifier(this.settings.discordWebhooks)
            : null;
        const apprise = await this.loadAppriseNotifier();
        if (!discord && !apprise) {
            return;
        }

        const lang = await getNotificationLang();
        const locale = getNotificationLocale(lang);
        const t = (fr: string, en: string, es: string, zhCN: string) => notificationText(lang, fr, en, es, zhCN);
        const hostname: string = await Settings.get("primaryHostname") || "";
        const hostnamePrefix = hostname ? `[${hostname}] ` : "";
        const footerHost = hostname ? ` · ${hostname}` : "";

        if (result.success) {
            const title = `${hostnamePrefix}${t("✅ Backup Dockge réussi", "✅ Dockge backup successful", "✅ Copia de Dockge correcta", "✅ Dockge 备份成功")}`;
            const descr = `Snapshot \`${result.snapshotId}\` ${t("créé avec succès", "created successfully", "creada correctamente", "创建成功")}`;
            const fields: Array<{ name: string;
                value: string;
                inline: boolean }> = [
                { name: t("Durée", "Duration", "Duración", "耗时"),
                    value: formatDuration(result.duration),
                    inline: true },
                { name: t("Données ajoutées", "Data added", "Datos añadidos", "新增数据"),
                    value: formatBytes(result.dataAdded ?? 0),
                    inline: true },
                { name: t("Fichiers", "Files", "Archivos", "文件"),
                    value: `${result.filesNew} ${t("nouveaux", "new", "nuevos", "新增")} · ${result.filesChanged} ${t("modifiés", "modified", "modificados", "已修改")}`,
                    inline: true },
                { name: t("Destinations", "Destinations", "Destinos", "目标"),
                    value: (result.destinations ?? [])
                        .map(d => {
                            const rt = d.restoreTest;
                            const rtLabel = t("Test de restauration", "Restore test", "Prueba de restauración", "恢复测试");
                            const rtIcon = rt == null ? "" : (rt.skipped ? ` · ${rtLabel} ⏭️` : (rt.ok ? ` · ${rtLabel} ✅` : ` · ${rtLabel} ❌`));
                            return `${d.success ? "✅" : "❌"} ${d.label}${rtIcon}`;
                        })
                        .join("\n") || "—",
                    inline: true },
            ];

            if ((result.warnings ?? []).length > 0) {
                fields.push({
                    name: t("⚠️ Avertissements", "⚠️ Warnings", "⚠️ Advertencias", "⚠️ 警告"),
                    value: result.warnings!.slice(0, 8).join("\n"),
                    inline: false,
                });
            }

            if (discord) {
                await discord.sendEmbed({
                    title,
                    color: 0x22c55e,
                    description: descr,
                    fields,
                    footer: `Dockge Enhanced — Backup${footerHost} · ${new Date(result.timestamp).toLocaleString(locale)}`,
                });
            }
            if (apprise) {
                const body = `${descr}\n\n${fields.map(f => `**${f.name}**: ${f.value}`).join("\n")}`;
                await apprise.send({ title,
                    body,
                    type: "success" });
            }
        } else {
            const title = `${hostnamePrefix}${t("❌ Échec du backup Dockge", "❌ Dockge backup failed", "❌ Error en la copia de Dockge", "❌ Dockge 备份失败")}`;
            const descr = `**${t("Erreur", "Error", "Error", "错误")} :** ${result.error}`;
            const fields: Array<{ name: string;
                value: string;
                inline: boolean }> = [
                { name: t("Durée", "Duration", "Duración", "耗时"),
                    value: formatDuration(result.duration),
                    inline: true },
                { name: t("Destinations", "Destinations", "Destinos", "目标"),
                    value: (result.destinations ?? [])
                        .map(d => `${d.success ? "✅" : "❌"} ${d.label}`)
                        .join("\n") || "—",
                    inline: true },
            ];

            if ((result.warnings ?? []).length > 0) {
                fields.push({
                    name: t("⚠️ Avertissements", "⚠️ Warnings", "⚠️ Advertencias", "⚠️ 警告"),
                    value: result.warnings!.slice(0, 8).join("\n"),
                    inline: false,
                });
            }

            if (discord) {
                await discord.sendEmbed({
                    title,
                    color: 0xef4444,
                    description: descr,
                    fields,
                    footer: `Dockge Enhanced — Backup${footerHost} · ${new Date(result.timestamp).toLocaleString(locale)}`,
                });
            }
            if (apprise) {
                const body = `${descr}\n\n${fields.map(f => `**${f.name}**: ${f.value}`).join("\n")}`;
                await apprise.send({ title,
                    body,
                    type: "failure" });
            }
        }
    }
}
