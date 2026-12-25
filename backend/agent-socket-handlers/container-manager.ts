import { followLogs } from "../container-log-stream";
import type { AgentSocket } from "../../common/agent-socket";
import type { DockgeServer } from "../dockge-server";
import { checkLogin, DockgeSocket } from "../util-server";
import { loadUserAccess } from "../user-access";
import { AuditLogger } from "../audit-log";
import { InteractiveTerminal, Terminal } from "../terminal";
import { CONTAINER_SHELLS } from "../../common/container-shell";
import { checkContainerId, inventory, inspectTarget, manageContainer } from "../container-manager";
import { requireLocalRuntime } from "../hub-mode";

export function registerContainerManager(server: DockgeServer, socket: DockgeSocket, agent: AgentSocket) {
    const sessions = new Map<string, InteractiveTerminal>();
    // A federation socket can outlive its browser tab.
    const leases = new Map<string, NodeJS.Timeout>();
    const streams = new Map<string, ReturnType<typeof followLogs>>();
    socket.on?.("disconnect", () => {
        for (const stream of streams.values()) {
            stream.close();
        }
        for (const terminal of sessions.values()) {
            terminal.ptyProcess?.kill();
        }
    });
    agent.on("containerManager", async (action, id, extra, callback) => {
        if (typeof callback !== "function" || typeof action !== "string") {
            return;
        }
        let audit = false;
        let response: Record<string, unknown> = { ok: false,
            msg: "containerInstance.unavailable",
            msgi18n: true };
        try {
            checkLogin(socket);
            requireLocalRuntime();
            if ((await loadUserAccess(socket.userID)).role !== "admin") {
                throw new Error("access.denied");
            }
            if (action === "externals") {
                callback({ ok: true,
                    rows: await server.externalStacks.overview() });
                return;
            }
            if (action === "list") {
                callback({ ok: true,
                    rows: await inventory(server) });
                return;
            }
            checkContainerId(id);
            audit = [ "start", "stop", "restart", "rm", "shell", "inspect" ].includes(action);
            if (action === "logs" || action === "snapshot" || action === "leaveLogs") {
                if (typeof extra !== "string" || !/^[a-f0-9]{32}$/.test(extra)) {
                    throw new Error("access.denied");
                }
                const key = id + extra;
                if (action === "leaveLogs") {
                    streams.get(key)?.close();
                    callback({ ok: true });
                    return;
                }
                if (!streams.has(key)) {
                    const info = await inspectTarget(id);
                    if (streams.size >= 32 || socket.connected === false) {
                        throw new Error("logTabs.unavailable");
                    }
                    if (!streams.has(key)) {
                        streams.set(key, followLogs(id, info.State.StartedAt, info.State.Status === "running", () => streams.delete(key)));
                    }
                }
                callback({ ok: true,
                    ...streams.get(key)!.read(action === "snapshot") });
                return;
            }
            if (action === "shell" || action === "close" || action === "keepAlive") {
                const { name, shell } = extra as { name: string;
                    shell: string };
                const prefix = "container-exec-" + socket.endpoint + "-inventory-";
                if (typeof name !== "string" || !name.startsWith(prefix) || !/^[a-f0-9]{32}$/.test(name.slice(prefix.length))) {
                    throw new Error("access.denied");
                }
                if (action === "keepAlive") {
                    leases.get(name)?.refresh();
                } else if (action === "close") {
                    sessions.get(name)?.ptyProcess?.kill();
                } else {
                    if (!CONTAINER_SHELLS.includes(shell) || (await inspectTarget(id, true)).State.Status !== "running" || socket.connected === false || Terminal.getTerminal(name)) {
                        throw new Error("access.denied");
                    }
                    const terminal = new InteractiveTerminal(server, name, "docker", [ "exec", "-it", id, shell ], process.cwd());
                    sessions.set(name, terminal);
                    if (socket.endpoint) {
                        leases.set(name, setTimeout(() => terminal.ptyProcess?.kill(), 120000));
                    }
                    terminal.onExit(() => {
                        clearTimeout(leases.get(name));
                        leases.delete(name);
                        sessions.delete(name);
                    });
                    terminal.join(socket);
                    terminal.start();
                    if (!terminal.ptyProcess) {
                        throw new Error("containerShell.unavailable");
                    }
                }
                response = { ok: true };
            } else {
                response = { ok: true,
                    ...await manageContainer(action, id) };
            }
        } catch {
            // Docker errors can contain command output. Return only a translated error.
        }
        if (audit) {
            await AuditLogger.getInstance().logFromSocket(socket, {
                action: "docker.container." + action,
                category: "docker",
                targetType: "container",
                target: String(id),
                status: response.ok ? "success" : "failure",
            });
        }
        callback(response);
    });
}
