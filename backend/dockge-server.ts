import { networkMapFor } from "./network-map-runtime";
import { configureSecrets } from "./secrets/store";
import { installReverseHub, startReverseNode, stopReverseNode } from "./reverse-agent";
import { agentOnly, requireAgentAuthentication } from "./agent-mode";
import { hubOnly } from "./hub-mode";
import { isSocketOriginAllowed } from "./socket-origin";
import { accessFromUser, installUserAccessGuard } from "./user-access";
import "dotenv/config";
import os from "os";
import { MainRouter } from "./routers/main-router";
import { WatcherRouter } from "./routers/watcher-router";
import { DockerResourcesRouter } from "./routers/docker-resources-router";
import { SystemStatsRouter } from "./routers/system-stats-router";
import { MonitoringRouter } from "./routers/monitoring-router";
import { AuditLogRouter } from "./routers/audit-log-router";
import { StackTransferRouter } from "./routers/stack-transfer-router";
import { IntegrationsRouter } from "./routers/integrations-router";
import { AutomationRouter } from "./routers/automation-router";
import { StackToolsRouter } from "./routers/stack-tools-router";
import { OidcRouter } from "./routers/oidc-router";
import { ImageWatcher, isSelfUpdateBlockingImageMutations } from "./watchers/image-watcher";
import { DockerSocketRecovery, dockerRecoveryConfig, probeDockerConnection } from "./docker-socket-recovery";
import { getSelfUpdateBlocker } from "./self-update/operation-guard";
import { activeDockerUpdateOperation } from "./self-update/operation-coordinator";
import { hasActiveStackMutations } from "./stack-mutation";
import { isDockerBuildActive, isDockerCleanupActive } from "./docker-operation-state";
import { HostManager } from "./hosts/manager";
import { security } from "./security/manager";
import { falco } from "./security/falco";
import { TrivyScanner } from "./watchers/trivy-scanner";
import { BackupManager } from "./watchers/backup-manager";
import { MonitoringWatcher } from "./watchers/monitoring-watcher";
import { KulaManager } from "./watchers/kula-manager";
import { DozzleManager } from "./watchers/dozzle-manager";
import { PowerWatchManager } from "./watchers/powerwatch-manager";
import { PlugNPiNManager } from "./integrations/plugnpin-manager";
import { AutoPruneManager } from "./watchers/auto-prune-manager";
import { DockerCleanupManager } from "./docker-prune-service";
import { SelfUpdateChecker } from "./watchers/self-update-checker";
import { SelfUpdateManager } from "./self-update/manager";
import { getRolloutRecovery } from "./rollout-recovery";
import { rolloutTransport } from "./service-rollout";
import { StackScheduler } from "./watchers/stack-scheduler";
import { StackReplicationManager } from "./watchers/stack-replication-manager";
import { StartGuardWatcher } from "./watchers/start-guard-watcher";
import { ExternalStackManager } from "./external-stacks";
import { ExternalStackAccessManager } from "./external-stack-access";
import { startAnonymousInstallCount } from "./anonymous-install-count";
import * as fs from "node:fs";
import { PackageJson } from "type-fest";
import { Database } from "./database";
import packageJSON from "../package.json";
import { log } from "./log";
import * as socketIO from "socket.io";
import express, { Express } from "express";
import { rateLimit } from "express-rate-limit";
import { parse } from "ts-command-line-args";
import https from "https";
import http from "http";
import { Router } from "./router";
import { Socket } from "socket.io";
import { MainSocketHandler } from "./socket-handlers/main-socket-handler";
import { SocketHandler } from "./socket-handler";
import { publicBranding } from "./branding";
import { Settings } from "./settings";
import { getSchedulingTimezone, setSchedulingTimezone } from "./scheduling-timezone";
import checkVersion from "./check-version";
import dayjs from "dayjs";
import { R } from "redbean-node";
import { genSecret, isDev, LooseObject } from "../common/util-common";
import { generatePasswordHash } from "./password-hash";
import { Bean } from "redbean-node/dist/bean";
import { Arguments, Config, DockgeSocket } from "./util-server";
import { DockerSocketHandler } from "./agent-socket-handlers/docker-socket-handler";
import expressStaticGzip from "express-static-gzip";
import path from "path";
import { TerminalSocketHandler } from "./agent-socket-handlers/terminal-socket-handler";
import { FileManager } from "./file-manager";
import { FileManagerSocketHandler } from "./agent-socket-handlers/file-manager-socket-handler";
import { StackTransferSocketHandler } from "./agent-socket-handlers/stack-transfer-socket-handler";
import { Stack } from "./stack";
import { Cron } from "croner";
import gracefulShutdown from "http-graceful-shutdown";
import User from "./models/user";
import childProcessAsync from "./buffered-process";
import { AgentManager } from "./agent-manager";
import {
    FEDERATION_MAX_CONCURRENT_INBOUND,
    FederationIngressGuard,
    isKnexPoolTimeout,
    notifyFederationIncident,
    safeFederationErrorMessage,
} from "./federation-health";
import { AgentProxySocketHandler } from "./socket-handlers/agent-proxy-socket-handler";
import { AgentSocketHandler } from "./agent-socket-handler";
import { AgentSocket } from "../common/agent-socket";
import { resolveDataDir } from "./data-dir";
import { ManageAgentSocketHandler } from "./socket-handlers/manage-agent-socket-handler";
import { ServiceLinksSocketHandler } from "./socket-handlers/service-links-socket-handler";
import { TopologySocketHandler } from "./agent-socket-handlers/topology-socket-handler";
import { StackGroupsSocketHandler } from "./socket-handlers/stack-groups-socket-handler";
import { UiPreferencesSocketHandler } from "./socket-handlers/ui-preferences-socket-handler";
import { PersonalTemplatesSocketHandler } from "./socket-handlers/personal-templates-socket-handler";
import { StackReplicationSocketHandler } from "./socket-handlers/stack-replication-socket-handler";
import { StackMoveSocketHandler } from "./socket-handlers/stack-move-socket-handler";
import { Terminal } from "./terminal";
import {
    activeOidcConfig,
    ensureTrustedProxyUser,
    getAuthMode,
    getTrustedProxyIdentity,
    initializeAuthentication,
} from "./auth";

export class DockgeServer {
    private dockerRecovery?: DockerSocketRecovery;
    app : Express;
    httpServer : http.Server;
    packageJSON : PackageJson;
    io : socketIO.Server;
    config : Config;
    indexHTML : string = "";
    private readonly federationIngressGuard = new FederationIngressGuard();
    private readonly federatedSocketIds = new Map<string, Set<string>>();

    /**
     * List of express routers
     */
    routerList : Router[] = [
        new StackTransferRouter(),
        new MainRouter(),
        new WatcherRouter(),
        new DockerResourcesRouter(),
        new SystemStatsRouter(),
        new MonitoringRouter(),
        new AuditLogRouter(),
        new IntegrationsRouter(),
        new AutomationRouter(),
        new StackToolsRouter(),
        new OidcRouter(),
    ];

    /**
     * List of socket handlers (no agent support)
     */
    socketHandlerList : SocketHandler[] = [
        new MainSocketHandler(),
        new ManageAgentSocketHandler(),
        new ServiceLinksSocketHandler(),
        new StackGroupsSocketHandler(),
        new UiPreferencesSocketHandler(),
        new PersonalTemplatesSocketHandler(),
        new StackReplicationSocketHandler(),
        new StackMoveSocketHandler(),
    ];

    agentProxySocketHandler = new AgentProxySocketHandler();

    /**
     * List of socket handlers (support agent)
     */
    agentSocketHandlerList : AgentSocketHandler[] = [
        new TopologySocketHandler(),
        new DockerSocketHandler(),
        new StackTransferSocketHandler(),
        new TerminalSocketHandler(),
        new FileManagerSocketHandler(),
    ];

    /**
     * Show Setup Page
     */
    needSetup = false;

    branding: ReturnType<typeof publicBranding> = null;
    jwtSecret : string = "";

    stacksDir : string = "";

    externalStacks: ExternalStackManager;
    externalStackAccess: ExternalStackAccessManager;
    fileManager? : FileManager;

    /**
     *
     */
    constructor() {
        // Catch unexpected errors here
        let unexpectedErrorHandler = (error : unknown) => {
            console.trace(error);
            if (isKnexPoolTimeout(error)) {
                const detail = safeFederationErrorMessage(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
                log.error("federation", `SQLite/Knex contention detected: ${detail}`);
                void notifyFederationIncident({
                    kind: "database-contention",
                    endpoint: "local",
                    detail,
                });
            }
            console.error("If you keep encountering errors, please report to https://github.com/louislam/dockge");
        };
        process.addListener("unhandledRejection", unexpectedErrorHandler);
        process.addListener("uncaughtException", unexpectedErrorHandler);

        if (!process.env.NODE_ENV) {
            process.env.NODE_ENV = "production";
        }

        // Log NODE ENV
        log.info("server", "NODE_ENV: " + process.env.NODE_ENV);

        // Default stacks directory
        let defaultStacksDir;
        if (process.platform === "win32") {
            defaultStacksDir = "./stacks";
        } else {
            defaultStacksDir = "/opt/stacks";
        }

        // Define all possible arguments
        let args = parse<Arguments>({
            sslKey: {
                type: String,
                optional: true,
            },
            sslCert: {
                type: String,
                optional: true,
            },
            sslKeyPassphrase: {
                type: String,
                optional: true,
            },
            port: {
                type: Number,
                optional: true,
            },
            hostname: {
                type: String,
                optional: true,
            },
            dataDir: {
                type: String,
                optional: true,
            },
            stacksDir: {
                type: String,
                optional: true,
            },
            enableConsole: {
                type: Boolean,
                optional: true,
                defaultValue: false,
            },
            fileManagerRoot: {
                type: String,
                optional: true,
            },
            fileManagerMaxFileSize: {
                type: Number,
                optional: true,
            },
        });

        this.config = args as Config;

        // Load from environment variables or default values if args are not set
        this.config.sslKey = args.sslKey || process.env.DOCKGE_SSL_KEY || undefined;
        this.config.sslCert = args.sslCert || process.env.DOCKGE_SSL_CERT || undefined;
        this.config.sslKeyPassphrase = args.sslKeyPassphrase || process.env.DOCKGE_SSL_KEY_PASSPHRASE || undefined;
        this.config.port = args.port || Number(process.env.DOCKGE_PORT) || 5001;
        this.config.hostname = args.hostname || process.env.DOCKGE_HOSTNAME || undefined;
        this.config.dataDir = args.dataDir || resolveDataDir();
        configureSecrets(this.config.dataDir);
        this.config.stacksDir = args.stacksDir || process.env.DOCKGE_STACKS_DIR || defaultStacksDir;
        this.config.enableConsole = args.enableConsole || process.env.DOCKGE_ENABLE_CONSOLE === "true" || false;
        this.config.fileManagerRoot = args.fileManagerRoot || process.env.DOCKGE_FILE_MANAGER_ROOT || undefined;
        this.config.fileManagerMaxFileSize = args.fileManagerMaxFileSize
            ?? (process.env.DOCKGE_FILE_MANAGER_MAX_FILE_SIZE !== undefined
                ? Number(process.env.DOCKGE_FILE_MANAGER_MAX_FILE_SIZE)
                : 100 * 1024 * 1024);
        if (!Number.isFinite(this.config.fileManagerMaxFileSize) || this.config.fileManagerMaxFileSize <= 0) {
            throw new Error("DOCKGE_FILE_MANAGER_MAX_FILE_SIZE must be a positive number of bytes.");
        }
        this.stacksDir = this.config.stacksDir;
        this.externalStacks = new ExternalStackManager(this.config.dataDir, this.stacksDir);
        this.externalStackAccess = new ExternalStackAccessManager(this.config.dataDir, this.externalStacks);

        log.debug("server", this.config);

        this.packageJSON = packageJSON as PackageJson;

        try {
            this.indexHTML = agentOnly() ? "" : fs.readFileSync("./frontend-dist/index.html").toString();
        } catch (e) {
            // "dist/index.html" is not necessary for development
            if (process.env.NODE_ENV !== "development") {
                log.error("server", "Error: Cannot find 'frontend-dist/index.html', did you install correctly?");
                process.exit(1);
            }
        }

        // Create express
        this.app = express();

        // Toutes les routes HTTP sensibles sont placées derrière une limite
        // commune. Le plafond reste volontairement généreux pour les écrans de
        // supervision, tout en empêchant l'abus soutenu des opérations Docker,
        // fichiers, sauvegardes et authentification par jeton.
        this.app.use("/api", rateLimit({
            windowMs: 60 * 1000,
            limit: 600,
            standardHeaders: "draft-8",
            legacyHeaders: false,
            message: { ok: false, message: "Trop de requêtes, réessayez dans quelques instants." },
        }));

        // Create HTTP server
        if (this.config.sslKey && this.config.sslCert) {
            log.info("server", "Server Type: HTTPS");
            this.httpServer = https.createServer({
                key: fs.readFileSync(this.config.sslKey),
                cert: fs.readFileSync(this.config.sslCert),
                passphrase: this.config.sslKeyPassphrase,
            }, this.app);
        } else {
            log.info("server", "Server Type: HTTP");
            this.httpServer = http.createServer(this.app);
        }

        // Binding Routers
        if (agentOnly()) {
            this.app.get("/status", (_request, response) => {
                response.json({ ok: true });
            });
            this.app.get("/", (_request, response) => {
                response.status(404).json({ ok: false,
                    msg: "Agent-only instance: use the linked Enhanced interface" });
            });
        }
        if (hubOnly()) {
            if (process.env.DOCKGE_REVERSE_HUB_URL) {
                throw new Error("Hub-only mode cannot also be a reverse agent");
            }
            this.app.use("/api", (req, res, next) => {
                if (req.path.startsWith("/auth/oidc/") || req.path === "/auth/oidc") {
                    next();
                    return;
                }
                res.status(403).json({ ok: false,
                    msg: "Hub-only mode: local API unavailable; use a linked instance" });
            });
        }
        for (const router of this.routerList) {
            this.app.use(router.create(this.app, this));
        }

        // Static files
        if (!agentOnly()) {
            this.app.use("/", expressStaticGzip("frontend-dist", {
                enableBrotli: true,
            }));
        }

        // Universal Route Handler, must be at the end of all express routes.
        this.app.get("*", async (_request, response) => {
            if (agentOnly()) {
                response.status(404).json({ ok: false,
                    msg: "Agent-only instance: use the linked Enhanced interface" });
            } else {
                response.send(this.indexHTML);
            }
        });

        // Allow all CORS origins in development
        let cors = undefined;
        if (isDev) {
            cors = {
                origin: "*",
            };
        }

        // Create Socket.io
        this.io = new socketIO.Server(this.httpServer, {
            cors,
            allowRequest: (req, callback) => {
                let isOriginValid = true;
                const bypass = isDev || process.env.UPTIME_KUMA_WS_ORIGIN_CHECK === "bypass";

                if (!bypass) {
                    let host = req.headers.host;

                    // If this is set, it means the request is from the browser
                    let origin = req.headers.origin;

                    // If this is from the browser, check if the origin is allowed
                    if (origin !== undefined) {
                        if (!isSocketOriginAllowed(host, origin)) {
                            isOriginValid = false;
                            log.error("auth", `Origin rejected (invalid or different authority), IP: ${req.socket.remoteAddress}`);
                        }
                    } else {
                        log.info("auth", `Origin is not set, IP: ${req.socket.remoteAddress}`);
                    }
                } else {
                    log.debug("auth", "Origin check is bypassed");
                }

                if (isOriginValid) {
                    const endpointHeader = req.headers.endpoint;
                    if (typeof endpointHeader === "string" && endpointHeader) {
                        const ingressKey = `${req.socket.remoteAddress || "unknown"}|${endpointHeader}`;
                        const decision = this.federationIngressGuard.registerAttempt(ingressKey);
                        if (!decision.allowed) {
                            if (decision.tripped) {
                                log.warn("federation", `${endpointHeader}: inbound federation reconnect storm blocked after ${decision.attempts} handshakes`);
                                void notifyFederationIncident({
                                    kind: "inbound-storm",
                                    endpoint: endpointHeader,
                                    attempts: decision.attempts,
                                    detail: "Handshake rate guard tripped before authentication",
                                });
                            }
                            callback("Federation reconnect rate limited", false);
                            return;
                        }
                    }
                }
                callback(null, isOriginValid);
            }
        });

        installReverseHub(this.io);

        this.io.on("connection", async (socket: Socket) => {
            let dockgeSocket = socket as DockgeSocket;
            installUserAccessGuard(dockgeSocket);
            dockgeSocket.instanceManager = new AgentManager(dockgeSocket);
            dockgeSocket.emitAgent = (event : string, ...args : unknown[]) => {
                let obj = args[0];
                if (typeof(obj) === "object") {
                    let obj2 = obj as LooseObject;
                    obj2.endpoint = dockgeSocket.endpoint;
                }
                dockgeSocket.emit("agent", event, ...args);
            };

            if (typeof(socket.request.headers.endpoint) === "string") {
                dockgeSocket.endpoint = socket.request.headers.endpoint;
            } else {
                dockgeSocket.endpoint = "";
            }

            if (dockgeSocket.endpoint && !this.registerFederatedSocket(dockgeSocket)) {
                return;
            }

            if (dockgeSocket.endpoint) {
                log.info("server", "Socket connected (agent), as endpoint " + dockgeSocket.endpoint);
            } else {
                log.info("server", "Socket connected (direct)");
            }

            this.sendInfo(dockgeSocket, true);

            // Create socket handlers (original, no agent support)
            for (const socketHandler of this.socketHandlerList) {
                socketHandler.create(dockgeSocket, this);
            }

            // Create Agent Socket
            let agentSocket = new AgentSocket();

            // Create agent socket handlers
            for (const socketHandler of this.agentSocketHandlerList) {
                socketHandler.create(dockgeSocket, this, agentSocket);
            }

            // Create agent proxy socket handlers
            this.agentProxySocketHandler.create2(dockgeSocket, this, agentSocket);

            // ***************************
            // Better do anything after added all socket handlers here
            // ***************************

            log.debug("auth", "check authentication mode");
            const authMode = await getAuthMode();
            if (authMode === "trusted-proxy") {
                // Federation must prove its Enhanced token. Never let a proxy's
                // service-account identity authenticate an agent implicitly.
                if (!dockgeSocket.endpoint) {
                    try {
                        const username = getTrustedProxyIdentity(socket.request);
                        const user = await ensureTrustedProxyUser(username);
                        this.needSetup = false;
                        await this.afterLogin(dockgeSocket, user);
                        dockgeSocket.emit("autoLogin", username);
                    } catch (error) {
                        const message = error instanceof Error ? error.message : String(error);
                        log.warn("auth", `Trusted proxy authentication failed: ${message}`);
                        dockgeSocket.emit("authProxyError", message);
                    }
                }
            } else if (this.needSetup) {
                log.info("server", "Redirect to setup page");
                dockgeSocket.emit("setup");
            } else if (authMode === "disabled") {
                log.info("auth", "Disabled Auth: auto login to admin");
                await this.afterLogin(dockgeSocket, await R.findOne("user") as User);
                dockgeSocket.emit("autoLogin");
            } else {
                log.debug("auth", "need auth");
            }

            // Socket disconnect
            dockgeSocket.on("disconnect", () => {
                log.info("server", "Socket disconnected!");
                dockgeSocket.instanceManager.release();
            });

        });

        this.io.on("disconnect", () => {

        });

        if (isDev) {
            setInterval(() => {
                log.debug("terminal", "Terminal count: " + Terminal.getTerminalCount());
            }, 5000);
        }
    }

    private registerFederatedSocket(socket: DockgeSocket): boolean {
        const endpoint = socket.endpoint;
        if (!endpoint) {
            return true;
        }

        let socketIds = this.federatedSocketIds.get(endpoint);
        if (!socketIds) {
            socketIds = new Set<string>();
            this.federatedSocketIds.set(endpoint, socketIds);
        }

        if (socketIds.size >= FEDERATION_MAX_CONCURRENT_INBOUND) {
            log.warn("federation", `${endpoint}: rejecting federated socket because ${socketIds.size} are already active`);
            void notifyFederationIncident({
                kind: "inbound-storm",
                endpoint,
                attempts: socketIds.size + 1,
                detail: `Concurrent federation socket limit (${FEDERATION_MAX_CONCURRENT_INBOUND}) reached`,
            });
            socket.disconnect(true);
            return false;
        }

        socketIds.add(socket.id);
        socket.once("disconnect", () => {
            const active = this.federatedSocketIds.get(endpoint);
            active?.delete(socket.id);
            if (active && active.size === 0) {
                this.federatedSocketIds.delete(endpoint);
            }
        });
        return true;
    }

    async afterAgentLogin(socket : DockgeSocket, user : User) {
        socket.userID = user.id;
        socket.join(user.id.toString());
        this.sendInfo(socket);
        log.debug("federation", `Federated socket authenticated without UI bootstrap: ${socket.endpoint}`);
    }

    async afterLogin(socket : DockgeSocket, user : User) {
        const access = accessFromUser(user);
        if (access.role === "restricted" && (socket.endpoint || socket.federationAuthenticated)) {
            throw new Error("access.denied");
        }
        socket.restrictedUser = access.role === "restricted";
        socket.emit("userAccess", access);
        if (socket.restrictedUser) {
            socket.instanceManager.release();
            for (const room of socket.rooms) {
                if (room !== socket.id) {
                    socket.leave(room);
                }
            }
            socket.userID = user.id;
            return;
        }
        if (socket.endpoint) {
            await this.afterAgentLogin(socket, user);
            return;
        }

        socket.userID = user.id;
        socket.join(user.id.toString());
        this.sendInfo(socket);

        try {
            await this.sendStackList();
            await socket.instanceManager.sendAgentList();
            await socket.instanceManager.connectAll();
        } catch (e) {
            const detail = safeFederationErrorMessage(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
            log.error("server", detail);
            if (isKnexPoolTimeout(e)) {
                void notifyFederationIncident({
                    kind: "database-contention",
                    endpoint: "local",
                    detail,
                });
            }
        }
    }

    /**
     *
     */
    async serve() {
        // Create all the necessary directories
        this.initDataDir();

        // Connect to database
        try {
            await Database.init(this);
            this.branding = publicBranding((await Settings.getSettings("appearance")).branding);
            setSchedulingTimezone(await Settings.get("schedulingTimezone"));
        } catch (e) {
            if (e instanceof Error) {
                log.error("server", "Failed to prepare your database: " + e.message);
            }
            process.exit(1);
        }

        // First time setup if needed
        let jwtSecretBean = await R.findOne("setting", " `key` = ? ", [
            "jwtSecret",
        ]);

        if (! jwtSecretBean) {
            log.info("server", "JWT secret is not found, generate one.");
            jwtSecretBean = await this.initJWTSecret();
            log.info("server", "Stored JWT secret into database");
        } else {
            log.debug("server", "Load JWT secret from database.");
        }

        this.jwtSecret = jwtSecretBean.value;

        try {
            // Refuse disabled/proxy authentication before it could create a bootstrap user.
            requireAgentAuthentication(await getAuthMode(), false);
            this.needSetup = await initializeAuthentication();
            requireAgentAuthentication(await getAuthMode(), this.needSetup);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            log.error("auth", `Invalid authentication configuration: ${message}`);
            process.exit(1);
        }

        // Load durable reservations before accepting mutations or auto-healing.
        if (!hubOnly()) {
            const rolloutRecovery = getRolloutRecovery(path.join(this.config.dataDir, "rolling-updates"), rolloutTransport([], process.cwd()).docker);
            await rolloutRecovery.load();
            rolloutRecovery.start();
        }

        // Listen
        this.httpServer.listen(this.config.port, this.config.hostname, () => {
            try {
                startReverseNode(this);
            } catch (error) {
                log.error("reverse-agent", error instanceof Error ? error.message : "Invalid reverse agent configuration");
            }
            AgentManager.bootstrap()
                .catch((error) => log.error(
                    "agent-manager",
                    "Process-wide federation bootstrap failed: "
                    + (error instanceof Error ? error.message : String(error)),
                ));

            if (this.config.hostname) {
                log.info( "server", `Listening on ${this.config.hostname}:${this.config.port}`);
            } else {
                log.info("server", `Listening on ${this.config.port}`);
            }

            if (!hubOnly()) {
                networkMapFor(this).start().catch(() => log.error("network-map", "Failed to initialize network collection"));
            }

            if (process.env.DOCKGE_NETWORK_MAP_OBSERVER_ONLY === "1") {
                log.info("network-map", "Observer-only test instance: unrelated background jobs are disabled");
                return;
            }

            // Run every 10 seconds
            Cron("*/10 * * * * *", {
                protect: true,  // Enabled over-run protection.
            }, () => {
                //log.debug("server", "Cron job running");
                this.sendStackList(true);
            });

            checkVersion.startInterval();

            startAnonymousInstallCount(this.config.dataDir);
            HostManager.instance.start();

            if (hubOnly()) {
                log.info("server", "Hub-only mode: local watchers, schedules, cleanup and self-update disabled");
                return;
            }

            this.dockerRecovery = new DockerSocketRecovery(
                dockerRecoveryConfig(process.env), probeDockerConnection,
                async () => !!(await getSelfUpdateBlocker()) || await isSelfUpdateBlockingImageMutations(this.config.dataDir),
                () => !!activeDockerUpdateOperation() || hasActiveStackMutations() || isDockerBuildActive() || isDockerCleanupActive() || Terminal.hasActiveCommands(),
                () => process.kill(process.pid, "SIGTERM"),
                message => log.warn("docker-recovery", message),
            );
            this.dockerRecovery.start();

            // Start Enhanced watchers (on leur passe l'URL de la WebUI pour les notifications)
            const baseUrl = this.getBaseUrl();
            ImageWatcher.getInstance().setBaseUrl(baseUrl);
            TrivyScanner.getInstance().setBaseUrl(baseUrl);
            DozzleManager.getInstance().startIfEnabled()
                .catch(e => log.error("server", "DozzleManager start error: " + e))
                .finally(() => ImageWatcher.getInstance().startIfEnabled()
                    .catch(e => log.error("server", "ImageWatcher start error: " + e)));
            TrivyScanner.getInstance().startIfEnabled().catch(e => log.error("server", "TrivyScanner start error: " + e));
            security.start((title, detail) => TrivyScanner.getInstance().sendSecurityEvent(title, detail));
            void falco.start(event => security.alert("falco", [ event.priority, event.rule, event.container, event.process ].join(" / ")))
                .catch(() => log.error("server", "Falco startup check failed"));
            BackupManager.getInstance().startIfEnabled().catch(e => log.error("server", "BackupManager start error: " + e));
            MonitoringWatcher.getInstance().setServer(this);
            MonitoringWatcher.getInstance().startIfEnabled().catch(e => log.error("server", "MonitoringWatcher start error: " + e));
            KulaManager.getInstance().startIfEnabled().catch(e => log.error("server", "KulaManager start error: " + e));
            PowerWatchManager.getInstance().startIfEnabled().catch(e => log.error("server", "PowerWatchManager start error: " + e));
            PlugNPiNManager.getInstance().startIfEnabled().catch(e => log.error("server", "PlugNPiN start error: " + e));
            AutoPruneManager.getInstance().startIfEnabled().catch(e => log.error("server", "AutoPruneManager start error: " + e));
            DockerCleanupManager.getInstance().start().catch(e => log.error("server", "DockerCleanupManager start error: " + e));
            StackScheduler.getInstance().start(this).catch(e => log.error("server", "StackScheduler start error: " + e));
            StackReplicationManager.getInstance().start(this).catch(e => log.error("server", "StackReplication start error: " + e));
            StartGuardWatcher.getInstance().start(this).catch(e => log.error("server", "StartGuardWatcher start error: " + e));
            if (!agentOnly()) {
                SelfUpdateManager.getInstance().load()
                    .catch(e => log.error("server", "SelfUpdateManager load error: " + e))
                    .finally(() => SelfUpdateChecker.getInstance().start());
            }
        });

        gracefulShutdown(this.httpServer, {
            signals: "SIGINT SIGTERM",
            timeout: 30000,                   // timeout: 30 secs
            development: false,               // not in dev mode
            forceExit: true,                  // triggers process.exit() at the end of shutdown process
            onShutdown: async signal => {
                this.dockerRecovery?.stop();
                await this.shutdownFunction(signal);
            },
            finally: this.finalFunction,            // finally function (sync) - e.g. for logging
        });

    }

    /**
     * Emits the version information to the client.
     * @param socket Socket.io socket instance
     * @param hideVersion Should we hide the version information in the response?
     * @returns
     */
    async sendInfo(socket : Socket, hideVersion = false) {
        let versionProperty;
        let latestVersionProperty;
        let isContainer;

        if (!hideVersion) {
            versionProperty = packageJSON.version;
            latestVersionProperty = checkVersion.latestVersion;
            isContainer = (process.env.DOCKGE_IS_CONTAINER === "1");
        }

        // Config publique Cloudflare Turnstile (le secret reste côté serveur)
        const generalSettings = await Settings.getSettings("general");

        const oidcConfig = await activeOidcConfig();

        socket.emit("info", {
            hubOnly: hubOnly(),
            version: versionProperty,
            latestVersion: latestVersionProperty,
            isContainer,
            primaryHostname: await Settings.get("primaryHostname"),
            authMode: await getAuthMode(),
            authModeManaged: Boolean(process.env.DOCKGE_AUTH_MODE),
            oidc: oidcConfig ? {
                buttonLabel: oidcConfig.buttonLabel,
                localLoginDisabled: oidcConfig.disableLocalLogin,
            } : null,
            turnstileEnabled: !!generalSettings.turnstileEnabled && !!generalSettings.turnstileSiteKey,
            turnstileSiteKey: generalSettings.turnstileEnabled ? (generalSettings.turnstileSiteKey ?? "") : "",
            schedulingTimezone: getSchedulingTimezone(),
            // Read after all awaits so an older snapshot cannot overtake a live update.
            branding: this.branding,
            //serverTimezoneOffset: this.getTimezoneOffset(),
        });
    }

    /**
     * Get the IP of the client connected to the socket
     * @param {Socket} socket Socket to query
     * @returns IP of client
     */
    async getClientIP(socket : Socket) : Promise<string> {
        let clientIP = socket.client.conn.remoteAddress;

        if (clientIP === undefined) {
            clientIP = "";
        }

        if (await Settings.get("trustProxy")) {
            const forwardedFor = socket.client.conn.request.headers["x-forwarded-for"];

            if (typeof forwardedFor === "string") {
                return forwardedFor.split(",")[0].trim();
            } else if (typeof socket.client.conn.request.headers["x-real-ip"] === "string") {
                return socket.client.conn.request.headers["x-real-ip"];
            }
        }
        return clientIP.replace(/^::ffff:/, "");
    }

    /**
     * Get the effective scheduling timezone, initialized before watchers start.
     * @returns {Promise<string>} Current timezone
     */
    async getTimezone() {
        return getSchedulingTimezone();
    }

    /**
     * Get the current offset
     * @returns {string} Time offset
     */
    getTimezoneOffset() {
        return dayjs().format("Z");
    }

    /**
     * Throw an error if the timezone is invalid
     * @param {string} timezone Timezone to test
     * @returns {void}
     * @throws The timezone is invalid
     */
    checkTimezone(timezone : string) {
        try {
            dayjs.utc("2013-11-18 11:55").tz(timezone).format();
        } catch (e) {
            throw new Error("Invalid timezone:" + timezone);
        }
    }

    /**
     * Initialize the data directory
     */
    initDataDir() {
        if (! fs.existsSync(this.config.dataDir)) {
            fs.mkdirSync(this.config.dataDir, { recursive: true });
        }

        // Check if a directory
        if (!fs.lstatSync(this.config.dataDir).isDirectory()) {
            throw new Error(`Fatal error: ${this.config.dataDir} is not a directory`);
        }

        // Create data/stacks directory
        if (!fs.existsSync(this.stacksDir)) {
            fs.mkdirSync(this.stacksDir, { recursive: true });
        }

        if (this.config.fileManagerRoot) {
            this.fileManager = new FileManager(this.config.fileManagerRoot, this.config.fileManagerMaxFileSize);
            log.info("server", `Restricted file manager enabled for ${this.fileManager.root}`);
        }

        log.info("server", `Data Dir: ${this.config.dataDir}`);
    }

    /**
     * Init or reset JWT secret
     * @returns  JWT secret
     */
    async initJWTSecret() : Promise<Bean> {
        let jwtSecretBean = await R.findOne("setting", " `key` = ? ", [
            "jwtSecret",
        ]);

        if (!jwtSecretBean) {
            jwtSecretBean = R.dispense("setting");
            jwtSecretBean.key = "jwtSecret";
        }

        jwtSecretBean.value = generatePasswordHash(genSecret());
        await R.store(jwtSecretBean);
        return jwtSecretBean;
    }

    /**
     * Send stack list to all connected sockets
     * @param useCache
     */
    async sendStackList(useCache = false) {
        let socketList = this.io.sockets.sockets.values();

        let stackList;

        for (let socket of socketList) {
            let dockgeSocket = socket as DockgeSocket;

            // Check if the room is a number (user id)
            if (dockgeSocket.userID && !dockgeSocket.restrictedUser) {

                // Get the list only if there is a logged in user
                if (!stackList) {
                    stackList = await Stack.getStackList(this, useCache);
                }

                let map : Map<string, object> = new Map();

                for (let [ stackName, stack ] of stackList) {
                    map.set(stackName, stack.toSimpleJSON(dockgeSocket.endpoint));
                }

                log.debug("server", "Send stack list to user: " + dockgeSocket.id + " (" + dockgeSocket.endpoint + ")");
                dockgeSocket.emitAgent("stackList", {
                    ok: true,
                    stackList: Object.fromEntries(map),
                });
            }
        }
    }

    async getDockerNetworkList() : Promise<string[]> {
        let res = await childProcessAsync.spawn("docker", [ "network", "ls", "--format", "{{.Name}}" ], {
            encoding: "utf-8",
        });

        if (!res.stdout) {
            return [];
        }

        let list = res.stdout.toString().split("\n");

        // Remove empty string item
        list = list.filter((item) => {
            return item !== "";
        }).sort((a, b) => {
            return a.localeCompare(b);
        });

        return list;
    }

    async getDockerStats() : Promise<Map<string, object>> {
        let stats = new Map<string, object>();

        try {
            let res = await childProcessAsync.spawn("docker", [ "stats", "--format", "json", "--no-stream" ], {
                encoding: "utf-8",
            });

            if (!res.stdout) {
                return stats;
            }

            let lines = res.stdout?.toString().split("\n");

            for (let line of lines) {
                try {
                    let obj = JSON.parse(line);
                    stats.set(obj.Name, obj);
                } catch (e) {
                }
            }

            return stats;
        } catch (e) {
            log.error("getDockerStats", e);
            return stats;
        }
    }

    get stackDirFullPath() {
        return path.resolve(this.stacksDir);
    }

    /**
     * Shutdown the application
     * Stops all monitors and closes the database connection.
     * @param signal The signal that triggered this function to be called.
     */
    async shutdownFunction(signal : string | undefined) {
        log.info("server", "Shutdown requested");
        log.info("server", "Called signal: " + signal);

        // TODO: Close all terminals?

        StackReplicationManager.getInstance().stop();
        stopReverseNode();
        AgentManager.shutdown();
        await Database.close();
        Settings.stopCacheCleaner();
    }

    /**
     * Final function called before application exits
     */
    finalFunction() {
        log.info("server", "Graceful shutdown successful!");
    }

    /**
     * Force connected sockets of a user to refresh and disconnect.
     * Used for resetting password.
     * @param {string} userID
     * @param {string?} currentSocketID
     */
    disconnectAllSocketClients(userID: number | undefined, currentSocketID? : string, preserveFederation = false) {
        for (const rawSocket of this.io.sockets.sockets.values()) {
            let socket = rawSocket as DockgeSocket;
            // Only a verified scoped JWT qualifies; a client-supplied endpoint
            // header must never exempt an interactive session from revocation.
            if (preserveFederation && socket.federationAuthenticated) {
                continue;
            }
            if ((!userID || socket.userID === userID) && socket.id !== currentSocketID) {
                try {
                    socket.emit("refresh");
                    socket.disconnect();
                } catch (e) {

                }
            }
        }
    }

    /** Refresh WebUI clients without severing the process-wide agent transports. */
    refreshBrowserSocketClients(currentSocketID? : string) {
        for (const rawSocket of this.io.sockets.sockets.values()) {
            const socket = rawSocket as DockgeSocket;
            if (socket.endpoint || socket.id === currentSocketID) {
                continue;
            }
            try {
                socket.emit("refresh");
                socket.disconnect();
            } catch (e) {
                log.warn("server", "Could not refresh a browser socket: " + String(e));
            }
        }
    }

    isSSL() {
        return this.config.sslKey && this.config.sslCert;
    }

    getLocalWebSocketURL() {
        const protocol = this.isSSL() ? "wss" : "ws";
        const host = this.config.hostname || "localhost";
        return `${protocol}://${host}:${this.config.port}`;
    }

    /**
     * Retourne l'URL publique de la WebUI pour les notifications Discord.
     * Priorité : variable d'env DOCKGE_PUBLIC_URL (recommandée derrière un proxy).
     * Si absente → chaîne vide (pas de lien dans les notifications).
     * L'IP interne Docker (172.x.x.x) est inutilisable depuis l'extérieur,
     * c'est pourquoi on ne fait plus de fallback automatique.
     */
    getBaseUrl(): string {
        const envUrl = process.env.DOCKGE_PUBLIC_URL?.trim().replace(/\/$/, "");
        return envUrl || "";
    }

    /**
     * Retourne la première adresse IPv4 non-loopback de la machine.
     * Utilisé en fallback quand aucun hostname n'est configuré.
     */
    private getLocalIP(): string | null {
        for (const ifaces of Object.values(os.networkInterfaces())) {
            for (const iface of ifaces ?? []) {
                if (iface.family === "IPv4" && !iface.internal) {
                    return iface.address;
                }
            }
        }
        return null;
    }

}
