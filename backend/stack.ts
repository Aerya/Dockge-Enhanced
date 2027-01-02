import { recreateTimeoutMs } from "./recreate-timeout";
import { portabaseFor } from "./integrations/portabase-manager";
import { approveWorkflow, protectedCompose } from "./security/gate";
import { security } from "./security/manager";
import { composeInvocation, composeOverrideNames, composePrefixWithOverride, managedComposeEnvFiles } from "./compose-invocation";
import { normalizeComposeProjectName } from "./external-stacks";
import { DockgeServer } from "./dockge-server";
import { resolvedStackUrls } from "./stack-url-environment";
import { resolveContainerShell, withShellCreation } from "./container-shell";
import { shellTerminalName, validContainerShell } from "../common/container-shell";
import { mergedStackConfiguration } from "./configuration-tools";
import { capturePostUpdateSnapshot, resolvePostUpdateTargets, verifiedPostUpdateSnapshots, type PostUpdateSnapshot } from "./post-update-snapshot";
import { StackFileHistory } from "./stack-file-history";
import { networkRepairTargets } from "./compose-network-repair";
import type { ResolvedComposeModel } from "./compose-network-namespace";
import fs, { promises as fsAsync } from "fs";
import { hubOnly, requireLocalRuntime } from "./hub-mode";
import { log } from "./log";
import yaml from "yaml";
import { DockgeSocket, fileExists, ValidationError } from "./util-server";
import path from "path";
import { randomUUID } from "node:crypto";
import {
    acceptedComposeFileNames,
    COMBINED_TERMINAL_COLS,
    COMBINED_TERMINAL_ROWS,
    CREATED_FILE,
    CREATED_STACK,
    EXITED,
    PAUSED,
    getComposeTerminalName, getContainerExecTerminalName,
    getStackLogsTerminalName,
    PROGRESS_TERMINAL_ROWS,
    RUNNING, TERMINAL_ROWS,
    UNKNOWN
} from "../common/util-common";
import { composeLabelIsTrue, LABEL_STATUS_IGNORE } from "../common/compose-labels";
import { composeProgressArgs, InteractiveTerminal, Terminal } from "./terminal";
import childProcessAsync from "./buffered-process";
import { Settings } from "./settings";
import { intervals } from "./low-power";
import { getVolumeSourceSize } from "./volume-usage";
import { inspectStackVolumes } from "./stack-volume-inspection";
import {
    composeModelReadError,
    parseResolvedComposeModel,
    resolveNetworkNamespaceRecreateTargets,
    restartComposeServices,
    targetedComposeRecreateArgsForTargets,
} from "./compose-network-namespace";
import { ContainerInstance, parseContainerInstances, requireContainerInstance, addContainerDates } from "./container-instances";
import { trackDockerBuild, isDockerCleanupActive } from "./docker-operation-state";
import { withStackMetadataWriteLock } from "./stack-metadata-lock";
import { prepareRollout, rolloutTransport, type ComposeRun } from "./service-rollout";
import { rolloutStates } from "./rollout-recovery";
import { readBuildPlan, runBuildUpdate, type GitUpdateMode } from "./git-build-update";
import { stackMutation } from "./stack-mutation";
import { tryReserveDockerUpdate } from "./self-update/operation-coordinator";
import { assertNoUpdateWorkflow, parseUpdateWorkflow, runUpdateWorkflow, workflowJournalPath, type WorkflowModel } from "./update-workflow";
import { AuditLogger } from "./audit-log";
import { manualUpdateQueue } from "./manual-update-queue";
import { loadUserAccess } from "./user-access";

// ─── Cache court de getServiceStatusList (point #9 : éviter `docker inspect`
// de TOUS les containers à chaque refresh / chaque onglet ouvert). TTL piloté
// par le mode low-power. Invalidé sur toute opération qui change l'état
// (deploy/start/restart/update → writeMeta). ──────────────────────────────
interface ServiceStatusResult {
    serviceStatusList: Map<string, { state: string; ports: string[]; startedAt: string | null }>;
    lastUpdated: string | null;
    lastStartedAt: string | null;
}

interface ComposeProjectContainerState {
    status: string;
    exitCode?: number;
    ignored?: boolean;
}

/** Ignore one-off Compose containers when resolving the health of a stack. */
export function resolveMixedComposeStatus(states: ComposeProjectContainerState[]): number {
    if (states.length === 0) {
        return UNKNOWN;
    }

    const includedStates = states.filter(state => !state.ignored);
    const effectiveStates = includedStates.length > 0 ? includedStates : states;

    let running = false;
    let paused = false;
    for (const state of effectiveStates) {
        if (state.status === "running") {
            running = true;
        } else if (state.status === "paused") {
            paused = true;
        } else if (state.status === "exited") {
            if (state.exitCode === undefined) {
                return UNKNOWN;
            }
            if (state.exitCode !== 0) {
                return EXITED;
            }
        } else {
            return EXITED;
        }
    }
    return paused ? PAUSED : running ? RUNNING : EXITED;
}
const serviceStatusCache = new Map<string, { at: number; result: ServiceStatusResult }>();

interface StackVolumeMountUsage {
    type: string;
    name: string;
    source: string;
    destination: string;
    size: number | null;
    error?: string;
}

interface StackContainerVolumeUsage {
    id: string;
    name: string;
    service: string;
    state: string;
    mounts: StackVolumeMountUsage[];
}

export type StartGuardConditionType = "mount" | "systemd";

export interface StartGuardCondition {
    type: StartGuardConditionType;
    target: string;
    /** Exact host mount resolved when the guard is saved. */
    mountPoint?: string;
}

export interface StartGuard {
    enabled: boolean;
    conditions: StartGuardCondition[];
    watch: boolean;
    onFailure: "none" | "stop";
    onRecovery: "none" | "start";
    failureDelaySeconds: number;
    recoveryDelaySeconds: number;
}

export interface StartGuardConditionStatus extends StartGuardCondition {
    ok: boolean;
    message: string;
    /** Opaque host mount generation used by the watcher to detect remounts. */
    mountGeneration?: string;
}

export interface StartGuardStatus {
    ok: boolean;
    enabled: boolean;
    ready: boolean;
    conditions: StartGuardConditionStatus[];
}

export interface HostBindDirectoryCandidate {
    source: string;
    target: string;
}

export function hostBindDirectoryError(error: unknown): Error {
    const details = error && typeof error === "object" && "stderr" in error
        ? String(error.stderr ?? "").trim()
        : "";
    const fallback = error instanceof Error ? error.message : String(error);
    return new Error(`Unable to prepare host bind directories: ${details || fallback}`, { cause: error });
}

function bindLooksLikeFile(source: string, target: string): boolean {
    // These Docker/OS configuration files do not have an extension.
    const extensionlessFiles = new Set([ "/etc/localtime", "/etc/hosts", "/etc/hostname" ]);
    if (extensionlessFiles.has(source) || extensionlessFiles.has(target)) {
        return true;
    }
    const fileLike = (value: string) => {
        const base = path.posix.basename(value.replace(/\\/g, "/"));
        return base.startsWith(".") || /\.[A-Za-z0-9][A-Za-z0-9._-]{0,15}$/.test(base);
    };
    return fileLike(source) || fileLike(target);
}

export function hostBindDirectoryHelperArgs(candidates: HostBindDirectoryCandidate[], image: string): string[] {
    // Bind each source directly: Docker Desktop resolves shared macOS paths here,
    // whereas a bind of the daemon VM's / does not expose /Users inside the helper.
    const volumes = candidates.flatMap((candidate, index) => [
        "--volume", `${candidate.source}:/dockge-host-bind/${index}:ro`,
    ]);
    return [ "run", "--rm", "--network", "none", ...volumes, image, "true" ];
}

export function collectHostBindDirectoryCandidates(composeTexts: string[]): HostBindDirectoryCandidate[] {
    const candidates = new Map<string, HostBindDirectoryCandidate>();
    for (const composeText of composeTexts) {
        let document: { services?: Record<string, { volumes?: unknown[] }> };
        try {
            document = yaml.parse(composeText) as { services?: Record<string, { volumes?: unknown[] }> };
        } catch {
            continue;
        }
        for (const service of Object.values(document?.services ?? {})) {
            for (const rawVolume of service?.volumes ?? []) {
                let source = "";
                let target = "";
                if (typeof rawVolume === "string") {
                    const match = rawVolume.match(/^(\/[^:]+):(\/[^:]+)(?::[^:]*)?$/);
                    if (!match) {
                        continue;
                    }
                    source = match[1];
                    target = match[2];
                } else if (rawVolume && typeof rawVolume === "object") {
                    const volume = rawVolume as {
                        type?: unknown;
                        source?: unknown;
                        target?: unknown;
                    };
                    if (volume.type !== "bind" || typeof volume.source !== "string" || typeof volume.target !== "string") {
                        continue;
                    }
                    source = volume.source;
                    target = volume.target;
                }
                if (!source.startsWith("/") || !target.startsWith("/") || bindLooksLikeFile(source, target)) {
                    continue;
                }
                if (source.split("/").includes("..")) {
                    continue;
                }
                const normalized = path.posix.normalize(source);
                if (normalized === "/") {
                    continue;
                }
                candidates.set(normalized, {
                    source: normalized,
                    target,
                });
            }
        }
    }
    return [ ...candidates.values() ];
}

interface StackMetadata {
    createdAt: string | null;
    createdAtEstimated: boolean;
    lastUpdated: string | null;
    lastStartedAt: string | null;
    note: string;
    displayName: string;
    startGuard: StartGuard;
}

const HOST_HELPER_IMAGE = process.env.DOCKGE_VOLUME_HELPER_IMAGE || "busybox:stable";
const HOST_HELPER_TIMEOUT = 15_000;

export function isHostMountPoint(mountInfo: string, target: string): boolean {
    return mountInfo.split("\n").some((line) => {
        const separator = line.indexOf(" - ");
        const fields = (separator >= 0 ? line.slice(0, separator) : line).split(" ");
        return fields[4] === `/host${target}`;
    });
}

export function getHostMountGeneration(mountInfo: string, target: string): string | undefined {
    for (const line of mountInfo.split("\n")) {
        const separator = line.indexOf(" - ");
        if (separator < 0) continue;
        const fields = line.slice(0, separator).split(" ");
        if (fields[4] !== `/host${target}`) continue;
        const filesystemFields = line.slice(separator + 3).split(" ");
        // major:minor changes when a FUSE filesystem is mounted again. The
        // filesystem type is included so this remains an opaque comparison
        // token without exposing the remote source path.
        return `${fields[2] ?? ""}:${filesystemFields[0] ?? ""}`;
    }
    return undefined;
}

export function resolveHostMountPoint(mountInfo: string, target: string): string | undefined {
    return mountInfo.split("\n")
        .map((line) => {
            const separator = line.indexOf(" - ");
            const fields = (separator >= 0 ? line.slice(0, separator) : line).split(" ");
            return fields[4]?.startsWith("/host/") ? fields[4].slice(5) : fields[4] === "/host" ? "/" : undefined;
        })
        .filter((mountPoint): mountPoint is string => Boolean(mountPoint) && (mountPoint === "/" || target === mountPoint || target.startsWith(`${mountPoint}/`)))
        .sort((a, b) => b.length - a.length)[0];
}

// Nom du fichier d'override compose. Docker Compose le fusionne automatiquement
// avec le fichier principal lorsqu'il est présent dans le dossier de la stack
// (découverte automatique, sans `-f` explicite).
const defaultOverrideName = "compose.override.yaml";
const managedStackNamePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;

export function resolveStackPath(stacksDir: string, stackName: string): string {
    if (!managedStackNamePattern.test(stackName)) {
        throw new ValidationError("Invalid stack name");
    }
    const root = path.resolve(stacksDir);
    const resolved = path.resolve(root, path.basename(stackName));
    if (path.dirname(resolved) !== root) {
        throw new ValidationError("Invalid stack path");
    }
    return resolved;
}

export function getManagedStackNameFromConfigFiles(configFiles: unknown, stacksDir: string): string | null {
    if (typeof configFiles !== "string" || !configFiles.trim()) {
        return null;
    }

    const root = path.resolve(stacksDir);

    for (const rawConfigFile of configFiles.split(",")) {
        const configFile = rawConfigFile.trim();
        if (!configFile) {
            continue;
        }

        const resolvedConfigFile = path.resolve(configFile);
        if (!acceptedComposeFileNames.includes(path.basename(resolvedConfigFile))) {
            continue;
        }

        const stackPath = path.dirname(resolvedConfigFile);

        if (path.dirname(stackPath) === root) {
            return path.basename(stackPath);
        }
    }

    return null;
}

interface ComposeListEntry {
    Name: string;
    ConfigFiles?: string | null;
    Status: string;
}

/** A null match blocks name lookup when another project owns that directory. */
export async function managedComposeProjects(
    projects: ComposeListEntry[], stacksDir: string, external: ReadonlyMap<string, unknown>, managedNames?: Iterable<string>,
): Promise<Map<string, string | null>> {
    const matches = new Map<string, string | null>();
    const missing = new Set<string>();
    const inventory = managedNames ? new Set(managedNames) : undefined;
    for (const project of projects) {
        const name = getManagedStackNameFromConfigFiles(project.ConfigFiles, stacksDir);
        if (name) {
            // Compose can retain a path after the local stack was removed.
            // Only an existing alias can reserve a different project's name.
            if (name === project.Name || (inventory ? inventory.has(name) : await Stack.composeFileExists(stacksDir, name))) {
                matches.set(project.Name, name);
            }
        } else if (!external.has(project.Name) && (project.ConfigFiles == null || /^\s*$/.test(project.ConfigFiles))) {
            missing.add(project.Name);
        }
    }
    // Reserve path-based matches before considering any bare project name,
    // regardless of the ordering of rows returned by Compose.
    const assigned = new Set(matches.values());
    for (const { Name } of projects) {
        if (assigned.has(Name) && !matches.has(Name) && !external.has(Name)) {
            matches.set(Name, null);
            missing.delete(Name);
        }
    }
    if (!missing.size) {
        return matches;
    }

    // A status-only refresh has no inventory. Check files only for potential matches.
    const candidates = new Map<string, string | null>();
    for (const name of inventory ?? await fsAsync.readdir(stacksDir)) {
        const project = normalizeComposeProjectName(name);
        if (!missing.has(project) || !managedStackNamePattern.test(name)) {
            continue;
        }
        if (!inventory && !await Stack.composeFileExists(stacksDir, name)) {
            continue;
        }
        // Keep exact names, but never guess between e.g. A.B and a.b.
        if (name === project || !candidates.has(project)) {
            candidates.set(project, name);
        } else if (candidates.get(project) !== project) {
            candidates.set(project, null);
        }
    }
    for (const [ project, name ] of candidates) {
        if (name && !assigned.has(name)) {
            matches.set(project, name);
        }
    }
    return matches;
}

export class Stack {

    name: string;
    protected _status: number = UNKNOWN;
    protected _composeYAML?: string;
    protected _composeENV?: string;
    protected _composeOverrideYAML?: string;
    protected _configFilePath?: string;
    protected _composeFileName: string = "compose.yaml";
    protected _externalPath?: string;
    protected _externalProject?: string;
    protected _externalConfigFiles?: string[];
    protected _externalEnvFiles?: string[];
    protected server: DockgeServer;

    protected combinedTerminal?: Terminal;

    protected static managedStackList: Map<string, Stack> = new Map();

    constructor(server : DockgeServer, name : string, composeYAML? : string, composeENV? : string, skipFSOperations = false, composeOverrideYAML? : string, externalPath?: string, externalProject?: string, externalConfigFiles?: string[], externalEnvFiles?: string[]) {
        this.name = name;
        this.server = server;
        this._composeYAML = composeYAML;
        this._composeENV = composeENV;
        this._composeOverrideYAML = composeOverrideYAML;
        this._externalPath = externalPath;
        this._externalProject = externalProject;
        this._externalConfigFiles = externalConfigFiles;
        this._externalEnvFiles = externalEnvFiles;

        if (this.isExternal && externalConfigFiles?.length) {
            this._composeFileName = path.basename(externalConfigFiles[0]);
        }

        if (!skipFSOperations && !this.isExternal) {
            resolveStackPath(this.server.stacksDir, this.name);
            // Check if compose file name is different from compose.yaml
            for (const filename of acceptedComposeFileNames) {
                if (fs.existsSync(path.join(this.path, filename))) {
                    this._composeFileName = filename;
                    break;
                }
            }
        }
    }

    async toJSON(endpoint : string) : Promise<object> {

        // Since we have multiple agents now, embed primary hostname in the stack object too.
        const configuredPrimaryHostname = await Settings.get("primaryHostname") || "";
        let primaryHostname = configuredPrimaryHostname;
        if (!primaryHostname) {
            if (!endpoint) {
                primaryHostname = "localhost";
            } else {
                // Use the endpoint as the primary hostname
                try {
                    primaryHostname = (new URL("https://" + endpoint).hostname);
                } catch (e) {
                    // Just in case if the endpoint is in a incorrect format
                    primaryHostname = "localhost";
                }
            }
        }

        const obj = this.toSimpleJSON(endpoint);
        const metadata = await this.readMeta();
        let readme = "";
        let readmeUnavailable = false;
        if (!this.isExternal) {
            try {
                readme = await this.readReadme();
            } catch {
                readmeUnavailable = true;
            }
        }
        const overrides = this.nativeOverrides();
        return {
            ...obj,
            gitBuildPlan: await this.previewGitUpdate(),
            composeYAML: this.composeYAML,
            composeENV: this.composeENV,
            composeOverrideYAML: this.composeOverrideYAML,
            composeOverrideFileName: this.isExternal ? undefined : (overrides[0] ?? defaultOverrideName),
            activeOverride: this.isExternal ? undefined : (overrides[0] ?? ""),
            multipleOverrides: overrides.length > 1,
            stackUrls: await this.getResolvedUrls(),
            note: metadata.note,
            readme,
            readmeUnavailable,
            startGuard: metadata.startGuard,
            primaryHostname,
            configuredPrimaryHostname,
            portLinkAddressMode: await Settings.get("portLinkAddressMode") === "ip" ? "ip" : "hostname",
            portLinkIp: await Settings.get("portLinkIp") || "",
        };
    }

    private async previewGitUpdate() {
        if (this.isExternal || !this.getBuildServices().length) {
            return;
        }
        try {
            const { compose } = rolloutTransport(this.getComposeOptions("config").slice(0, -1), this.path);
            return (await readBuildPlan(this.operationProject, compose)).plan;
        } catch {
            // Invalid or unsupported configurations retain the standard actions.
            return undefined;
        }
    }

    async getResolvedUrls() {
        return resolvedStackUrls(this.composeYAML, () => mergedStackConfiguration(this), this.getComposeConfigTexts().length > 1);
    }

    toSimpleJSON(endpoint : string) : object {
        const metadata = this.readMetaSync();
        let createdAt = metadata.createdAt;
        let createdAtEstimated = metadata.createdAtEstimated;

        if (!createdAt && this.isManagedByDockge) {
            createdAt = this.estimateCreatedAt();
            createdAtEstimated = createdAt !== null;
        }

        return {
            name: this.name,
            displayName: metadata.displayName,
            status: this._status,
            tags: [],
            isManagedByDockge: this.isManagedByDockge,
            composeFileName: this._composeFileName,
            supportsServiceRollout: true,
            supportsAdvancedRollout: true,
            supportsPostUpdateCleanup: true,
            rollingUpdates: rolloutStates(this.path, true),
            buildServices: this.getBuildServices(),
            createdAt,
            createdAtEstimated,
            lastUpdated: metadata.lastUpdated,
            endpoint,
            isExternal: this.isExternal,
            externalPath: this.isExternal ? this.path : undefined,
            externalProject: this.isExternal ? this._externalProject : undefined,
            externalConfigFiles: this.isExternal ? this._externalConfigFiles : undefined,
            externalEnvFiles: this.isExternal ? this._externalEnvFiles : undefined,
        };
    }

    getComposeConfigTexts(): string[] {
        const documents: string[] = [ this.composeYAML ];
        if (this.isExternal && this._externalConfigFiles?.length) {
            const primary = path.resolve(this._configFilePath ?? path.join(this.path, this._composeFileName));
            for (const file of this._externalConfigFiles) {
                if (path.resolve(file) === primary) continue;
                try {
                    documents.push(fs.readFileSync(file, "utf8"));
                } catch {
                    // A missing secondary file will also make Docker Compose fail;
                    // keep the UI responsive and let the action surface that error.
                }
            }
        } else if (this.composeOverrideYAML.trim() !== "") {
            documents.push(this.composeOverrideYAML);
        }
        return documents;
    }

    getBuildServices(): string[] {
        const buildServices = new Set<string>();
        for (const composeText of this.getComposeConfigTexts()) {
            try {
                const parsed = yaml.parse(composeText) as { services?: Record<string, { build?: unknown }> };
                for (const [ name, service ] of Object.entries(parsed?.services ?? {})) {
                    if (service && Object.prototype.hasOwnProperty.call(service, "build") && service.build !== null) buildServices.add(name);
                }
            } catch {
                // Validation/action paths surface malformed Compose documents.
            }
        }
        return [ ...buildServices ].sort();
    }

    /**
     * Get the status of the stack from `docker compose ps --format json`
     */
    async ps() : Promise<object> {
        let res = await childProcessAsync.spawn("docker", this.getComposeOptions("ps", "--format", "json"), {
            cwd: this.path,
            encoding: "utf-8",
        });
        if (!res.stdout) {
            return {};
        }
        return JSON.parse(res.stdout.toString());
    }

    get isManagedByDockge() : boolean {
        return fs.existsSync(this.path) && fs.statSync(this.path).isDirectory();
    }

    get isExternal() : boolean {
        return this._externalPath !== undefined;
    }

    get status() : number {
        return this._status;
    }

    validate() {
        // Check name, allows [a-z][0-9] _ - only
        if (!this.name.match(/^[a-z0-9_-]+$/)) {
            throw new ValidationError("Stack name can only contain [a-z][0-9] _ - only");
        }

        // Check YAML format
        yaml.parse(this.composeYAML);

        // External projects may use an arbitrary multi-file Compose chain.
        // The native compose.override.yaml editor is therefore disabled for them:
        // validating or rewriting an unrelated implicit override would alter their model.
        if (!this.isExternal && this.composeOverrideYAML.trim() !== "") {
            yaml.parse(this.composeOverrideYAML);
        }

        let lines = this.composeENV.split("\n");

        // Check if the .env is able to pass docker-compose
        // Prevent "setenv: The parameter is incorrect"
        // It only happens when there is one line and it doesn't contain "="
        if (lines.length === 1 && !lines[0].includes("=") && lines[0].length > 0) {
            throw new ValidationError("Invalid .env format");
        }
    }

    get composeYAML() : string {
        if (this._composeYAML === undefined) {
            try {
                this._composeYAML = fs.readFileSync(this.isExternal && this._configFilePath ? this._configFilePath : path.join(this.path, this._composeFileName), "utf-8");
            } catch (e) {
                this._composeYAML = "";
            }
        }
        return this._composeYAML;
    }

    get composeENV() : string {
        if (this._composeENV === undefined) {
            try {
                const envPath = this.isExternal && this._externalEnvFiles?.length ? this._externalEnvFiles[0] : path.join(this.path, ".env");
                this._composeENV = fs.readFileSync(envPath, "utf-8");
            } catch (e) {
                this._composeENV = "";
            }
        }
        return this._composeENV;
    }

    private nativeOverrides(): string[] {
        if (this.isExternal) {
            return [];
        }
        const directory = resolveStackPath(this.server.stacksDir, this.name);
        if (fs.lstatSync(directory, { throwIfNoEntry: false })?.isSymbolicLink()) {
            throw new ValidationError("Invalid stack path");
        }
        return composeOverrideNames.filter(name => {
            const stat = fs.lstatSync(path.join(directory, name), { throwIfNoEntry: false });
            if (stat && !stat.isFile()) {
                throw new ValidationError("Compose override must be a regular file: " + name);
            }
            return Boolean(stat);
        });
    }

    get composeOverrideFileName(): string {
        return this.nativeOverrides()[0] ?? defaultOverrideName;
    }

    get composeOverrideYAML() : string {
        if (this.isExternal) return "";
        if (this._composeOverrideYAML === undefined) {
            const file = this.nativeOverrides()[0];
            this._composeOverrideYAML = file ? fs.readFileSync(path.join(this.path, file), "utf-8") : "";
        }
        return this._composeOverrideYAML;
    }

    get path() : string {
        return this._externalPath ?? path.join(this.server.stacksDir, this.name);
    }

    get operationProject(): string {
        return path.resolve(this.path);
    }

    get configurationFiles(): Record<string, string> {
        const files = this.isExternal ? [
            ...(this._externalConfigFiles?.length ? this._externalConfigFiles : [ this._configFilePath ?? path.join(this.path, this._composeFileName) ]),
            ...(this._externalEnvFiles?.length ? this._externalEnvFiles : [ path.join(this.path, ".env") ]),
        ] : [ path.join(this.path, this._composeFileName), path.join(this.path, ".env"), path.join(this.path, this.composeOverrideFileName) ];
        return Object.fromEntries(files.map(file => [ path.resolve(file), path.resolve(file) ]));
    }

    async restoreConfiguration(id: string): Promise<void> {
        const paths = this.configurationFiles;
        const history = this.fileHistory;
        if (!this.isExternal) {
            const overrides = this.nativeOverrides();
            const { files } = await history.get(id);
            if (!overrides.length) {
                // A cleared override no longer has a discoverable name. Only allow
                // known paths in this stack, never a path supplied by a revision.
                const original = composeOverrideNames.map(name => path.resolve(this.path, name))
                    .find(file => Object.hasOwn(files, file));
                if (original) {
                    delete paths[path.resolve(this.path, defaultOverrideName)];
                    paths[original] = original;
                }
            } else if (overrides.length > 1 && files[path.resolve(this.path, overrides[0])] === null) {
                throw new Error("configTools.filesChanged");
            }
        }
        await history.restore(paths, id);
    }

    get fileHistory(): StackFileHistory {
        return new StackFileHistory(this.server.config.dataDir, this.operationProject);
    }

    private get metaPath() : string {
        if (!this.isExternal) return path.join(this.path, ".dockge-meta.json");
        return path.join(this.server.config.dataDir, "external-stack-meta", `${this.name}.json`);
    }

    setComposeContent(composeYAML: string, composeENV: string, composeOverrideYAML?: string) : void {
        this._composeYAML = composeYAML;
        this._composeENV = composeENV;
        // External stacks preserve the exact Compose `-f` chain discovered at adoption.
        // Their additional config files are intentionally read-only in this first Beta.
        this._composeOverrideYAML = this.isExternal ? undefined : composeOverrideYAML;
    }

    get fullPath() : string {
        let dir = this.path;

        // Compose up via node-pty
        let fullPathDir;

        // if dir is relative, make it absolute
        if (!path.isAbsolute(dir)) {
            fullPathDir = path.join(process.cwd(), dir);
        } else {
            fullPathDir = dir;
        }
        return fullPathDir;
    }

    /**
     * Save the stack to the disk
     * @param isAdd
     */
    @stackMutation
    async save(isAdd : boolean, expectedOverride?: string) {
        requireLocalRuntime();
        this.validate();

        let dir = this.path;

        // Check if the name is used if isAdd
        if (isAdd) {
            if (!this.isExternal) {
                const filename = process.env.COMPOSE_FILENAME || "compose.yaml";
                if (!acceptedComposeFileNames.includes(filename)) {
                    throw new ValidationError("COMPOSE_FILENAME must be compose.yaml, compose.yml, docker-compose.yaml or docker-compose.yml");
                }
                this._composeFileName = filename;
            }
            if (await fileExists(dir)) {
                throw new ValidationError("Stack name already exists");
            }

            // Create the stack folder
            await fsAsync.mkdir(dir);
        } else {
            if (!await fileExists(dir)) {
                throw new ValidationError("Stack not found");
            }
        }

        const overrides = this.nativeOverrides();
        // The client identifies the file it saw, never the path to write.
        if (expectedOverride !== undefined && expectedOverride !== (overrides[0] ?? "")) {
            throw new ValidationError("Compose override selection changed. Reload the stack before saving.");
        }
        const overridePath = path.join(dir, overrides[0] ?? defaultOverrideName);
        if (overrides.length > 1 && this.composeOverrideYAML.trim() === "") {
            throw new ValidationError("Cannot clear an override while another override would become active");
        }

        if (!isAdd) {
            await this.fileHistory.capture(this.configurationFiles, "save");
        }

        // Write or overwrite the compose.yaml
        await fsAsync.writeFile(this.isExternal && this._configFilePath ? this._configFilePath : path.join(dir, this._composeFileName), this.composeYAML);

        const envPath = this.isExternal && this._externalEnvFiles?.length ? this._externalEnvFiles[0] : path.join(dir, ".env");

        // Write or overwrite the .env
        // If .env is not existing and the composeENV is empty, we don't need to write it
        if (await fileExists(envPath) || this.composeENV.trim() !== "") {
            await fsAsync.writeFile(envPath, this.composeENV);
        }

        if (isAdd) {
            await this.writeMeta({
                createdAt: new Date().toISOString(),
                createdAtEstimated: false,
            });
        }

        // Native stacks keep Dockge's implicit override behaviour.
        // External stacks preserve their exact discovered `-f` chain and never create,
        // rewrite or remove an implicit override behind the user's back.
        if (!this.isExternal) {
            if (this.composeOverrideYAML.trim() !== "") {
                await fsAsync.writeFile(overridePath, this.composeOverrideYAML);
            } else if (await fileExists(overridePath)) {
                await fsAsync.rm(overridePath, { force: true });
            }
        }
    }

    private emptyMeta(): StackMetadata {
        return {
            createdAt: null,
            createdAtEstimated: false,
            lastUpdated: null,
            lastStartedAt: null,
            note: "",
            displayName: "",
            startGuard: Stack.defaultStartGuard(),
        };
    }

    private normalizeMeta(parsed: Partial<StackMetadata>): StackMetadata {
        return {
            createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : null,
            createdAtEstimated: parsed.createdAtEstimated === true,
            lastUpdated: typeof parsed.lastUpdated === "string" ? parsed.lastUpdated : null,
            lastStartedAt: typeof parsed.lastStartedAt === "string" ? parsed.lastStartedAt : null,
            note: typeof parsed.note === "string" ? parsed.note : "",
            displayName: typeof parsed.displayName === "string" && parsed.displayName.length <= 80 && !/[\u0000-\u001f\u007f]/.test(parsed.displayName)
                ? parsed.displayName.trim()
                : "",
            startGuard: Stack.normalizeStartGuard(parsed.startGuard),
        };
    }

    static normalizeStartGuard(value: unknown, strict = false): StartGuard {
        if (!value || typeof value !== "object") {
            return Stack.defaultStartGuard();
        }
        const guard = value as Partial<StartGuard>;
        if (!Array.isArray(guard.conditions)) {
            return { ...Stack.defaultStartGuard(), enabled: guard.enabled === true, conditions: [] };
        }
        if (guard.conditions.length > 20) {
            if (!strict) {
                return Stack.defaultStartGuard();
            }
            throw new ValidationError("A start guard supports at most 20 conditions");
        }
        let conditions: StartGuardCondition[];
        try {
            conditions = guard.conditions.map((condition) => Stack.normalizeStartGuardCondition(condition));
        } catch (error) {
            if (!strict) {
                return Stack.defaultStartGuard();
            }
            throw error;
        }
        if (strict && guard.watch !== undefined && typeof guard.watch !== "boolean") {
            throw new ValidationError("Start guard watch must be a boolean");
        }
        if (strict && guard.onFailure !== undefined && guard.onFailure !== "none" && guard.onFailure !== "stop") {
            throw new ValidationError("Invalid start guard failure action");
        }
        if (strict && guard.onRecovery !== undefined && guard.onRecovery !== "none" && guard.onRecovery !== "start") {
            throw new ValidationError("Invalid start guard recovery action");
        }
        return {
            enabled: guard.enabled === true,
            conditions,
            watch: guard.watch === true,
            onFailure: guard.onFailure === "none" ? "none" : "stop",
            onRecovery: guard.onRecovery === "none" ? "none" : "start",
            failureDelaySeconds: Stack.normalizeStartGuardDelay(guard.failureDelaySeconds, 10, strict),
            recoveryDelaySeconds: Stack.normalizeStartGuardDelay(guard.recoveryDelaySeconds, 5, strict),
        };
    }

    static defaultStartGuard(): StartGuard {
        return { enabled: false, conditions: [], watch: false, onFailure: "stop", onRecovery: "start", failureDelaySeconds: 10, recoveryDelaySeconds: 5 };
    }

    private static normalizeStartGuardDelay(value: unknown, fallback: number, strict: boolean): number {
        if (value === undefined) return fallback;
        if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 3600) return value;
        if (strict) throw new ValidationError("Start guard delay must be between 0 and 3600 seconds");
        return fallback;
    }

    private static normalizeStartGuardCondition(value: unknown): StartGuardCondition {
        if (!value || typeof value !== "object") {
            throw new ValidationError("Invalid start guard condition");
        }
        const condition = value as { type?: unknown; target?: unknown; mountPoint?: unknown };
        if ((condition.type !== "mount" && condition.type !== "systemd") || typeof condition.target !== "string") {
            throw new ValidationError("Invalid start guard condition");
        }
        const target = condition.target.trim();
        if (condition.type === "mount") {
            if (!/^\/(?:[A-Za-z0-9._@+-]+\/)*[A-Za-z0-9._@+-]+$/.test(target)) {
                throw new ValidationError("Mount prerequisite must be an absolute host path");
            }
        } else if (!/^[A-Za-z0-9][A-Za-z0-9@_.-]*\.service$/.test(target)) {
            throw new ValidationError("Systemd prerequisite must be a .service unit name");
        }
        const mountPoint = condition.type === "mount" && typeof condition.mountPoint === "string" && /^\/(?:[A-Za-z0-9._@+-]+\/)*[A-Za-z0-9._@+-]+$/.test(condition.mountPoint)
            ? condition.mountPoint
            : undefined;
        return { type: condition.type, target, ...(mountPoint ? { mountPoint } : {}) };
    }

    private readMetaSync(): StackMetadata {
        try {
            const raw = fs.readFileSync(this.metaPath, "utf8");
            return this.normalizeMeta(JSON.parse(raw) as Partial<StackMetadata>);
        } catch {
            return this.emptyMeta();
        }
    }

    /**
     * Best-effort creation date for stacks created before createdAt existed.
     * Prefer the stack directory birthtime, then the compose file birthtime.
     */
    private estimateCreatedAt(): string | null {
        const candidates = [
            this.path,
            this.isExternal && this._configFilePath ? this._configFilePath : path.join(this.path, this._composeFileName),
        ];

        for (const candidate of candidates) {
            try {
                const stat = fs.statSync(candidate);
                if (Number.isFinite(stat.birthtimeMs) && stat.birthtimeMs > 0) {
                    return stat.birthtime.toISOString();
                }
            } catch {
                // Try next candidate.
            }
        }

        return null;
    }

    /** Lit le fichier .dockge-meta.json du stack */
    private async readMeta(): Promise<StackMetadata> {
        try {
            const raw = await fsAsync.readFile(this.metaPath, "utf8");
            return this.normalizeMeta(JSON.parse(raw) as Partial<StackMetadata>);
        } catch {
            return this.emptyMeta();
        }
    }

    /** Met à jour un ou les deux champs dans .dockge-meta.json */
    private async writeMeta(fields: Partial<StackMetadata>, required = false): Promise<void> {
        // L'état de la stack vient de changer : on invalide le cache de statut
        serviceStatusCache.delete(this.name);
        try {
            await withStackMetadataWriteLock(this.metaPath, async () => {
                const existing = await this.readMeta();
                const updated = { ...existing, ...fields };
                if (this.isExternal) await fsAsync.mkdir(path.dirname(this.metaPath), { recursive: true, mode: 0o700 });
                await fsAsync.writeFile(this.metaPath, JSON.stringify(updated), { encoding: "utf8", mode: 0o600 });
            });
        } catch (error) {
            if (required) {
                throw error;
            }
            // Les mises à jour historiques de métadonnées restent non bloquantes.
        }
    }

    async readReadme(): Promise<string> {
        if (this.isExternal) {
            return "";
        }
        const readmePath = path.join(this.path, "README.md");
        try {
            const entry = await fsAsync.lstat(readmePath);
            // Never follow a symlink outside the stack directory.
            if (!entry.isFile() || entry.size > 1_048_576) {
                throw new ValidationError("Stack README is not a regular file under 1 MiB");
            }
            return await fsAsync.readFile(readmePath, "utf8");
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                return "";
            }
            throw error;
        }
    }

    async saveReadme(readme: string): Promise<string> {
        if (this.isExternal) {
            throw new ValidationError("External stack README editing is not supported");
        }
        if (Buffer.byteLength(readme, "utf8") > 1_048_576) {
            throw new ValidationError("Stack README must not exceed 1 MiB");
        }
        const readmePath = path.join(this.path, "README.md");
        const existing = await fsAsync.lstat(readmePath).catch((error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") {
                return null;
            }
            throw error;
        });
        if (existing && !existing.isFile()) {
            throw new ValidationError("Stack README is not a regular file");
        }
        const temporaryPath = path.join(this.path, `.README.md.${randomUUID()}.tmp`);
        try {
            await fsAsync.writeFile(temporaryPath, readme, { encoding: "utf8",
                flag: "wx",
                mode: existing ? existing.mode & 0o777 : 0o600 });
            await fsAsync.rename(temporaryPath, readmePath);
        } finally {
            await fsAsync.rm(temporaryPath, { force: true });
        }
        return readme;
    }

    async saveNote(note: string): Promise<string> {
        const normalized = String(note ?? "").replace(/\r\n/g, "\n").trim();
        if (normalized.length > 10000) {
            throw new ValidationError("Stack note must not exceed 10000 characters");
        }
        await this.writeMeta({ note: normalized });
        return normalized;
    }

    async saveDisplayName(value: unknown): Promise<string> {
        if (typeof value !== "string") {
            throw new ValidationError("Display name must be a string");
        }
        const displayName = value.trim();
        if (displayName.length > 80 || /[\u0000-\u001f\u007f]/.test(displayName)) {
            throw new ValidationError("Display name must be at most 80 characters on one line");
        }
        await this.writeMeta({ displayName: displayName === this.name ? "" : displayName }, true);
        return displayName === this.name ? "" : displayName;
    }

    async saveStartGuard(startGuard: unknown): Promise<StartGuard> {
        const normalized = Stack.normalizeStartGuard(startGuard, true);
        const mountInfo = normalized.conditions.some((condition) => condition.type === "mount") ? await this.readHostMountInfo() : "";
        normalized.conditions = normalized.conditions.map((condition) => {
            if (condition.type !== "mount") return condition;
            const mountPoint = resolveHostMountPoint(mountInfo, condition.target);
            return { ...condition, ...(mountPoint ? { mountPoint } : {}) };
        });
        await this.writeMeta({ startGuard: normalized });
        return normalized;
    }

    async getStartGuard(): Promise<StartGuard> {
        const startGuard = (await this.readMeta()).startGuard;
        if (!startGuard.conditions.some((condition) => condition.type === "mount" && !condition.mountPoint)) {
            return startGuard;
        }

        // Guards saved before mountPoint persistence existed only contain the
        // entered path. Resolve them once while the mount is healthy, otherwise
        // a later outage could incorrectly fall back to / or another parent.
        const mountInfo = await this.readHostMountInfo();
        let changed = false;
        startGuard.conditions = startGuard.conditions.map((condition) => {
            if (condition.type !== "mount" || condition.mountPoint) return condition;
            const mountPoint = resolveHostMountPoint(mountInfo, condition.target);
            if (!mountPoint) return condition;
            changed = true;
            return { ...condition, mountPoint };
        });
        if (changed) await this.writeMeta({ startGuard });
        return startGuard;
    }

    async getStartGuardStatus(startGuardInput?: unknown): Promise<StartGuardStatus> {
        const startGuard = startGuardInput === undefined
            ? (await this.readMeta()).startGuard
            : Stack.normalizeStartGuard(startGuardInput, true);
        if (!startGuard.enabled || startGuard.conditions.length === 0) {
            return { ok: true, enabled: startGuard.enabled, ready: true, conditions: [] };
        }
        const conditions = await Promise.all(startGuard.conditions.map((condition) => this.checkStartGuardCondition(condition)));
        return { ok: conditions.every((condition) => condition.ok), enabled: true, ready: conditions.every((condition) => condition.ok), conditions };
    }

    private async ensureHostBindDirectories(): Promise<void> {
        const candidates = collectHostBindDirectoryCandidates(this.getComposeConfigTexts());
        if (candidates.length === 0) {
            return;
        }
        try {
            await childProcessAsync.spawn("docker", hostBindDirectoryHelperArgs(candidates, HOST_HELPER_IMAGE), {
                encoding: "utf-8",
                timeout: 30_000,
            });
        } catch (error) {
            throw hostBindDirectoryError(error);
        }
    }

    private async assertStartGuard(): Promise<void> {
        const status = await this.getStartGuardStatus();
        if (!status.ready) {
            const failed = status.conditions.find((condition) => !condition.ok);
            throw new Error(`Start prerequisite failed: ${failed?.type === "mount" ? "host mount" : "systemd service"} ${failed?.target ?? "unknown"} — ${failed?.message ?? "not ready"}`);
        }
        await this.ensureHostBindDirectories();
    }

    private async checkStartGuardCondition(condition: StartGuardCondition): Promise<StartGuardConditionStatus> {
        try {
            if (condition.type === "mount") {
                const mountInfo = await this.readHostMountInfo();
                const mountPoint = condition.mountPoint ?? resolveHostMountPoint(mountInfo, condition.target);
                const mounted = mountPoint !== undefined && isHostMountPoint(mountInfo, mountPoint);
                const mountGeneration = mountPoint ? getHostMountGeneration(mountInfo, mountPoint) : undefined;
                return { ...condition, ...(mountPoint ? { mountPoint } : {}), ...(mountGeneration ? { mountGeneration } : {}), ok: mounted, message: mounted ? "Mounted" : "Resolved host mount is unavailable" };
            }

            await childProcessAsync.spawn("docker", [
                "run", "--rm", "--network", "none", "--privileged", "--pid", "host",
                "--mount", "type=bind,src=/,dst=/host,readonly",
                HOST_HELPER_IMAGE, "chroot", "/host", "/usr/bin/systemctl", "is-active", "--quiet", condition.target,
            ], { encoding: "utf-8", timeout: HOST_HELPER_TIMEOUT });
            return { ...condition, ok: true, message: "Service is active" };
        } catch (error) {
            const output = error instanceof Error ? error.message : "Host prerequisite check failed";
            return { ...condition, ok: false, message: condition.type === "mount" ? "Host path is not a mount point" : `Service is inactive or unavailable (${output})` };
        }
    }

    private async readHostMountInfo(): Promise<string> {
        const result = await childProcessAsync.spawn("docker", [
            "run", "--rm", "--network", "none",
            "--mount", "type=bind,src=/,dst=/host,readonly",
            HOST_HELPER_IMAGE, "cat", "/proc/self/mountinfo",
        ], { encoding: "utf-8", timeout: HOST_HELPER_TIMEOUT });
        return result.stdout?.toString() ?? "";
    }

    @stackMutation
    async deploy(socket : DockgeSocket, progress?: { phase: (phase: "prerequisites" | "compose" | "metadata") => Promise<void>;
        output: (chunk: string) => void }) : Promise<number> {
        await progress?.phase("prerequisites");
        await this.assertStartGuard();
        await this.repairStartNetworks();
        await progress?.phase("compose");
        const terminalName = getComposeTerminalName(socket.endpoint, this.name);
        const outputChunks : string[] = [];
        let outputLength = 0;
        const maxOutputLength = 16_384;
        const output = (data: string) => {
            progress?.output(data);
            outputChunks.push(data);
            outputLength += data.length;
            while (outputLength > maxOutputLength && outputChunks.length > 1) {
                outputLength -= outputChunks.shift()?.length || 0;
            }
        };
        const exitCode = await this.terminalUp(socket, terminalName, [ "-d", "--remove-orphans" ], { output });
        if (exitCode !== 0) {
            const output = outputChunks.join("")
                .replace(/[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g, "")
                .replace(/\r/g, "")
                .trim();
            throw new Error(output || "Docker Compose failed to deploy the stack.");
        }
        await progress?.phase("metadata");
        const now = new Date().toISOString();
        await this.writeMeta({ lastUpdated: now, lastStartedAt: now });
        return exitCode;
    }

    /**
     * Supprime une stack.
     * @param socket
     * @param options
     *   - removeFiles : seule la valeur true autorise la suppression des fichiers.
     *   - force : permet de poursuivre si down échoue, sans modifier removeFiles.
     */
    @stackMutation
    async delete(socket: DockgeSocket, options: {
        removeFiles?: boolean;
        force?: boolean;
        confirmExternalSourceDelete?: boolean;
        confirmExternalSourcePath?: string;
    } = {}) : Promise<number> {
        const removeFiles = options.removeFiles === true;
        const force = options.force === true;

        let externalRegistration = this.isExternal ? await this.server.externalStacks.get(this.name) : undefined;
        let externalDeletePath: string | undefined;
        if (this.isExternal && !externalRegistration) {
            throw new ValidationError("External stack registration no longer exists");
        }
        if (this.isExternal && removeFiles) {
            if (options.confirmExternalSourceDelete !== true || typeof options.confirmExternalSourcePath !== "string") {
                throw new ValidationError("External source deletion requires explicit confirmation");
            }
            const verified = await this.server.externalStacks.assertDeletableSourcePath(externalRegistration!, options.confirmExternalSourcePath);
            externalDeletePath = verified.workingDir;
        }

        const terminalName = getComposeTerminalName(socket.endpoint, this.name);
        let exitCode = await Terminal.exec(this.server, socket, terminalName, "docker", this.getComposeOptions("down", "--remove-orphans"), this.path);
        if (exitCode !== 0 && !force) {
            throw new Error("Failed to delete, please check the terminal output for more information.");
        }

        if (removeFiles && this.isExternal && externalDeletePath) {
            await this.server.externalStackAccess.requestDeletion(externalRegistration!.project, externalDeletePath);
        } else if (removeFiles) {
            const deletePath = externalDeletePath ?? this.path;
            await fsAsync.rm(deletePath, { recursive: true, force: true });
        }

        if (this.isExternal) {
            await this.server.externalStacks.unregister(this.name);
            await fsAsync.rm(this.metaPath, { force: true }).catch(() => undefined);
        }

        return exitCode;
    }

    async updateStatus() {
        let statusList = await Stack.getStatusList(this.server);
        let status = statusList.get(this.isExternal ? (this._externalProject ?? this.name) : this.name);

        if (status) {
            this._status = status;
        } else {
            this._status = UNKNOWN;
        }
    }

    /**
     * Checks if a compose file exists in the specified directory.
     * @async
     * @static
     * @param {string} stacksDir - The directory of the stack.
     * @param {string} filename - The name of the directory to check for the compose file.
     * @returns {Promise<boolean>} A promise that resolves to a boolean indicating whether any compose file exists.
     */
    static async composeFileExists(stacksDir : string, filename : string) : Promise<boolean> {
        let filenamePath = path.join(stacksDir, filename);
        // Check if any compose file exists
        for (const filename of acceptedComposeFileNames) {
            let composeFile = path.join(filenamePath, filename);
            if (await fileExists(composeFile)) {
                return true;
            }
        }
        return false;
    }

    static async getStackList(server : DockgeServer, useCacheForManaged = false) : Promise<Map<string, Stack>> {
        if (hubOnly()) {
            return new Map();
        }
        let stacksDir = server.stacksDir;
        let stackList : Map<string, Stack>;

        // Use cached stack list?
        if (useCacheForManaged && this.managedStackList.size > 0) {
            stackList = new Map(this.managedStackList);
        } else {
            stackList = new Map<string, Stack>();

            // Scan the stacks directory, and get the stack list
            let filenameList = await fsAsync.readdir(stacksDir);

            for (let filename of filenameList) {
                try {
                    // Check if it is a directory
                    let stat = await fsAsync.stat(path.join(stacksDir, filename));
                    if (!stat.isDirectory()) {
                        continue;
                    }
                    // If no compose file exists, skip it
                    if (!await Stack.composeFileExists(stacksDir, filename)) {
                        continue;
                    }
                    let stack = await this.getStack(server, filename);
                    stack._status = CREATED_FILE;
                    stackList.set(filename, stack);
                } catch (e) {
                    if (e instanceof Error) {
                        log.warn("getStackList", `Failed to get stack ${filename}, error: ${e.message}`);
                    }
                }
            }

            // Cache by copying
            this.managedStackList = new Map(stackList);
        }

        const managedNames = [ ...stackList.keys() ];
        const externalByProject = new Map<string, Stack | undefined>();
        for (const registration of await server.externalStacks.list()) {
            // An unavailable mount must not turn a registered project into a local match.
            externalByProject.set(registration.project, undefined);
            if (stackList.has(registration.name)) {
                log.warn("getStackList", `External stack ${registration.name} conflicts with a managed stack name and was ignored`);
                continue;
            }
            try {
                const verified = await server.externalStacks.assertRegisteredPath(registration);
                const stack = new Stack(server, verified.name, undefined, undefined, false, undefined, verified.workingDir, verified.project, verified.configFiles, verified.envFiles);
                stack._composeFileName = path.basename(verified.composeFile);
                stack._status = CREATED_FILE;
                stack._configFilePath = verified.composeFile;
                stackList.set(verified.name, stack);
                externalByProject.set(verified.project, stack);
            } catch (error) {
                log.warn("getStackList", `External stack ${registration.name} is unavailable: ${error instanceof Error ? error.message : String(error)}`);
            }
        }

        // Get status from docker compose ls
        let res = await childProcessAsync.spawn("docker", [ "compose", "ls", "--all", "--format", "json" ], {
            encoding: "utf-8",
        });

        if (!res.stdout) {
            return stackList;
        }

        const composeList: ComposeListEntry[] = JSON.parse(res.stdout.toString());
        const managed = await managedComposeProjects(composeList, stacksDir, externalByProject, managedNames);

        for (const composeStack of composeList) {
            const managedName = managed.get(composeStack.Name);
            if (managedName === null) {
                continue;
            }
            let stack = managedName ? stackList.get(managedName) : undefined;
            if (!stack) stack = externalByProject.get(composeStack.Name);
            if (!stack && externalByProject.has(composeStack.Name) && stackList.has(composeStack.Name)) {
                continue;
            }
            if (!stack) stack = stackList.get(composeStack.Name);

            // This stack probably is not managed by Dockge, but we still want to show it
            if (!stack) {
                // Skip the dockge stack if it is not managed by Dockge
                if (composeStack.Name === "dockge") {
                    continue;
                }
                stack = new Stack(server, composeStack.Name);
                stackList.set(composeStack.Name, stack);
            }

            stack._status = await this.resolveComposeStatus(composeStack.Name, composeStack.Status);
            if (!stack.isExternal) stack._configFilePath = composeStack.ConfigFiles ?? undefined;
        }

        return stackList;
    }

    /**
     * Get the status list, it will be used to update the status of the stacks
     * Not all status will be returned, only the stack that is deployed or created to `docker compose` will be returned
     */
    static async getStatusList(server?: DockgeServer) : Promise<Map<string, number>> {
        let statusList = new Map<string, number>();

        let res = await childProcessAsync.spawn("docker", [ "compose", "ls", "--all", "--format", "json" ], {
            encoding: "utf-8",
        });

        if (!res.stdout) {
            return statusList;
        }

        const composeList: ComposeListEntry[] = JSON.parse(res.stdout.toString());

        const externalProjectToName = new Map<string, string>();
        if (server) {
            for (const registration of await server.externalStacks.list()) {
                externalProjectToName.set(registration.project, registration.name);
            }
        }

        let ignoredStatusProjects = new Set<string>();
        try {
            const ignoredResult = await childProcessAsync.spawn("docker", [
                "ps", "-aq", "--filter", `label=${LABEL_STATUS_IGNORE}=true`,
            ], { encoding: "utf-8" });
            const ignoredIds = ignoredResult.stdout?.toString().trim().split("\n").filter(Boolean) ?? [];
            if (ignoredIds.length > 0) {
                const inspected = await childProcessAsync.spawn("docker", [ "inspect", ...ignoredIds ], { encoding: "utf-8" });
                const containers: unknown = JSON.parse(inspected.stdout?.toString() ?? "null");
                if (Array.isArray(containers)) {
                    ignoredStatusProjects = new Set(containers
                        .map(container => container?.Config?.Labels?.["com.docker.compose.project"])
                        .filter((project): project is string => typeof project === "string" && Boolean(project)));
                }
            }
        } catch (error) {
            log.warn("getStatusList", `Could not discover ignored Compose services: ${error instanceof Error ? error.message : String(error)}`);
        }

        const managed = server && await managedComposeProjects(composeList, server.stacksDir, externalProjectToName);
        for (const composeStack of composeList) {
            const managedName = managed?.get(composeStack.Name);
            if (managedName === null) {
                continue;
            }
            const converted = await this.resolveComposeStatus(
                composeStack.Name,
                composeStack.Status,
                ignoredStatusProjects.has(composeStack.Name),
            );
            // A path may point at My.App even if a separate myapp directory exists.
            statusList.set(managedName ?? composeStack.Name, converted);
            const externalName = externalProjectToName.get(composeStack.Name);
            if (externalName && !managedName) {
                statusList.set(externalName, converted);
            }
        }

        return statusList;
    }

    /**
     * Convert the status string from `docker compose ls` to the status number
     * Input Example: "exited(1), running(1)"
     * @param status
     */
    static statusConvert(status : string) : number {
        const normalizedStatus = status.toLowerCase();
        if (normalizedStatus.includes("paused")) {
            return PAUSED;
        } else if (normalizedStatus.includes("running")) {
            // Une stack reste active tant qu'au moins un service tourne.
            // Exemple : "exited(1), running(2)" après l'arrêt ciblé d'un service.
            return RUNNING;
        } else if (normalizedStatus.includes("exited")) {
            return EXITED;
        } else if (normalizedStatus.includes("created")) {
            return CREATED_STACK;
        } else {
            return UNKNOWN;
        }
    }

    static async resolveComposeStatus(project: string, status: string, hasIgnoredServices = false): Promise<number> {
        const converted = this.statusConvert(status);
        if (!hasIgnoredServices && ((converted !== RUNNING && converted !== PAUSED) || !status.toLowerCase().includes("exited"))) {
            return converted;
        }

        try {
            const idsResult = await childProcessAsync.spawn("docker", [
                "ps", "-aq", "--filter", `label=com.docker.compose.project=${project}`,
            ], { encoding: "utf-8" });
            const ids = idsResult.stdout?.toString().trim().split("\n").filter(Boolean) ?? [];
            if (ids.length === 0) {
                return UNKNOWN;
            }

            const inspected = await childProcessAsync.spawn("docker", [ "inspect", ...ids ], { encoding: "utf-8" });
            const containers: unknown = JSON.parse(inspected.stdout?.toString() ?? "null");
            if (!Array.isArray(containers)) {
                return UNKNOWN;
            }

            const states: ComposeProjectContainerState[] = [];
            for (const container of containers) {
                if (container?.Config?.Labels?.["com.docker.compose.oneoff"] === "True") {
                    continue;
                }
                const state = container?.State;
                if (typeof state?.Status !== "string") {
                    return UNKNOWN;
                }
                states.push({
                    status: state.Status.toLowerCase(),
                    exitCode: state.ExitCode,
                    ignored: composeLabelIsTrue(container?.Config?.Labels, LABEL_STATUS_IGNORE),
                });
            }
            return resolveMixedComposeStatus(states);
        } catch (error) {
            log.warn("resolveComposeStatus", `Could not inspect Compose project ${project}: ${error instanceof Error ? error.message : String(error)}`);
            return UNKNOWN;
        }
    }

    static async getStack(server: DockgeServer, stackName: string, skipFSOperations = false) : Promise<Stack> {
        requireLocalRuntime();
        if (!skipFSOperations) {
            const externalRegistration = await server.externalStacks.get(stackName);
            if (externalRegistration) {
                const verified = await server.externalStacks.assertRegisteredPath(externalRegistration);
                const stack = new Stack(server, verified.name, undefined, undefined, false, undefined, verified.workingDir, verified.project, verified.configFiles, verified.envFiles);
                stack._composeFileName = path.basename(verified.composeFile);
                stack._status = UNKNOWN;
                stack._configFilePath = verified.composeFile;
                return stack;
            }
        }

        // Validate every caller-supplied managed stack name, including skipFSOperations paths.
        // This prevents ../ traversal from escaping the managed stacks directory.
        resolveStackPath(server.stacksDir, stackName);
        let dir = skipFSOperations
            ? path.resolve(server.stacksDir, stackName)
            : resolveStackPath(server.stacksDir, stackName);

        if (!skipFSOperations) {
            if (!await fileExists(dir) || !(await fsAsync.stat(dir)).isDirectory()) {
                // Maybe it is a stack managed by docker compose directly
                let stackList = await this.getStackList(server, true);
                let stack = stackList.get(stackName);

                if (stack) {
                    return stack;
                } else {
                    // Really not found
                    throw new ValidationError("Stack not found");
                }
            }
        } else {
            //log.debug("getStack", "Skip FS operations");
        }

        let stack : Stack;

        if (!skipFSOperations) {
            stack = new Stack(server, stackName);
        } else {
            stack = new Stack(server, stackName, undefined, undefined, true);
        }

        stack._status = UNKNOWN;
        stack._configFilePath = path.resolve(dir);
        return stack;
    }

    getComposeOptions(command : string, ...extraOptions : string[]) {
        return composeInvocation(
            path.join(this.path, this._composeFileName ?? "compose.yaml"), [ command, ...extraOptions ],
            this._externalProject, this.isExternal ? this._externalConfigFiles : undefined,
            this.isExternal ? this.path : undefined,
            this.isExternal ? this._externalEnvFiles : managedComposeEnvFiles(this.server.stacksDir, this.path), false,
        ).args;
    }

    // Keep progress streaming and the existing diagnostic capture. Only the
    // resolved, pinned Compose up command goes through the interactive terminal.
    private async terminalUp(socket: DockgeSocket, terminal: string, args: string[], options: {
        targets?: string[];
        prior?: PostUpdateSnapshot[];
        allowPull?: boolean;
        output?: (chunk: string) => void;
    } = {}) {
        const run = (command: string[], timeout?: number) => Terminal.exec(this.server, socket, terminal, "docker", command, this.path, options.output, timeout);
        if (!security.enabled) {
            return run(this.getComposeOptions("up", ...args));
        }
        return this.guardedUp([ "up", ...args ], options.targets, options.allowPull ?? !options.prior, { run,
            prior: options.prior });
    }

    // A previous pull may have moved the tag even if the update was denied.
    // Re-check local candidates for later starts, deploys and recreations too.
    async guardedUp(args: string[], targets?: string[], allowPull = true, terminal?: {
        run: (command: string[], timeout: number) => Promise<number>;
        prior?: PostUpdateSnapshot[];
    }): Promise<number> {
        if (args[0] !== "up" || (targets && !args.includes("--no-deps"))) {
            throw new Error("Invalid guarded Compose operation");
        }
        const prefix = this.getComposeOptions("config").slice(0, -1);
        const transport = rolloutTransport(prefix, this.path);
        const prior = terminal?.prior ?? await capturePostUpdateSnapshot(transport.compose, transport.docker, targets);
        let exitCode = 0;
        const compose: ComposeRun = async (command, timeout, override) => {
            if (!terminal || command[0] !== "up") {
                return transport.compose(command, timeout, override);
            }
            if (!override) {
                throw new Error("Missing image security override");
            }
            const base = await composePrefixWithOverride(prefix, this.path, override, transport.docker);
            exitCode = await terminal.run([ ...base, ...command ], timeout);
            return "";
        };
        const start = !targets && args.length === 3 && args[1] === "-d" && !args[2].startsWith("-") ? args[2] : undefined;
        const secure = await protectedCompose(this.name, compose, transport.docker, targets, prior, security, allowPull, start);
        await secure(args, recreateTimeoutMs());
        return exitCode;
    }

    /** Read-only preview of the commands used by the stack action buttons. */
    getActionCommandPreview() {
        const quote = (value: string) => /^[a-zA-Z0-9_./:=,+@%-]+$/.test(value)
            ? value
            : `'${value.replace(/'/g, "'\\''")}'`;
        const command = (action: string, ...options: string[]) => [ "docker", ...composeProgressArgs(this.getComposeOptions(action, ...options)) ].map(quote).join(" ");
        const buildServices = this.getBuildServices();

        return {
            cwd: this.path,
            commands: {
                deploy: [ command("up", "-d", "--remove-orphans") ],
                start: [ command("up", "-d", "--remove-orphans") ],
                restart: [ command("restart") ],
                update: Object.hasOwn(yaml.parse(this.composeYAML) ?? {}, "x-dockge-update")
                    ? [ "Dockge update workflow: see x-dockge-update in Compose (ordered services and hooks)" ]
                    : [ command("pull"), command("up", "-d", "--force-recreate", "--remove-orphans") ],
                recreate: [ command("up", "-d", "--force-recreate", "--remove-orphans") ],
                build: buildServices.length > 0 ? [ command("build", "--pull", ...buildServices), command("up", "-d", "--remove-orphans") ] : [],
                stop: [ command("stop") ],
                pause: [ command("pause") ],
                unpause: [ command("unpause") ],
                down: [ command("down") ],
            },
        };
    }

    @stackMutation
    async start(socket: DockgeSocket) {
        await this.assertStartGuard();
        await this.repairStartNetworks();
        const terminalName = getComposeTerminalName(socket.endpoint, this.name);
        let exitCode = await this.terminalUp(socket, terminalName, [ "-d", "--remove-orphans" ]);
        if (exitCode !== 0) {
            throw new Error("Failed to start, please check the terminal output for more information.");
        }
        await this.writeMeta({ lastStartedAt: new Date().toISOString() });
        return exitCode;
    }

    @stackMutation
    async stop(socket: DockgeSocket) : Promise<number> {
        const terminalName = getComposeTerminalName(socket.endpoint, this.name);
        let exitCode = await Terminal.exec(this.server, socket, terminalName, "docker", this.getComposeOptions("stop"), this.path);
        if (exitCode !== 0) {
            throw new Error("Failed to stop, please check the terminal output for more information.");
        }
        return exitCode;
    }

    @stackMutation
    async setPaused(socket: DockgeSocket, paused: boolean): Promise<void> {
        const terminalName = getComposeTerminalName(socket.endpoint, this.name);
        const action = paused ? "pause" : "unpause";
        const exitCode = await Terminal.exec(this.server, socket, terminalName, "docker", this.getComposeOptions(action), this.path);
        if (exitCode !== 0) {
            throw new Error(`Failed to ${action} stack; check the terminal for details.`);
        }
        serviceStatusCache.delete(this.name);
    }

    async getContainerIds(): Promise<string[]> {
        const result = await childProcessAsync.spawn("docker", this.getComposeOptions("ps", "-aq"), {
            cwd: this.path,
            encoding: "utf-8",
        });
        if ((result.code ?? 0) !== 0) {
            throw new ValidationError("Cannot identify the stack containers; stack pause is unavailable.");
        }
        return result.stdout?.toString().split(/\s+/).filter(Boolean) ?? [];
    }

    @stackMutation
    async startScheduled(): Promise<number> {
        await this.assertStartGuard();
        await this.repairStartNetworks();
        const res = security.enabled ? { code: await this.guardedUp([ "up", "-d", "--remove-orphans" ]) } : await childProcessAsync.spawn("docker", this.getComposeOptions("up", "-d", "--remove-orphans"), {
            cwd: this.path,
            encoding: "utf-8",
        });
        const exitCode = res.code ?? 0;
        if (exitCode !== 0) throw new Error("Scheduled stack start failed");
        await this.writeMeta({ lastStartedAt: new Date().toISOString() });
        return exitCode;
    }

    @stackMutation
    async recreateScheduled(): Promise<number> {
        await this.assertStartGuard();
        const res = security.enabled ? { code: await this.guardedUp([ "up", "-d", "--force-recreate", "--remove-orphans" ]) } : await childProcessAsync.spawn("docker", this.getComposeOptions("up", "-d", "--force-recreate", "--remove-orphans"), {
            cwd: this.path,
            encoding: "utf-8",
        });
        const exitCode = res.code ?? 0;
        if (exitCode !== 0) throw new Error("Scheduled stack recreation failed");
        await this.writeMeta({ lastStartedAt: new Date().toISOString() });
        return exitCode;
    }

    @stackMutation
    async stopScheduled(): Promise<number> {
        const res = await childProcessAsync.spawn("docker", this.getComposeOptions("stop"), {
            cwd: this.path,
            encoding: "utf-8",
        });
        const exitCode = res.code ?? 0;
        if (exitCode !== 0) throw new Error("Scheduled stack stop failed");
        serviceStatusCache.delete(this.name);
        return exitCode;
    }

    async stopInBackground(): Promise<number> {
        return this.stopScheduled();
    }

    async validateScheduledService(serviceName: string): Promise<void> {
        await this.getServiceActionTargets(serviceName);
    }

    @stackMutation
    async serviceScheduled(serviceName: string, action: "start" | "stop"): Promise<number> {
        if (action === "start") {
            await this.assertStartGuard();
        }
        const targets = await this.getServiceActionTargets(serviceName);
        const args = action === "start"
            ? this.getComposeOptions("up", "-d", serviceName)
            : this.getComposeOptions("stop", ...[ ...targets ].reverse());
        if (action === "start") {
            await this.repairStartNetworks(undefined, [ serviceName ]);
        }
        const res = action === "start" && security.enabled ? { code: await this.guardedUp([ "up", "-d", serviceName ]) } : await childProcessAsync.spawn("docker", args, {
            cwd: this.path,
            encoding: "utf-8",
        });
        const exitCode = res.code ?? 0;
        if (exitCode !== 0) {
            throw new Error(`Scheduled service ${action} failed: ${serviceName}`);
        }
        serviceStatusCache.delete(this.name);
        if (action === "start") {
            await this.writeMeta({ lastStartedAt: new Date().toISOString() });
        }
        return exitCode;
    }

    @stackMutation
    async restart(socket: DockgeSocket) : Promise<number> {
        await this.assertStartGuard();
        const terminalName = getComposeTerminalName(socket.endpoint, this.name);
        await restartComposeServices(await this.getResolvedServiceModel(), undefined, async (command, ...args) => {
            const exitCode = await Terminal.exec(this.server, socket, terminalName, "docker", this.getComposeOptions(command, ...args), this.path);
            if (exitCode !== 0) {
                throw new Error("Failed to restart, please check the terminal output for more information.");
            }
        });
        await this.writeMeta({ lastStartedAt: new Date().toISOString() });
        return 0;
    }

    /** Cross-stack restart checks every hosting stack before the first Docker mutation. */
    async checkNetworkRestartPrerequisites(): Promise<void> {
        await this.assertStartGuard();
    }

    async recordNetworkRestart(): Promise<void> {
        await this.writeMeta({ lastStartedAt: new Date().toISOString() });
    }

    @stackMutation
    async restartService(serviceName: string) : Promise<number> {
        if (!serviceName) {
            throw new ValidationError("Service name is required");
        }
        await this.assertStartGuard();
        await restartComposeServices(await this.getResolvedServiceModel(), [ serviceName ], async (command, ...args) => {
            const res = await childProcessAsync.spawn("docker", this.getComposeOptions(command, ...args), {
                cwd: this.path,
                encoding: "utf-8",
            });
            if ((res.code ?? 0) !== 0) {
                throw new Error(`Failed to restart service ${serviceName}`);
            }
        });
        await this.writeMeta({ lastStartedAt: new Date().toISOString() });
        return 0;
    }

    async getServiceActionTargets(serviceName: string): Promise<string[]> {
        if (!/^[a-zA-Z0-9_.-]+$/.test(serviceName)) {
            throw new ValidationError("Invalid service name");
        }
        return resolveNetworkNamespaceRecreateTargets(await this.getResolvedServiceModel(), [ serviceName ]);
    }

    private async getResolvedServiceModel() {
        try {
            const result = await childProcessAsync.spawn("docker", this.getComposeOptions("config", "--format", "json"), {
                cwd: this.path,
                encoding: "utf-8",
            });
            if ((result.code ?? 0) !== 0) {
                throw new Error(result.stderr?.toString().trim() || "docker compose config failed");
            }
            return parseResolvedComposeModel(result.stdout?.toString() || "");
        } catch (error) {
            throw composeModelReadError(error);
        }
    }

    @stackMutation
    async recreateServiceInBackground(serviceName: string): Promise<string[]> {
        await this.assertStartGuard();
        const targets = await this.getServiceActionTargets(serviceName);
        const args = targetedComposeRecreateArgsForTargets(targets);
        const result = security.enabled ? { code: await this.guardedUp(args, targets) } : await childProcessAsync.spawn(
            "docker",
            this.getComposeOptions(...args),
            { cwd: this.path, encoding: "utf-8" },
        );
        if ((result.code ?? 0) !== 0) {
            throw new Error(`Failed to recreate service ${serviceName}`);
        }
        await this.writeMeta({ lastUpdated: new Date().toISOString(), lastStartedAt: new Date().toISOString() });
        serviceStatusCache.delete(this.name);
        return targets;
    }

    // Called only inside the existing stack mutation lock, on the hosting agent.
    private async repairStartNetworks(model?: ResolvedComposeModel, requested?: string[], authorizeTargets?: (targets: string[]) => Promise<void>): Promise<void> {
        model ??= await this.getResolvedServiceModel();
        const run = async (args: string[], compose: boolean) => {
            const result = await childProcessAsync.spawn("docker", compose ? this.getComposeOptions(args[0], ...args.slice(1)) : args, {
                cwd: this.path,
                encoding: "utf-8",
            });
            if ((result.code ?? 0) !== 0) {
                throw new Error("Network repair failed; Docker could not inspect or recreate the selected service");
            }
            return result.stdout?.toString() || "";
        };
        const targets = await networkRepairTargets(model, requested ?? Object.keys(model.services), run);
        if (!targets.length) {
            return;
        }
        if (authorizeTargets) {
            await authorizeTargets(targets);
        }
        // Keep normal Compose dependency/start ordering. Repair attachments first,
        // but do not start a service before the caller's regular up operation.
        const args = [ "up", "--no-start", "--force-recreate", "--no-deps", ...targets ];
        if (security.enabled) {
            await this.guardedUp(args, targets);
        } else {
            await run(args, true);
        }
        serviceStatusCache.delete(this.name);
    }

    async serviceAction(socket: DockgeSocket, serviceName: string, action: "start" | "stop" | "restart" | "update" | "recreate" | "pull-recreate", authorizeTargets?: (targets: string[], managedRelays?: string[]) => Promise<void>): Promise<string[]> {
        const execute = () => this.executeServiceAction(socket, serviceName, action, authorizeTargets);
        if (action === "update" || action === "pull-recreate") {
            return this.queueManualUpdate(socket, `service:${serviceName}`, execute, !!authorizeTargets);
        }
        return execute();
    }

    @stackMutation
    private async executeServiceAction(socket: DockgeSocket, serviceName: string, action: "start" | "stop" | "restart" | "update" | "recreate" | "pull-recreate", authorizeTargets?: (targets: string[], managedRelays?: string[]) => Promise<void>): Promise<string[]> {
        if (action !== "stop") {
            await this.assertStartGuard();
        }
        if (!/^[a-zA-Z0-9_.-]+$/.test(serviceName)) {
            throw new ValidationError("Invalid service name");
        }
        const model = await this.getResolvedServiceModel();
        const targets = resolveNetworkNamespaceRecreateTargets(model, [ serviceName ]);
        if (authorizeTargets) {
            await authorizeTargets(targets);
        }
        if (action === "update" || action === "pull-recreate") {
            assertNoUpdateWorkflow(model);
        }
        const terminalName = getComposeTerminalName(socket.endpoint, this.name);
        const exec = async (command: string, ...args: string[]) => {
            const services = args.includes("--no-deps") ? (action === "start" ? [ serviceName ] : targets) : undefined;
            const exitCode = command === "up" ? await this.terminalUp(socket, terminalName, args, { targets: services })
                : await Terminal.exec(this.server, socket, terminalName, "docker", this.getComposeOptions(command, ...args), this.path);
            if (exitCode !== 0) {
                throw new Error(`Failed to ${action} service ${serviceName}; check the terminal for details.`);
            }
        };
        if (action === "start") {
            await this.repairStartNetworks(model, [ serviceName ], authorizeTargets);
            await exec("up", "-d", ...(authorizeTargets ? [ "--no-deps" ] : []), serviceName);
        } else if (action === "stop") {
            await exec("stop", ...[ ...targets ].reverse());
        } else if (action === "restart") {
            await restartComposeServices(model, targets, exec);
        } else if (action === "update" || action === "pull-recreate") {
            if (await this.tryRollingUpdate(targets, authorizeTargets, () => this.preparePortabaseUpdate())) {
                serviceStatusCache.delete(this.name);
                return targets;
            }
            await this.preparePortabaseUpdate();
            // A manual update means "pull + recreate": once the image has been
            // refreshed locally, force the selected service onto that image.
            // Network namespace dependants are recreated in the same operation
            // so they cannot remain attached to the old container namespace.
            await this.withImageUpdateReservation(async () => {
                const transport = rolloutTransport(this.getComposeOptions("config").slice(0, -1), this.path);
                const postUpdate = await capturePostUpdateSnapshot(transport.compose, transport.docker, [ serviceName ]);
                await exec("pull", serviceName);
                await resolvePostUpdateTargets(postUpdate, transport.docker);
                await this.retainUpdateImages(postUpdate);
                const code = await this.terminalUp(socket, terminalName, targetedComposeRecreateArgsForTargets(targets).slice(1), { targets,
                    prior: postUpdate });
                if (code !== 0) {
                    throw new Error("Failed to recreate service after pull");
                }
                await this.writeMeta({ lastUpdated: new Date().toISOString(),
                    lastStartedAt: new Date().toISOString() });
                await this.retainUpdateImages(await verifiedPostUpdateSnapshots(postUpdate, transport.compose, transport.docker), true);
            });
        } else {
            await exec(...targetedComposeRecreateArgsForTargets(targets));
            await this.writeMeta({ lastUpdated: new Date().toISOString(),
                lastStartedAt: new Date().toISOString() });
        }
        serviceStatusCache.delete(this.name);
        return targets;
    }

    @stackMutation
    async recreate(socket: DockgeSocket) : Promise<number> {
        await this.assertStartGuard();
        const terminalName = getComposeTerminalName(socket.endpoint, this.name);
        const exitCode = await this.terminalUp(socket, terminalName, [ "-d", "--force-recreate", "--remove-orphans" ]);
        if (exitCode !== 0) {
            throw new Error("Failed to recreate, please check the terminal output for more information.");
        }
        await this.writeMeta({ lastStartedAt: new Date().toISOString() });
        return exitCode;
    }

    @stackMutation
    async recreateInBackground() : Promise<number> {
        await this.assertStartGuard();
        const res = security.enabled ? { code: await this.guardedUp([ "up", "-d", "--force-recreate", "--remove-orphans" ]) } : await childProcessAsync.spawn("docker", this.getComposeOptions("up", "-d", "--force-recreate", "--remove-orphans"), {
            cwd: this.path,
            encoding: "utf-8",
        });
        const exitCode = res.code ?? 0;
        if (exitCode !== 0) {
            throw new Error("Failed to recreate stack");
        }
        await this.writeMeta({ lastStartedAt: new Date().toISOString() });
        return exitCode;
    }

    @stackMutation
    async down(socket: DockgeSocket) : Promise<number> {
        const terminalName = getComposeTerminalName(socket.endpoint, this.name);
        let exitCode = await Terminal.exec(this.server, socket, terminalName, "docker", this.getComposeOptions("down"), this.path);
        if (exitCode !== 0) {
            throw new Error("Failed to down, please check the terminal output for more information.");
        }
        return exitCode;
    }

    async update(socket: DockgeSocket) : Promise<number> {
        // In the WebUI, "Update" is intentionally equivalent to the historical
        // "Pull & Recreate" action: pull every image, then force-recreate the
        // stack so running containers cannot keep using the previous image.
        return this.pullAndRecreate(socket);
    }

    private async withImageUpdateReservation<T>(action: () => Promise<T>): Promise<T> {
        if (isDockerCleanupActive()) {
            throw new Error("Docker cleanup is active; retry later");
        }
        const reservation = tryReserveDockerUpdate("image-update");
        if (!reservation) {
            throw new Error("Another Docker update is active; retry later");
        }
        try {
            const { isSelfUpdateBlockingImageMutations } = await import("./watchers/image-watcher");
            if (await isSelfUpdateBlockingImageMutations(this.server.config.dataDir)) {
                throw new Error("Self-update is active; retry later");
            }
            return await action();
        } finally {
            reservation.release();
        }
    }

    private async retainUpdateImages(snapshots: PostUpdateSnapshot[], completed = false): Promise<void> {
        const { ImageWatcher } = await import("./watchers/image-watcher");
        const options = this.getComposeOptions("config");
        const envFiles = options.flatMap((value, index) => value === "--env-file" ? [ path.resolve(this.path, options[index + 1]) ] : []);
        const configFiles = this._externalConfigFiles?.length ? this._externalConfigFiles :
            [ path.join(this.path, this._composeFileName), ...this.nativeOverrides().slice(0, 1).map(file => path.join(this.path, file)) ];
        await ImageWatcher.getInstance().retainPostUpdateImages(snapshots.filter(snapshot => snapshot.targetImageId && snapshot.targetImageId !== snapshot.oldImageId), {
            name: this.name,
            composePath: configFiles[0],
            configFiles,
            workingDir: this.path,
            project: this._externalProject,
            envFiles,
            composeBaseArgs: options.slice(0, -1),
        }, completed);
    }

    async preparePortabaseUpdate(): Promise<void> {
        await portabaseFor(this.server.config.dataDir).beforeUpdate(this.name);
    }

    /** Other update entry points must not silently bypass an application workflow. */
    async assertNoManualUpdateWorkflow(): Promise<void> {
        const transport = rolloutTransport(this.getComposeOptions("config").slice(0, -1), this.path);
        assertNoUpdateWorkflow(JSON.parse(await transport.compose([ "config", "--format", "json" ], 30_000)) as WorkflowModel);
    }

    private async manualUpdateWorkflow(socket: DockgeSocket): Promise<boolean> {
        const transport = rolloutTransport(this.getComposeOptions("config").slice(0, -1), this.path);
        const model = JSON.parse(await transport.compose([ "config", "--format", "json" ], 30_000)) as WorkflowModel;
        const workflow = parseUpdateWorkflow(model);
        if (!workflow) {
            return false;
        }
        await this.withImageUpdateReservation(async () => {
            const snapshots = await capturePostUpdateSnapshot(transport.compose, transport.docker, workflow.services);
            try {
                await runUpdateWorkflow({ ...transport,
                    model,
                    workflow,
                    journal: workflowJournalPath(this.server.config.dataDir, this.path),
                    onPulled: async images => {
                        await approveWorkflow(this.name, model, images, snapshots);
                        for (const snapshot of snapshots) {
                            snapshot.targetImageId = images.get(snapshot.service);
                        }
                        await this.retainUpdateImages(snapshots);
                    },
                    progress: async phase => {
                        socket.emitAgent("terminalWrite", getComposeTerminalName(socket.endpoint, this.name), `[Dockge] Update workflow: ${phase}\r\n`);
                        await AuditLogger.getInstance().logFromSocket(socket, { action: "stack.update_workflow.phase",
                            category: "stack",
                            targetType: "stack",
                            target: this.name,
                            metadata: { phase } });
                    },
                });
                await this.retainUpdateImages(await verifiedPostUpdateSnapshots(snapshots, transport.compose, transport.docker), true);
                await this.writeMeta({ lastUpdated: new Date().toISOString(),
                    lastStartedAt: new Date().toISOString() });
                await AuditLogger.getInstance().logFromSocket(socket, { action: "stack.update_workflow",
                    category: "stack",
                    targetType: "stack",
                    target: this.name });
            } catch (error) {
                await AuditLogger.getInstance().logFromSocket(socket, { action: "stack.update_workflow",
                    category: "stack",
                    targetType: "stack",
                    target: this.name,
                    status: "failure",
                    message: "Update workflow failed; inspect application state and recovery journal" });
                throw error;
            } finally {
                serviceStatusCache.delete(this.name);
            }
        });
        return true;
    }

    /** Enqueue before acquiring the stack lock, including different services of one stack. */
    private queueManualUpdate<T>(socket: DockgeSocket, target: string, action: () => Promise<T>, scoped = false): Promise<T> {
        requireLocalRuntime();
        const userID = socket.userID;
        const terminal = getComposeTerminalName(socket.endpoint, this.name);
        return manualUpdateQueue.run(`${this.operationProject}:${target}`, async queued => {
            if (queued) {
                // Permissions and session identity may have changed during the wait.
                if (socket.connected === false || !userID || socket.userID !== userID) {
                    throw new Error("Queued update cancelled: session disconnected or changed");
                }
                const access = await loadUserAccess(userID);
                if (!scoped && access.role !== "admin") {
                    throw new Error("access.denied");
                }
                socket.emitAgent("terminalWrite", terminal, "[Dockge] Starting queued manual update.\r\n");
            }
            return action();
        }, () => socket.emitAgent("terminalWrite", terminal, "[Dockge] Manual update queued; waiting for the previous manual update to finish.\r\n"));
    }

    async updateGitBuild(socket: DockgeSocket, mode: GitUpdateMode, preview: unknown) {
        return this.queueManualUpdate(socket, "stack", () => this.executeGitUpdate(socket, mode, preview));
    }

    @stackMutation
    private async executeGitUpdate(socket: DockgeSocket, mode: GitUpdateMode, preview: unknown) {
        if (this.isExternal || !this.isManagedByDockge) {
            throw new ValidationError("gitBuild.changed");
        }
        return this.withImageUpdateReservation(() => trackDockerBuild(async () => {
            const transport = () => rolloutTransport(this.getComposeOptions("config").slice(0, -1), this.path);
            const { docker } = transport();
            const compose: ComposeRun = (args, timeout) => transport().compose(args, timeout);
            const terminal = getComposeTerminalName(socket.endpoint, this.name);
            let snapshots: PostUpdateSnapshot[] = [];
            let started = false;
            await runBuildUpdate({
                root: this.operationProject,
                mode,
                preview,
                compose,
                beforeUpdate: async services => {
                    if (!(await this.getStartGuardStatus()).ready) {
                        throw new ValidationError("gitBuild.guard");
                    }
                    await this.preparePortabaseUpdate();
                    if (services.length) {
                        snapshots = await capturePostUpdateSnapshot(compose, docker, services);
                    }
                },
                beforeGit: async () => {
                    await this.fileHistory.capture(this.configurationFiles, "git-pull");
                    socket.emitAgent("terminalWrite", terminal, "[Dockge] git pull --ff-only\r\n");
                },
                beforeUp: async () => {
                    await this.assertStartGuard();
                    await resolvePostUpdateTargets(snapshots, docker);
                    if (snapshots.length) {
                        await this.retainUpdateImages(snapshots);
                    }
                    started = true;
                },
                execute: async ([ command, ...args ], targets) => {
                    const result = command === "up" ? await this.terminalUp(socket, terminal, args, { prior: snapshots,
                        targets })
                        : await Terminal.exec(this.server, socket, terminal, "docker", this.getComposeOptions(command, ...args), this.path);
                    if (result !== 0) {
                        throw new ValidationError("gitBuild.failed");
                    }
                },
            });
            if (started && snapshots.length) {
                await this.retainUpdateImages(await verifiedPostUpdateSnapshots(snapshots, compose, docker), true);
            }
            const now = new Date().toISOString();
            await this.writeMeta({ lastUpdated: now,
                ...(started ? { lastStartedAt: now } : {}) });
            serviceStatusCache.delete(this.name);
        }));
    }

    async pullAndRecreate(socket: DockgeSocket) : Promise<number> {
        return this.queueManualUpdate(socket, "stack", () => this.executePullAndRecreate(socket));
    }

    @stackMutation
    private async executePullAndRecreate(socket: DockgeSocket) : Promise<number> {
        await this.assertStartGuard();
        await this.preparePortabaseUpdate();
        if (await this.manualUpdateWorkflow(socket)) {
            return 0;
        }
        if (await this.tryRollingUpdate()) {
            return 0;
        }
        return this.withImageUpdateReservation(async () => {
            const transport = rolloutTransport(this.getComposeOptions("config").slice(0, -1), this.path);
            const postUpdate = await capturePostUpdateSnapshot(transport.compose, transport.docker);
            const terminalName = getComposeTerminalName(socket.endpoint, this.name);
            let exitCode = await Terminal.exec(this.server, socket, terminalName, "docker", this.getComposeOptions("pull"), this.path);
            if (exitCode !== 0) {
                throw new Error("Failed to pull, please check the terminal output for more information.");
            }
            await resolvePostUpdateTargets(postUpdate, transport.docker);
            await this.retainUpdateImages(postUpdate);

            exitCode = await this.terminalUp(socket, terminalName, [ "-d", "--force-recreate", "--remove-orphans" ], { prior: postUpdate });
            if (exitCode !== 0) {
                throw new Error("Failed to recreate, please check the terminal output for more information.");
            }
            const now = new Date().toISOString();
            await this.writeMeta({ lastUpdated: now,
                lastStartedAt: now });
            await this.retainUpdateImages(await verifiedPostUpdateSnapshots(postUpdate, transport.compose, transport.docker), true);
            return exitCode;
        });
    }

    /** Only the opted-in update path changes; explicit recreate remains a recreate. */
    private async tryRollingUpdate(targets?: string[], authorize?: (targets: string[], managedRelays?: string[]) => Promise<void>, beforeMutation?: () => Promise<void>): Promise<boolean> {
        const transport = rolloutTransport(this.getComposeOptions("config").slice(0, -1), this.path);
        const resolved = JSON.parse(await transport.compose([ "config", "--format", "json" ], 30_000)) as { services: Record<string, Record<string, unknown>> };
        const names = targets ?? Object.keys(resolved.services);
        if (!names.some(name => composeLabelIsTrue(resolved.services[name]?.labels as Record<string, unknown>, "dockge.rollout.enabled"))) {
            return false;
        }
        if (!targets && Object.values(resolved.services).some(service => Array.isArray(service.profiles) && service.profiles.length)) {
            throw new Error("Rolling updates on a stack with profiles must target an individual service");
        }
        if (isDockerCleanupActive()) {
            throw new Error("Docker cleanup is active; retry later");
        }
        const reservation = tryReserveDockerUpdate("image-update");
        if (!reservation) {
            throw new Error("Another Docker update is active; retry later");
        }
        try {
            const { isSelfUpdateBlockingImageMutations } = await import("./watchers/image-watcher");
            if (await isSelfUpdateBlockingImageMutations(this.server.config.dataDir)) {
                throw new Error("Self-update is active; retry later");
            }
            let checked = transport.compose;
            const compose: ComposeRun = (...args) => checked(...args);
            const plan = await prepareRollout(compose, transport.docker, names, { stateDir: path.join(this.server.config.dataDir, "rolling-updates"),
                projectPath: path.resolve(this.path) });
            if (!plan) {
                throw new Error("Rollout policy changed; retry");
            }
            if (authorize) {
                await authorize([ ...names, ...plan.managedServices ], plan.managedServices);
            }
            // Scoped relay authorization must precede any external backup side effect.
            await beforeMutation?.();
            const postUpdate = await capturePostUpdateSnapshot(compose, transport.docker, names);
            await compose([ "pull", ...names ], 600_000);
            await resolvePostUpdateTargets(postUpdate, transport.docker);
            const guarded = await protectedCompose(this.name, transport.compose, transport.docker, names, postUpdate);
            checked = guarded;
            await this.retainUpdateImages(postUpdate);
            if (authorize) {
                await authorize([ ...names, ...plan.managedServices ], plan.managedServices);
            }
            const rolloutResult = await plan.execute(async () => {
                if (authorize) {
                    await authorize([ ...names, ...plan.managedServices ], plan.managedServices);
                }
                return true;
            }, guarded.reviewed);
            const remaining = names.filter(name => !plan.services.includes(name) && !plan.managedServices.includes(name));
            if (remaining.length) {
                await compose([ "up", "-d", "--force-recreate", "--no-deps", ...remaining ], recreateTimeoutMs());
            }
            await this.writeMeta({ lastUpdated: new Date().toISOString(),
                lastStartedAt: new Date().toISOString() });
            await this.retainUpdateImages(rolloutResult.pending.length ? postUpdate : await verifiedPostUpdateSnapshots(postUpdate, compose, transport.docker), true);
            return true;
        } finally {
            reservation.release();
        }
    }

    @stackMutation
    async buildAndRecreate(socket: DockgeSocket) : Promise<number> {
        const buildServices = this.getBuildServices();
        if (buildServices.length === 0) {
            throw new ValidationError("This stack has no service with a build configuration");
        }
        await this.assertStartGuard();

        return trackDockerBuild(async () => {
            const terminalName = getComposeTerminalName(socket.endpoint, this.name);
            let exitCode = await Terminal.exec(
                this.server,
                socket,
                terminalName,
                "docker",
                this.getComposeOptions("build", "--pull", ...buildServices),
                this.path,
            );
            if (exitCode !== 0) {
                throw new Error("Failed to build, please check the terminal output for more information.");
            }

            exitCode = await this.terminalUp(socket, terminalName, [ "-d", "--remove-orphans" ], { allowPull: false });
            if (exitCode !== 0) {
                throw new Error("Build succeeded but recreate failed, please check the terminal output for more information.");
            }
            const now = new Date().toISOString();
            await this.writeMeta({ lastUpdated: now,
                lastStartedAt: now });
            return exitCode;
        });
    }

    async joinCombinedTerminal(socket: DockgeSocket) {
        await this.joinLogsTerminal(socket);
    }

    async joinLogsTerminal(socket: DockgeSocket, serviceName = "", timestamps = false, since = "") {
        const suffix = timestamps ? "_ts" : "";
        const cleanSince = this.normalizeLogSince(since);
        const terminalName = getStackLogsTerminalName(socket.endpoint, this.name, serviceName, cleanSince.replace(/[^a-zA-Z0-9_-]/g, "")) + suffix;
        const logOptions = [ "-f" ];
        if (cleanSince) {
            logOptions.push("--since", cleanSince);
        } else {
            logOptions.push("--tail", "100");
        }
        if (timestamps) {
            logOptions.push("--timestamps");
        }
        if (serviceName) {
            logOptions.push(serviceName);
        }
        const args = this.getComposeOptions("logs", ...logOptions);
        const terminal = Terminal.getOrCreateTerminal(this.server, terminalName, "docker", args, this.path);
        terminal.enableKeepAlive = true;
        terminal.rows = COMBINED_TERMINAL_ROWS;
        terminal.cols = COMBINED_TERMINAL_COLS;
        if (timestamps) {
            // Reformate 2026-05-30T07:56:24.499026300Z → 2026.05.30-07:56:24
            terminal.outputTransform = (data: string) =>
                data.replace(
                    /(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.\d+Z/g,
                    "$1.$2.$3-$4:$5:$6"
                );
        }
        terminal.join(socket);
        terminal.start();
    }

    async leaveCombinedTerminal(socket: DockgeSocket) {
        await this.leaveLogsTerminal(socket);
    }

    async leaveLogsTerminal(socket: DockgeSocket, serviceName = "", timestamps = false, since = "") {
        const suffix = timestamps ? "_ts" : "";
        const cleanSince = this.normalizeLogSince(since);
        const terminalName = getStackLogsTerminalName(socket.endpoint, this.name, serviceName, cleanSince.replace(/[^a-zA-Z0-9_-]/g, "")) + suffix;
        const terminal = Terminal.getTerminal(terminalName);
        if (terminal) {
            terminal.leave(socket);
        }
    }

    normalizeLogSince(since: string): string {
        const allowed = new Set([ "24h", "72h", "168h", "336h" ]);
        if (allowed.has(since)) {
            return since;
        }

        // The Logs UI can request an exact Docker StartedAt timestamp for the
        // "since last restart" range. Only accept a strict RFC3339/ISO value.
        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(since)) {
            const parsed = Date.parse(since);
            if (Number.isFinite(parsed)) {
                return new Date(parsed).toISOString();
            }
        }

        return "";
    }

    async getVolumeUsage(): Promise<StackContainerVolumeUsage[]> {
        const containers = await inspectStackVolumes(this.getComposeOptions("ps", "-aq"), this.path);

        const result: StackContainerVolumeUsage[] = containers.map((container) => {
            const service = container.Service ?? "";
            const name = String(container?.Name ?? "").replace(/^\//, "");
            const mounts: StackVolumeMountUsage[] = [];

            for (const mount of container?.Mounts ?? []) {
                const source = String(mount.Source ?? "");
                const destination = String(mount.Destination ?? "");
                if (!source || !destination) {
                    continue;
                }
                mounts.push({
                    type: String(mount.Type ?? ""),
                    name: String(mount.Name ?? ""),
                    source,
                    destination,
                    size: null,
                });
            }

            return {
                id: String(container?.Id ?? ""),
                name,
                service: service || name,
                state: container.State,
                mounts: mounts.sort((a, b) => a.destination.localeCompare(b.destination)),
            };
        }).filter((container: StackContainerVolumeUsage) => container.mounts.length > 0)
            .sort((a: StackContainerVolumeUsage, b: StackContainerVolumeUsage) => a.service.localeCompare(b.service));

        // Keep stopped mounts visible without probing them or showing a cached size.
        const toMeasure = result.filter(container => container.state === "running");
        await Promise.all(toMeasure.flatMap(container => container.mounts.map(async (volume) => {
            if (volume.type !== "bind" && volume.type !== "volume") {
                return;
            }
            const source = volume.type === "volume" ? volume.name : volume.source;
            if (!source) {
                return;
            }
            try {
                const measured = await getVolumeSourceSize(source, volume.type, container.id);
                volume.size = measured.size;
                if (measured.error) {
                    volume.error = measured.error;
                }
            } catch (e) {
                volume.error = e instanceof Error ? e.message : String(e);
            }
        })));
        return result;
    }

    async joinContainerTerminal(socket: DockgeSocket, serviceName: string, shell: string = "sh", index = 0, separateShell = false) {
        if (!/^[a-zA-Z0-9_.-]+$/.test(serviceName) || !validContainerShell(shell)) {
            throw new Error("containerShell.invalid");
        }
        const base = getContainerExecTerminalName(socket.endpoint, this.name, serviceName, index);
        const terminalName = separateShell ? shellTerminalName(base, shell) : base;
        const result = await withShellCreation(terminalName, async () => {
            let terminal = Terminal.getTerminal(terminalName);
            if (terminal) {
                return { terminal,
                    shell: "",
                    fallback: false };
            }
            const resolved = await resolveContainerShell(shell, process.env.DOCKGE_DEFAULT_SHELL, async selected => {
                try {
                    const result = await childProcessAsync.spawn("docker", this.getComposeOptions("exec", "-T", "--", serviceName, selected, "-c", "exit 0"), {
                        cwd: this.path,
                        encoding: "utf8",
                        timeout: 3000,
                        maxBuffer: 64 * 1024,
                    });
                    return { code: result.code ?? -1,
                        stdout: result.stdout,
                        stderr: result.stderr };
                } catch (error) {
                    const result = error as { code?: unknown;
                        stdout?: string;
                        stderr?: string;
                        signal?: string };
                    return { code: !result.signal && typeof result.code === "number" ? result.code : -1,
                        stdout: result.stdout,
                        stderr: result.stderr };
                }
            });
            terminal = new InteractiveTerminal(this.server, terminalName, "docker", this.getComposeOptions("exec", "--", serviceName, resolved.shell), this.path);
            terminal.rows = TERMINAL_ROWS;
            terminal.join(socket);
            terminal.start();
            if (!terminal.ptyProcess) {
                throw new Error("containerShell.unavailable");
            }
            return { terminal,
                ...resolved };
        });
        result.terminal.join(socket);
        return { terminalName,
            shell: result.shell,
            fallback: result.fallback };
    }

    async getContainerInstances(includeDates = false): Promise<ContainerInstance[]> {
        const result = await childProcessAsync.spawn("docker", this.getComposeOptions("ps", "--all", "--format", "json"), {
            cwd: this.path,
            encoding: "utf-8",
            timeout: 15000,
            maxBuffer: 2 * 1024 * 1024,
        });
        if (result.code !== 0) {
            throw new Error("Unable to list the containers of this Compose stack");
        }
        const instances = parseContainerInstances(result.stdout?.toString() ?? "");
        if (!includeDates) {
            return instances;
        }
        return addContainerDates(instances, async args => {
            const details = await childProcessAsync.spawn("docker", args, {
                encoding: "utf-8",
                timeout: 5000,
                maxBuffer: 256 * 1024,
            });
            return details.stdout?.toString() ?? "";
        });
    }

    async getContainerInstance(id: unknown): Promise<ContainerInstance> {
        return requireContainerInstance(await this.getContainerInstances(), id);
    }

    @stackMutation
    async runContainerInstanceAction(id: unknown, action: "start" | "stop" | "restart"): Promise<void> {
        const instance = await this.getContainerInstance(id);
        if (action !== "stop") {
            await this.assertStartGuard();
        }
        const targets = await this.getServiceActionTargets(instance.service);
        if (targets.length > 1) {
            throw new ValidationError("This container shares a network namespace with other services; use the service action instead");
        }
        const result = await childProcessAsync.spawn("docker", [ action, instance.id ], {
            encoding: "utf-8",
            timeout: 30000,
        });
        if (result.code !== 0) {
            throw new Error(`Unable to ${action} container ${instance.name}`);
        }
        serviceStatusCache.delete(this.name);
    }

    async getContainerInstanceLogs(id: unknown): Promise<string> {
        const instance = await this.getContainerInstance(id);
        const result = await childProcessAsync.spawn("docker", [ "logs", "--tail", "200", "--timestamps", instance.id ], {
            encoding: "utf-8",
            timeout: 15000,
            maxBuffer: 1024 * 1024,
        });
        if (result.code !== 0) {
            throw new Error(`Unable to read logs for container ${instance.name}`);
        }
        return `${result.stdout?.toString() ?? ""}${result.stderr?.toString() ?? ""}`.slice(-512 * 1024);
    }

    async getServiceStatusList() : Promise<{
        serviceStatusList: Map<string, { state: string; ports: string[]; startedAt: string | null }>;
        lastUpdated: string | null;
        lastStartedAt: string | null;
    }> {
        let serviceStatusList = new Map<string, { state: string; ports: string[]; startedAt: string | null }>();
        let lastUpdated: string | null = null;
        let lastStartedAt: string | null = null;

        // Discovered projects have no local Compose directory until adoption.
        // Check before the cache too, in case a previously managed path vanished.
        if (!this.isManagedByDockge) {
            serviceStatusCache.delete(this.name);
            return { serviceStatusList,
                lastUpdated,
                lastStartedAt };
        }

        // ── Cache court (point #9) : réutilise le dernier `inspect` si frais ──
        const cached = serviceStatusCache.get(this.name);
        if (cached && Date.now() - cached.at < intervals().serviceStatusTtl) {
            return cached.result;
        }

        // ── lastUpdated depuis .dockge-meta.json (écrit à chaque pull/deploy) ──
        const meta = await this.readMeta();
        lastUpdated = meta.lastUpdated ?? null;

        try {
            const res = await childProcessAsync.spawn("docker", this.getComposeOptions("ps", "--format", "json"), {
                cwd: this.path,
                encoding: "utf-8",
            });

            if (!res.stdout) {
                return { serviceStatusList, lastUpdated, lastStartedAt };
            }

            // ── Parse docker compose ps ───────────────────────────────────────
            const containerNameToService = new Map<string, string>();

            for (const line of res.stdout.toString().split("\n")) {
                try {
                    const obj = JSON.parse(line);
                    const ports = (obj.Ports as string).split(/,\s*/).filter((s: string) => s.includes("->"));
                    const state = obj.Health === "" ? obj.State : obj.Health;
                    serviceStatusList.set(obj.Service, { state, ports, startedAt: null });
                    // Associe le nom du container (sans /) au service
                    if (obj.Name) {
                        containerNameToService.set((obj.Name as string).replace(/^\//, ""), obj.Service as string);
                    }
                } catch { /* ligne vide ou invalide */ }
            }

            // ── docker inspect : StartedAt par container ──────────────────────
            const containerNames = [ ...containerNameToService.keys() ];
            if (containerNames.length > 0) {
                try {
                    const inspectRes = await childProcessAsync.spawn(
                        "docker",
                        [ "inspect", "--format", "{{.Name}} {{.State.StartedAt}}", ...containerNames ],
                        { encoding: "utf-8" }
                    );

                    const allTimes: number[] = [];
                    for (const line of (inspectRes.stdout?.toString() ?? "").trim().split("\n")) {
                        const parts = line.trim().split(" ");
                        if (parts.length < 2) continue;
                        const cName    = parts[0].replace(/^\//, "");
                        const startedAt = parts[1];
                        if (!startedAt || startedAt === "0001-01-01T00:00:00Z") continue;

                        const svcName = containerNameToService.get(cName);
                        if (svcName) {
                            const entry = serviceStatusList.get(svcName);
                            if (entry) entry.startedAt = startedAt;
                        }
                        const t = new Date(startedAt).getTime();
                        if (!isNaN(t)) allTimes.push(t);
                    }

                    if (allTimes.length > 0) {
                        lastStartedAt = new Date(Math.max(...allTimes)).toISOString();
                    }
                } catch { /* ignore — inspect non bloquant */ }
            }

            // A container start is not evidence of a deployment or verified image update.
            // Fallback lastStartedAt depuis meta si aucun container running
            if (!lastStartedAt) lastStartedAt = meta.lastStartedAt ?? null;

            const result = { serviceStatusList, lastUpdated, lastStartedAt };
            serviceStatusCache.set(this.name, { at: Date.now(), result });
            return result;
        } catch (e) {
            log.error("getServiceStatusList", e);
            return { serviceStatusList, lastUpdated, lastStartedAt };
        }
    }
}
