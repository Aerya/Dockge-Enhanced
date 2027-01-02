import { secretContext, prepareSecrets, validateSecretCompose } from "./secrets/runtime";
import { DockgeServer } from "./dockge-server";
import { requireLocalRuntime } from "./hub-mode";
import * as os from "node:os";
import * as pty from "@homebridge/node-pty-prebuilt-multiarch";
import { LimitQueue } from "./utils/limit-queue";
import { DockgeSocket } from "./util-server";
import {
    PROGRESS_TERMINAL_ROWS,
    TERMINAL_COLS,
    TERMINAL_ROWS
} from "../common/util-common";
import { sync as commandExistsSync } from "command-exists";
import { log } from "./log";

/** Large Compose status tables cannot be redrawn in the short progress PTY. */
export function composeProgressArgs(args: string[]): string[] {
    if (args[0] !== "compose" || args.some(arg => arg === "--progress" || arg.startsWith("--progress="))) {
        return args;
    }
    return [ "compose", "--progress", "plain", ...args.slice(1) ];
}

/**
 * Terminal for running commands, no user interaction
 */
export class Terminal {
    protected static terminalMap : Map<string, Terminal> = new Map();

    public static hasActiveCommands(): boolean {
        return Terminal.terminalMap.size > 0;
    }

    protected starting = false;
    protected closed = false;
    private expired = false;
    protected _ptyProcess? : pty.IPty;
    protected server : DockgeServer;
    protected buffer : LimitQueue<string> = new LimitQueue(100);
    protected _name : string;

    protected file : string;
    protected args : string | string[];
    protected cwd : string;
    protected env? : { [key: string]: string | undefined };
    protected callback? : (exitCode : number) => void;

    protected _rows : number = TERMINAL_ROWS;
    protected _cols : number = TERMINAL_COLS;

    public enableKeepAlive : boolean = false;
    public outputTransform?: (data: string) => string;
    protected keepAliveInterval? : NodeJS.Timeout;
    protected kickDisconnectedClientsInterval? : NodeJS.Timeout;

    protected socketList : Record<string, DockgeSocket> = {};

    constructor(server : DockgeServer, name : string, file : string, args : string | string[], cwd : string, env? : { [key: string]: string | undefined }) {
        this.server = server;
        this._name = name;
        //this._name = "terminal-" + Date.now() + "-" + getCryptoRandomInt(0, 1000000);
        this.file = file;
        this.args = args;
        this.cwd = cwd;
        this.env = env;

        Terminal.terminalMap.set(this.name, this);
    }

    get rows() {
        return this._rows;
    }

    set rows(rows : number) {
        this._rows = rows;
        try {
            this.ptyProcess?.resize(this.cols, this.rows);
        } catch (e) {
            if (e instanceof Error) {
                log.debug("Terminal", "Failed to resize terminal: " + e.message);
            }
        }
    }

    get cols() {
        return this._cols;
    }

    set cols(cols : number) {
        this._cols = cols;
        log.debug("Terminal", `Terminal cols: ${this._cols}`); // Added to check if cols is being set when changing terminal size.
        try {
            this.ptyProcess?.resize(this.cols, this.rows);
        } catch (e) {
            if (e instanceof Error) {
                log.debug("Terminal", "Failed to resize terminal: " + e.message);
            }
        }
    }

    public start() {
        requireLocalRuntime();
        void this.startWithSecrets();
    }

    private async startWithSecrets() {
        if (this._ptyProcess || this.starting || this.closed) {
            return;
        }
        this.starting = true;

        this.kickDisconnectedClientsInterval = setInterval(() => {
            for (const socketID in this.socketList) {
                const socket = this.socketList[socketID];
                if (!socket.connected) {
                    log.debug("Terminal", "Kicking disconnected client " + socket.id + " from terminal " + this.name);
                    this.leave(socket);
                }
            }
        }, 60 * 1000);

        if (this.enableKeepAlive) {
            log.debug("Terminal", "Keep alive enabled for terminal " + this.name);

            // Close if there is no clients
            this.keepAliveInterval = setInterval(() => {
                const numClients = Object.keys(this.socketList).length;

                if (numClients === 0) {
                    log.debug("Terminal", "Terminal " + this.name + " has no client, closing...");
                    this.close();
                } else {
                    log.debug("Terminal", "Terminal " + this.name + " has " + numClients + " client(s)");
                }
            }, 60 * 1000);
        } else {
            log.debug("Terminal", "Keep alive disabled for terminal " + this.name);
        }

        try {
            const context = secretContext(this.file, this.args, this.cwd);
            if (context) {
                this.env = await prepareSecrets(context);
                await validateSecretCompose(context, this.env);
                // Do not buffer arbitrary tool output containing interpolated credentials.
                this.outputTransform = () => "";
                for (const socket of Object.values(this.socketList)) {
                    socket.emitAgent("terminalWrite", this.name, "[Dockge] Secret provider enabled: command output hidden\r\n");
                }
            }
            if (this.closed) {
                this.env = undefined;
                return;
            }
            this._ptyProcess = pty.spawn(this.file, this.args, {
                name: "xterm-256color",
                cwd: this.cwd,
                cols: TERMINAL_COLS,
                rows: this.rows,
                // Match the browser's xterm terminal without expanding an
                // explicitly restricted environment passed by the caller.
                env: { ...(this.env ?? process.env),
                    TERM: "xterm-256color" },
            });

            // On Data
            this._ptyProcess.onData((data) => {
                const out = this.outputTransform ? this.outputTransform(data) : data;
                this.buffer.pushItem(out);

                for (const socketID in this.socketList) {
                    const socket = this.socketList[socketID];
                    socket.emitAgent("terminalWrite", this.name, out);
                }
            });

            // On Exit
            this._ptyProcess.onExit(this.exit);
        } catch (error) {
            if (this.closed) {
                return;
            }
            if (error instanceof Error) {
                clearInterval(this.keepAliveInterval);

                log.error("Terminal", "Failed to start terminal: " + error.message);
                const parsedCode = Number(error.message.split(" ").pop());
                const exitCode = Number.isFinite(parsedCode) ? parsedCode : 1;
                this.exit({
                    exitCode,
                });
            }
        }
    }

    /**
     * Exit event handler
     * @param res
     */
    protected exit = (res : {exitCode: number, signal?: number | undefined}) => {
        if (this.expired) {
            res = { exitCode: 124 };
        }
        for (const socketID in this.socketList) {
            const socket = this.socketList[socketID];
            socket.emitAgent("terminalExit", this.name, res.exitCode);
        }

        // Remove all clients
        this.socketList = {};

        Terminal.terminalMap.delete(this.name);
        this.env = undefined;
        log.debug("Terminal", "Terminal " + this.name + " exited with code " + res.exitCode);

        clearInterval(this.keepAliveInterval);
        clearInterval(this.kickDisconnectedClientsInterval);

        if (this.callback) {
            this.callback(res.exitCode);
        }
    };

    public onExit(callback : (exitCode : number) => void) {
        this.callback = callback;
    }

    public join(socket : DockgeSocket) {
        this.socketList[socket.id] = socket;
    }

    public leave(socket : DockgeSocket) {
        delete this.socketList[socket.id];
    }

    public get ptyProcess() {
        return this._ptyProcess;
    }

    public get name() {
        return this._name;
    }

    /**
     * Get the terminal output string
     */
    getBuffer() : string {
        if (this.buffer.length === 0) {
            return "";
        }
        return this.buffer.join("");
    }

    close() {
        this.closed = true;
        if (!this._ptyProcess) {
            this.exit({ exitCode: 130 });
        }
        clearInterval(this.keepAliveInterval);
        // Send Ctrl+C to the terminal
        this.ptyProcess?.write("\x03");
    }

    /**
     * Get a running and non-exited terminal
     * @param name
     */
    public static getTerminal(name : string) : Terminal | undefined {
        return Terminal.terminalMap.get(name);
    }

    public static getOrCreateTerminal(server : DockgeServer, name : string, file : string, args : string | string[], cwd : string) : Terminal {
        // Since exited terminal will be removed from the map, it is safe to get the terminal from the map
        let terminal = Terminal.getTerminal(name);
        if (!terminal) {
            terminal = new Terminal(server, name, file, args, cwd);
        }
        return terminal;
    }

    public static exec(server : DockgeServer, socket : DockgeSocket | undefined, terminalName : string, file : string, args : string | string[], cwd : string, onOutput? : (data : string) => void, timeoutMs? : number) : Promise<number> {
        return new Promise((resolve, reject) => {
            // check if terminal exists
            if (Terminal.terminalMap.has(terminalName)) {
                reject("Another operation is already running, please try again later.");
                return;
            }

            const progressArgs = file === "docker" && Array.isArray(args) ? composeProgressArgs(args) : args;
            let terminal = new Terminal(server, terminalName, file, progressArgs, cwd, process.env);
            terminal.rows = PROGRESS_TERMINAL_ROWS;
            if (onOutput) {
                terminal.outputTransform = (data) => {
                    onOutput(data);
                    return data;
                };
            }

            if (socket) {
                terminal.join(socket);
            }

            let deadline: NodeJS.Timeout | undefined;
            let force: NodeJS.Timeout | undefined;
            terminal.onExit((exitCode : number) => {
                clearTimeout(deadline);
                clearTimeout(force);
                resolve(exitCode);
            });
            terminal.start();
            if (timeoutMs && timeoutMs > 0 && Terminal.getTerminal(terminalName) === terminal) {
                deadline = setTimeout(() => {
                    terminal.expired = true;
                    // Keep the stack locked until the PTY actually exits.
                    force = setTimeout(() => terminal.ptyProcess?.kill("SIGKILL"), 2000);
                    terminal.close();
                }, timeoutMs);
            }
        });
    }

    public static getTerminalCount() {
        return Terminal.terminalMap.size;
    }
}

/**
 * Interactive terminal
 * Mainly used for container exec
 */
export class InteractiveTerminal extends Terminal {
    public write(input : string) {
        this.ptyProcess?.write(input);
    }

    resetCWD() {
        const cwd = process.cwd();
        this.ptyProcess?.write(`cd "${cwd}"\r`);
    }
}

export function mainTerminalShell(platform: NodeJS.Platform, commandExists = commandExistsSync): string {
    if (platform === "win32") {
        return commandExists("pwsh.exe") ? "pwsh.exe" : "powershell.exe";
    }
    return commandExists("bash") ? "bash" : "sh";
}

/**
 * User interactive terminal that use bash or powershell with limited commands such as docker, ls, cd, dir
 */
export class MainTerminal extends InteractiveTerminal {
    constructor(server : DockgeServer, name : string) {
        // Throw an error if console is not enabled
        if (!server.config.enableConsole) {
            throw new Error("Console is not enabled.");
        }

        const shell = mainTerminalShell(os.platform());
        super(server, name, shell, [], server.stacksDir);
    }

    public write(input : string) {
        super.write(input);
    }
}
