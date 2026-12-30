import { createWebUiSocket } from "../socket-connection";
import { takeOidcRedirect } from "../oidc-redirect";
import { Socket } from "socket.io-client";
import { defineComponent } from "vue";
import { jwtDecode } from "jwt-decode";
import { Terminal } from "@xterm/xterm";
import { AgentSocket } from "../../../common/agent-socket";
import type { UserAccess } from "../../../common/user-access";

let socket : Socket;
let pendingOidcCode = "";

let terminalMap : Map<string, Terminal> = new Map();

export default defineComponent({
    data() {
        return {
            socketIO: {
                token: null,
                firstConnect: true,
                connected: false,
                connectCount: 0,
                initedSocketIO: false,
                connectionErrorMsg: `${this.$t("Cannot connect to the socket server.")} ${this.$t("Reconnecting...")}`,
                showReverseProxyGuide: true,
                connecting: false,
            },
            info: {

            },
            remember: (localStorage.remember !== "0"),
            loggedIn: false,
            userAccess: null as UserAccess | null,
            allowLoginDialog: false,
            oidcError: "",
            username: null,
            composeTemplate: "",

            stackList: {},

            // All stack list from all agents
            allAgentStackList: {} as Record<string, object>,

            // online / offline / connecting
            agentStatusList: {

            },

            // Agent List
            agentList: {

            },
        };
    },
    computed: {

        agentCount() {
            return Object.keys(this.agentList).length;
        },

        completeStackList() {
            let list : Record<string, object> = {};

            for (let stackName in this.stackList) {
                list[stackName + "_"] = this.stackList[stackName];
            }

            for (let endpoint in this.allAgentStackList) {
                let instance = this.allAgentStackList[endpoint];
                for (let stackName in instance.stackList) {
                    list[stackName + "_" + endpoint] = instance.stackList[stackName];
                }
            }
            return list;
        },

        usernameFirstChar() {
            if (typeof this.username == "string" && this.username.length >= 1) {
                return this.username.charAt(0).toUpperCase();
            } else {
                return "🐬";
            }
        },

        /**
         *  Frontend Version
         *  It should be compiled to a static value while building the frontend.
         *  Please see ./frontend/vite.config.ts, it is defined via vite.js
         * @returns {string}
         */
        frontendVersion() {

            return FRONTEND_VERSION;
        },

        /**
         * Are both frontend and backend in the same version?
         * @returns {boolean}
         */
        isFrontendBackendVersionMatched() {
            if (!this.info.version) {
                return true;
            }
            return this.info.version === this.frontendVersion;
        },

    },
    watch: {

        "socketIO.connected"() {
            if (this.socketIO.connected) {
                this.agentStatusList[""] = "online";
            } else {
                this.agentStatusList[""] = "offline";
            }
        },

        remember() {
            localStorage.remember = (this.remember) ? "1" : "0";
        },

        // Reload the SPA if the server version is changed.
        "info.version"(to, from) {
            if (from && from !== to) {
                window.location.reload();
            }
        },
    },
    created() {
        const oidcRedirect = takeOidcRedirect();
        pendingOidcCode = oidcRedirect?.code ?? "";
        this.oidcError = oidcRedirect?.error ?? "";
        if (oidcRedirect) {
            // The router restores the URL it read at startup: drop the fragment
            // there too so a reload never replays the one-time code.
            this.$router.isReady().then(() => {
                if (this.$route.hash) {
                    this.$router.replace({ ...this.$route,
                        hash: "" });
                }
            });
        }
        this.initSocketIO();
        this.getSocket().on("userAccess", (access: UserAccess) => {
            this.userAccess = access;
            if (access.role === "restricted") {
                this.stackList = {};
                this.allAgentStackList = {};
                this.agentList = {};
            }
        });
    },
    mounted() {
        return;

    },
    methods: {

        endpointDisplayFunction(endpoint : string) {
            return this.agentList?.[endpoint]?.displayName || endpoint || this.$t("currentEndpoint");
        },

        /**
         * Initialize connection to socket server
         * @param bypass Should the check for if we
         * are on a status page be bypassed?
         */
        initSocketIO(bypass = false) {
            // No need to re-init
            if (this.socketIO.initedSocketIO) {
                return;
            }

            this.socketIO.initedSocketIO = true;
            let url : string;
            const env = process.env.NODE_ENV || "production";
            if (env === "development" || localStorage.dev === "dev") {
                url = location.protocol + "//" + location.hostname + ":5001";
            } else {
                url = location.protocol + "//" + location.host;
            }

            let connectingMsgTimeout = setTimeout(() => {
                this.socketIO.connecting = true;
            }, 1500);

            socket = createWebUiSocket(url);

            // Handling events from agents
            let agentSocket = new AgentSocket();
            socket.on("agent", (eventName : unknown, ...args : unknown[]) => {
                agentSocket.call(eventName, ...args);
            });

            socket.on("connect", () => {
                console.log("Connected to the socket server");

                clearTimeout(connectingMsgTimeout);
                this.socketIO.connecting = false;

                this.socketIO.connectCount++;
                this.socketIO.connected = true;
                this.socketIO.showReverseProxyGuide = false;
                const token = this.storage().token;

                if (pendingOidcCode) {
                    const code = pendingOidcCode;
                    pendingOidcCode = "";
                    this.loginByOidcCode(code, token);
                } else if (token) {
                    if (token !== "autoLogin") {
                        console.log("Logging in by token");
                        this.loginByToken(token);
                    } else {
                        // Timeout if it is not actually auto login
                        setTimeout(() => {
                            if (! this.loggedIn) {
                                this.allowLoginDialog = true;
                                this.storage().removeItem("token");
                            }
                        }, 5000);
                    }
                } else {
                    this.allowLoginDialog = true;
                }

                this.socketIO.firstConnect = false;

                if (sessionStorage.getItem("dockge-self-update-in-progress") === "1") {
                    sessionStorage.removeItem("dockge-self-update-in-progress");
                    window.location.reload();
                }
                if (this.socketIO.connectCount > 1) {
                    sessionStorage.removeItem("dockge-external-delete-in-progress");
                }
            });

            socket.on("disconnect", () => {
                console.log("disconnect");
                this.socketIO.connectionErrorMsg = sessionStorage.getItem("dockge-self-update-in-progress") === "1"
                    ? `${this.$t("updates.self.reconnecting")}`
                    : sessionStorage.getItem("dockge-external-delete-in-progress") === "1"
                        ? `${this.$t("externalStacks.deleteReconnecting")}`
                        : sessionStorage.getItem("dockge-external-access-in-progress") === "1"
                            ? `${this.$t("externalStacks.automaticAccessReconnecting")}`
                            : `${this.$t("Lost connection to the socket server. Reconnecting...")}`;
                this.socketIO.connected = false;
            });

            socket.on("connect_error", (err) => {
                console.error(`Failed to connect to the backend. Socket.io connect_error: ${err.message}`);
                this.socketIO.connectionErrorMsg = sessionStorage.getItem("dockge-self-update-in-progress") === "1"
                    ? `${this.$t("updates.self.reconnecting")}`
                    : sessionStorage.getItem("dockge-external-delete-in-progress") === "1"
                        ? `${this.$t("externalStacks.deleteReconnecting")}`
                        : sessionStorage.getItem("dockge-external-access-in-progress") === "1"
                            ? `${this.$t("externalStacks.automaticAccessReconnecting")}`
                            : `${this.$t("Cannot connect to the socket server.")} [${err}] ${this.$t("reconnecting...")}`;
                this.socketIO.showReverseProxyGuide = true;
                this.socketIO.connected = false;
                this.socketIO.firstConnect = false;
                this.socketIO.connecting = false;
            });

            // Custom Events

            socket.on("schedulingTimezone", (timezone: string) => {
                this.info = { ...this.info,
                    schedulingTimezone: timezone };
            });

            socket.on("branding", (branding) => {
                this.info = { ...this.info,
                    branding };
            });

            socket.on("info", (info) => {
                this.info = info;
            });

            socket.on("autoLogin", (username?: string) => {
                this.loggedIn = true;
                this.storage().token = "autoLogin";
                this.socketIO.token = "autoLogin";
                if (username) {
                    this.username = username;
                }
                this.allowLoginDialog = false;
                this.afterLogin();
            });

            socket.on("authProxyError", (message: string) => {
                this.loggedIn = false;
                this.allowLoginDialog = false;
                this.socketIO.connectionErrorMsg = message;
                this.toastError(message);
            });

            socket.on("setup", () => {
                console.log("setup");
                this.$router.push("/setup");
            });

            agentSocket.on("terminalWrite", (terminalName, data) => {
                const terminal = terminalMap.get(terminalName);
                if (!terminal) {
                    //console.error("Terminal not found: " + terminalName);
                    return;
                }
                terminal.write(data);
            });

            agentSocket.on("stackList", (res) => {
                if (res.ok) {
                    if (!res.endpoint) {
                        this.stackList = res.stackList;
                    } else {
                        if (!this.allAgentStackList[res.endpoint]) {
                            this.allAgentStackList[res.endpoint] = {
                                stackList: {},
                            };
                        }
                        this.allAgentStackList[res.endpoint].stackList = res.stackList;
                        // A successful remote payload proves that the authenticated
                        // agent connection is live, even if an older offline event
                        // arrived later during the initial connection race.
                        this.agentStatusList[res.endpoint] = "online";
                    }
                }
            });

            socket.on("stackStatusList", (res) => {
                if (res.ok) {
                    for (let stackName in res.stackStatusList) {
                        const stackObj = this.stackList[stackName];
                        if (stackObj) {
                            stackObj.status = res.stackStatusList[stackName];
                        }
                    }
                }
            });

            socket.on("agentStatus", (res) => {
                this.agentStatusList[res.endpoint] = res.status;

                if (res.msg) {
                    this.toastError(res.msg);
                }
            });

            socket.on("agentList", (res) => {
                if (res.ok) {
                    this.agentList = res.agentList;
                }
            });

            socket.on("refresh", () => {
                location.reload();
            });
        },

        /**
         * The storage currently in use
         * @returns Current storage
         */
        storage() : Storage {
            return (this.remember) ? localStorage : sessionStorage;
        },

        /**
         * Return the JWT used by authenticated HTTP APIs.
         * Socket.IO keeps its own connection object, but the Dockge JWT is
         * persisted in the storage selected by the "remember me" setting.
         */
        getAuthToken() : string {
            const token = this.storage().token;
            return token && token !== "autoLogin" ? token : "";
        },

        getSocket() : Socket {
            return socket;
        },

        emitAgent(endpoint : string, eventName : string, ...args : unknown[]) {
            this.getSocket().emit("agent", endpoint, eventName, ...args);
        },

        /**
         * Get payload of JWT cookie
         * @returns {(object | undefined)} JWT payload
         */
        getJWTPayload() {
            const jwtToken = this.storage().token;

            if (jwtToken && jwtToken !== "autoLogin") {
                return jwtDecode<{ username: string }>(jwtToken);
            }
            return undefined;
        },

        /**
         * Send request to log user in
         * @param {string} username Username to log in with
         * @param {string} password Password to log in with
         * @param {string} token User token
         * @param {loginCB} callback Callback to call with result
         * @returns {void}
         */
        login(username : string, password : string, token : string, callback, turnstileToken = "", challenge = "") {
            this.getSocket().emit("login", {
                username,
                password,
                token,
                turnstileToken,
                challenge,
            }, (res) => {
                if (res.tokenRequired) {
                    callback(res);
                    return;
                }

                if (res.ok) {
                    this.storage().token = res.token;
                    this.socketIO.token = res.token;
                    this.loggedIn = true;
                    this.username = this.getJWTPayload()?.username;

                    this.afterLogin();

                    // Trigger Chrome Save Password
                    history.pushState({}, "");
                }

                callback(res);
            });
        },

        /**
         * Finish an OIDC login with the one-time code from the callback
         * @param {string} code One-time code issued by the server
         * @param {string} previousToken Session to restore if the code is refused
         * @returns {void}
         */
        loginByOidcCode(code : string, previousToken = "") {
            socket.emit("loginByOidcCode", code, (res) => {
                this.allowLoginDialog = true;
                if (!res.ok) {
                    if (previousToken && previousToken !== "autoLogin") {
                        this.loginByToken(previousToken);
                    } else {
                        this.oidcError = res.msg;
                    }
                    return;
                }
                this.oidcError = "";
                this.storage().token = res.token;
                this.socketIO.token = res.token;
                this.loggedIn = true;
                this.username = this.getJWTPayload()?.username;
                this.afterLogin();
            });
        },

        /**
         * Log in using a token
         * @param {string} token Token to log in with
         * @returns {void}
         */
        loginByToken(token : string) {
            socket.emit("loginByToken", token, (res) => {
                this.allowLoginDialog = true;

                if (! res.ok) {
                    this.logout();
                } else {
                    this.loggedIn = true;
                    this.username = this.getJWTPayload()?.username;
                    this.afterLogin();
                }
            });
        },

        /**
         * Log out of the web application
         * @returns {void}
         */
        logout() {
            socket.emit("logout", () => { });
            this.storage().removeItem("token");
            this.socketIO.token = null;
            this.loggedIn = false;
            this.userAccess = null;
            this.username = null;
            this.clearData();
        },

        /**
         * @returns {void}
         */
        clearData() {

        },

        afterLogin() {
            if (this.userAccess?.role === "restricted") {
                return;
            }
            // The initial locale event can be emitted before authentication and
            // rejected server-side. Re-send it now that the socket is authenticated
            // so Discord/Apprise notifications reliably follow the UI language.
            this.getSocket().emit("setUILocale", localStorage.getItem("locale") ?? this.language ?? "en");
        },

        bindTerminal(endpoint : string, terminalName : string, terminal : Terminal) {
            terminalMap.set(terminalName, terminal);

            // Load terminal, get terminal screen
            this.emitAgent(endpoint, "terminalJoin", terminalName, (res) => {
                if (res.ok) {
                    terminal.write(res.buffer);
                } else {
                    if (terminalMap.get(terminalName) === terminal) {
                        terminalMap.delete(terminalName);
                    }
                    this.toastRes(res);
                }
            });
        },

        unbindTerminal(terminalName : string) {
            terminalMap.delete(terminalName);
        },

    }
});
