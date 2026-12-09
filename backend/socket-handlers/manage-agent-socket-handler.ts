import { normalizeAgentColor } from "../../common/agent-colors";
import { issueReverseAgent } from "../reverse-agent";
import { agentConnectionOptions } from "../agent-connection-options";
import { normalizeAgentTags } from "../../common/agent-tags";
import { Agent } from "../models/agent";
import { SocketHandler } from "../socket-handler.js";
import { DockgeServer } from "../dockge-server";
import { log } from "../log";
import { callbackError, callbackResult, checkLogin, DockgeSocket } from "../util-server";
import { LooseObject } from "../../common/util-common";
import { meshEndpoint, normalizeMeshSelf, synchronizeAgentMesh, upsertMeshPeers, validateMeshCatalogue } from "../agent-mesh";
import { Settings } from "../settings";
import { R } from "redbean-node";
import { User } from "../models/user";
import { AgentManager } from "../agent-manager";
import { sharedConnection, shareAgentConnection } from "../agent-connection-share";

const AGENT_MESH_REPAIR_REVISION_KEY = "agentMeshRepairRevision";
const AGENT_MESH_REPAIR_REVISION = 2;
let meshRepairInFlight : Promise<string[]> | null = null;
const receivingConnections = new Set<string>();

async function federationSelfForSocket(socket: DockgeSocket, server: DockgeServer, value: unknown) {
    const user = await R.findOne("user", " id = ? AND active = 1 ", [ socket.userID ]) as User | null;
    if (!user) {
        throw new Error("The authenticated user is inactive or deleted");
    }
    if (!value || typeof value !== "object") {
        throw new Error("Current instance data is required");
    }
    return normalizeMeshSelf({
        ...(value as LooseObject),
        token: User.createFederationJWT(user, server.jwtSecret),
    });
}

export function normalizeAgentOfflineAlertSuppressed(value: unknown): boolean {
    if (typeof value !== "boolean") {
        throw new Error("Offline alert suppression must be a boolean");
    }
    return value;
}

export function normalizeAgentDisplayName(value: unknown): string {
    if (value === undefined || value === null) {
        return "";
    }
    if (typeof value !== "string") {
        throw new Error("Display name must be a string");
    }
    const displayName = value.trim();
    if (displayName.length > 100) {
        throw new Error("Display name must not exceed 100 characters");
    }
    return displayName;
}

export class ManageAgentSocketHandler extends SocketHandler {

    create(socket : DockgeSocket, server : DockgeServer) {
        socket.on("getAgentConnectionShareCapabilities", (_data: unknown, callback: unknown) => {
            try {
                checkLogin(socket);
                callbackResult({ ok: true,
                    version: 1 }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        socket.on("shareAgentConnection", async (data: unknown, callback: unknown) => {
            try {
                checkLogin(socket);
                const request = data as LooseObject;
                const results = await shareAgentConnection(request?.endpoint, request?.targets, request?.confirmed);
                callbackResult({ ok: true,
                    results }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        socket.on("receiveAgentConnection", async (data: unknown, callback: unknown) => {
            let receivingEndpoint = "";
            try {
                checkLogin(socket);
                const peer = sharedConnection(data);
                const endpoint = new URL(peer.url).host;
                if (endpoint === socket.endpoint) {
                    throw new Error("agentShare.invalidTarget");
                }
                if (receivingConnections.has(endpoint)) {
                    throw new Error("agentShare.conflict");
                }
                receivingConnections.add(endpoint);
                receivingEndpoint = endpoint;
                const existing = (await Agent.getAgentList())[endpoint];
                if (existing) {
                    // Retrying a timed-out copy is safe, but never overwrite an
                    // independently configured connection or newer credentials.
                    if (!existing.oneWay || existing.url !== peer.url || existing.username !== peer.username
                        || existing.password !== peer.password
                        || JSON.stringify(agentConnectionOptions(existing.url, existing.connection_options)) !== peer.connectionOptions) {
                        throw new Error("agentShare.conflict");
                    }
                } else {
                    await socket.instanceManager.test(peer.url, peer.username, peer.password, false, peer.connectionOptions);
                    await socket.instanceManager.add(peer.url, peer.username, peer.password, peer.displayName, peer.connectionOptions);
                }
                await AgentManager.refreshFromDatabase();
                await socket.instanceManager.sendAgentList();
                callbackResult({ ok: true }, callback);
                server.refreshBrowserSocketClients(socket.id);
            } catch {
                callbackResult({ ok: false,
                    msg: "agentShare.failed",
                    msgi18n: true }, callback);
            } finally {
                if (receivingEndpoint) {
                    receivingConnections.delete(receivingEndpoint);
                }
            }
        });

        socket.on("createReverseAgent", async (data: unknown, callback: unknown) => {
            try {
                checkLogin(socket);
                const name = normalizeAgentDisplayName((data as LooseObject)?.displayName);
                const result = await issueReverseAgent(name, socket.userID);
                await socket.instanceManager.sendAgentList();
                callbackResult({ ok: true,
                    ...result }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        socket.on("setAgentTags", async (data: unknown, callback: unknown) => {
            try {
                checkLogin(socket);
                if (!data || typeof data !== "object") {
                    throw new Error("Invalid agent metadata");
                }
                const { endpoint, tags } = data as { endpoint: unknown;
                    tags: unknown };
                if (typeof endpoint !== "string" || (endpoint !== "" && !Object.hasOwn(await Agent.getAgentList(), endpoint))) {
                    throw new Error("Unknown agent");
                }
                const normalized = normalizeAgentTags(tags);
                await Settings.set(`agentTags:${endpoint}`, normalized, "agent-metadata");
                await socket.instanceManager.sendAgentList();
                server.refreshBrowserSocketClients(socket.id);
                callbackResult({ ok: true }, callback);
            } catch (error) {
                callbackError(error, callback);
            }
        });

        socket.on("createAgentFederationToken", async (_requestData : unknown, callback : unknown) => {
            try {
                checkLogin(socket);
                const user = await R.findOne("user", " id = ? AND active = 1 ", [ socket.userID ]) as User | null;
                if (!user) {
                    throw new Error("The authenticated user is inactive or deleted");
                }
                callbackResult({
                    ok: true,
                    token: User.createFederationJWT(user, server.jwtSecret),
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        socket.on("validateAgentMeshPeer", (_requestData : unknown, callback : unknown) => {
            try {
                checkLogin(socket);
                callbackResult({ ok: true }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        socket.on("applyAgentMesh", async (requestData : unknown, callback : unknown) => {
            try {
                checkLogin(socket);
                if (!requestData || typeof requestData !== "object") {
                    throw new Error("Data must be an object");
                }
                const data = requestData as LooseObject;
                const peers = validateMeshCatalogue(data.peers as unknown[]);
                await upsertMeshPeers(peers, socket.endpoint);
                await AgentManager.refreshFromDatabase();
                await Settings.set(AGENT_MESH_REPAIR_REVISION_KEY, AGENT_MESH_REPAIR_REVISION, "general");
                callbackResult({ ok: true,
                    count: peers.length }, callback);
                setTimeout(() => server.refreshBrowserSocketClients(socket.id), 100);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        socket.on("repairAgentMesh", async (requestData : unknown, callback : unknown) => {
            try {
                checkLogin(socket);
                if (!requestData || typeof requestData !== "object") {
                    throw new Error("Data must be an object");
                }
                const data = requestData as LooseObject;
                const self = await federationSelfForSocket(socket, server, data.self);
                if (await Settings.get(AGENT_MESH_REPAIR_REVISION_KEY) === AGENT_MESH_REPAIR_REVISION) {
                    callbackResult({ ok: true,
                        repaired: false }, callback);
                    return;
                }
                meshRepairInFlight ??= synchronizeAgentMesh(self);
                let endpoints : string[];
                try {
                    endpoints = await meshRepairInFlight;
                    await AgentManager.refreshFromDatabase();
                    await Settings.set(AGENT_MESH_REPAIR_REVISION_KEY, AGENT_MESH_REPAIR_REVISION, "general");
                } finally {
                    meshRepairInFlight = null;
                }
                callbackResult({
                    ok: true,
                    count: endpoints.length,
                    repaired: true,
                }, callback);
                server.refreshBrowserSocketClients(socket.id);
                await socket.instanceManager.sendAgentList();
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // addAgent
        socket.on("addAgent", async (requestData : unknown, callback : unknown) => {
            try {
                log.debug("manage-agent-socket-handler", "addAgent");
                checkLogin(socket);

                if (typeof(requestData) !== "object") {
                    throw new Error("Data must be an object");
                }

                let data = requestData as LooseObject;
                const displayName = normalizeAgentDisplayName(data.displayName);
                const color = normalizeAgentColor(data.color);
                const options = agentConnectionOptions(data.url, data.connectionOptions);
                const serialized = JSON.stringify(options);
                const self = options.oneWay ? null : await federationSelfForSocket(socket, server, data.self);
                let manager = socket.instanceManager;
                await manager.test(data.url, data.username, data.password, false, serialized);
                await manager.add(data.url, data.username, data.password, displayName, serialized);

                try {
                    if (self) {
                        await synchronizeAgentMesh(self);
                    }
                    await AgentManager.refreshFromDatabase();
                    await Settings.set(AGENT_MESH_REPAIR_REVISION_KEY, AGENT_MESH_REPAIR_REVISION, "general");
                } catch (error) {
                    await manager.remove(data.url);
                    throw error;
                }

                await Settings.set(`agentColor:${new URL(data.url).host}`, color, "agent-metadata");

                // Refresh another sockets
                // It is a bit difficult to control another browser sessions to connect/disconnect agents, so force them to refresh the page will be easier.
                server.refreshBrowserSocketClients(socket.id);
                manager.sendAgentList();

                callbackResult({
                    ok: true,
                    msg: options.oneWay ? "agentSso.added" : "agentAddedAndFederated",
                    msgi18n: true,
                }, callback);

            } catch (e) {
                callbackError(e, callback);
            }
        });

        socket.on("setAgentOfflineAlertSuppressed", async (requestData : unknown, callback : unknown) => {
            try {
                checkLogin(socket);
                if (!requestData || typeof requestData !== "object") {
                    throw new Error("Data must be an object");
                }
                const data = requestData as LooseObject;
                if (typeof data.url !== "string") {
                    throw new Error("URL must be a string");
                }
                const suppressed = normalizeAgentOfflineAlertSuppressed(data.suppressOfflineAlerts);
                await socket.instanceManager.setOfflineAlertSuppressed(data.url, suppressed);
                await AgentManager.refreshFromDatabase();
                await socket.instanceManager.sendAgentList();
                callbackResult({
                    ok: true,
                    msg: "agentOfflineAlertPreferenceUpdated",
                    msgi18n: true,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        socket.on("renameAgent", async (requestData : unknown, callback : unknown) => {
            try {
                log.debug("manage-agent-socket-handler", "renameAgent");
                checkLogin(socket);
                if (!requestData || typeof requestData !== "object") {
                    throw new Error("Data must be an object");
                }
                const data = requestData as LooseObject;
                if (typeof data.url !== "string") {
                    throw new Error("URL must be a string");
                }
                const displayName = normalizeAgentDisplayName(data.displayName);
                const color = data.color === undefined ? undefined : normalizeAgentColor(data.color);
                await socket.instanceManager.rename(data.url, displayName);
                if (color !== undefined) {
                    await Settings.set(`agentColor:${data.url ? new URL(data.url).host : ""}`, color, "agent-metadata");
                }

                server.refreshBrowserSocketClients(socket.id);
                await socket.instanceManager.sendAgentList();
                callbackResult({
                    ok: true,
                    msg: "agentRenamedSuccessfully",
                    msgi18n: true,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        socket.on("reauthenticateAgent", async (requestData : unknown, callback : unknown) => {
            try {
                checkLogin(socket);
                if (!requestData || typeof requestData !== "object") {
                    throw new Error("Data must be an object");
                }
                const data = requestData as LooseObject;
                if (typeof data.url !== "string" || typeof data.username !== "string" || typeof data.password !== "string") {
                    throw new Error("Agent URL and credentials are required");
                }

                const manager = socket.instanceManager;
                const existing = await R.findOne("agent", " url = ? ", [ data.url ]) as Agent | null;
                if (!existing) {
                    throw new Error("Agent not found");
                }
                const options = agentConnectionOptions(data.url, data.connectionOptions ?? existing.connection_options);
                if (options.oneWay !== existing.oneWay) {
                    throw new Error("Remove and add the agent to change its connection direction");
                }
                const serialized = JSON.stringify(options);
                await manager.test(data.url, data.username, data.password, true, serialized);
                await manager.updateCredentials(data.url, data.username, data.password, serialized);

                let federated = false;
                try {
                    if (!options.oneWay) {
                        const self = await federationSelfForSocket(socket, server, data.self);
                        await synchronizeAgentMesh(self);
                    }
                    await AgentManager.refreshFromDatabase();
                    await Settings.set(AGENT_MESH_REPAIR_REVISION_KEY, AGENT_MESH_REPAIR_REVISION, "general");
                    federated = true;
                } catch (error) {
                    log.warn("manage-agent-socket-handler", `Agent credentials updated; mesh synchronization is still pending: ${error instanceof Error ? error.message : String(error)}`);
                }

                server.refreshBrowserSocketClients(socket.id);
                await manager.sendAgentList();
                callbackResult({
                    ok: true,
                    federated,
                    msg: options.oneWay ? "agentSso.updated" : federated ? "agentReauthenticatedAndFederated" : "agentReauthenticatedMeshPending",
                    msgi18n: true,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // removeAgent
        socket.on("removeAgent", async (requestData : unknown, callback : unknown) => {
            try {
                log.debug("manage-agent-socket-handler", "removeAgent");
                checkLogin(socket);

                if (!requestData || typeof requestData !== "object") {
                    throw new Error("Data must be an object");
                }
                const data = requestData as LooseObject;
                if (typeof data.url !== "string") {
                    throw new Error("URL must be a string");
                }
                let manager = socket.instanceManager;
                const existing = await R.findOne("agent", " url = ? ", [ data.url ]) as Agent | null;
                if (!data.url.startsWith("reverse://") && !existing?.oneWay) {
                    const self = await federationSelfForSocket(socket, server, data.self);
                    await synchronizeAgentMesh(self, meshEndpoint({ url: data.url,
                        username: "removed",
                        password: "removed",
                        displayName: "" }));
                    await Settings.set(AGENT_MESH_REPAIR_REVISION_KEY, AGENT_MESH_REPAIR_REVISION, "general");
                }
                await manager.remove(data.url);
                await AgentManager.refreshFromDatabase();

                server.refreshBrowserSocketClients(socket.id);
                manager.sendAgentList();

                callbackResult({
                    ok: true,
                    msg: "agentRemovedFromFederation",
                    msgi18n: true,
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });
    }

}
