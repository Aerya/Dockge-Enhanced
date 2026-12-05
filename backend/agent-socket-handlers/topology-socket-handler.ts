import { AgentSocketHandler } from "../agent-socket-handler";
import type { DockgeServer } from "../dockge-server";
import type { DockgeSocket } from "../util-server";
import { AgentSocket } from "../../common/agent-socket";
import { authorizeServiceLinks } from "../socket-handlers/service-links-socket-handler";
import { collectTopology, topologyStackNames, TopologyCache } from "../docker-topology";
import { Settings } from "../settings";
import { validateServiceLinks } from "../../common/service-links";
import { TopologyObservation } from "../topology-observation";
import { collectConnections } from "../network-connections";
export class TopologySocketHandler extends AgentSocketHandler {
    private observation = new TopologyObservation();
    private cache?: TopologyCache;
    create(socket: DockgeSocket, server: DockgeServer, agent: AgentSocket) {
        this.cache ??= new TopologyCache(async () => {
            const snapshot = await collectTopology(await topologyStackNames(server));
            snapshot.primaryHostname = await Settings.get("primaryHostname") || "";
            snapshot.portLinkIp = await Settings.get("portLinkIp") || "";
            snapshot.portLinkAddressMode = await Settings.get("portLinkAddressMode") === "ip" ? "ip" : "hostname";
            const links = await Settings.get("serviceLinks");
            try {
                snapshot.webLinks = links ? validateServiceLinks(links).links.filter(link => link.enabled).map(({ name, url }) => ({ name,
                    url })) : [];
            } catch {
                snapshot.webLinks = [];
            }
            return snapshot;
        });
        agent.on("topology:connections", async (options: unknown, callback) => {
            if (typeof callback !== "function") {
                return;
            }
            try {
                await authorizeServiceLinks(socket);
                const result = await collectConnections(await this.cache!.get(), typeof options === "object" && options !== null && "includeGluetun" in options && options.includeGluetun === true);
                await authorizeServiceLinks(socket);
                callback({ ok: true,
                    ...result });
            } catch {
                callback({ ok: false,
                    msg: "networkMap.unavailable" });
            }
        });
        agent.on("topology:observe", async (callback) => {
            if (typeof callback !== "function") {
                return;
            }
            try {
                await authorizeServiceLinks(socket);
                const observation = await this.observation.get(await this.cache!.get());
                await authorizeServiceLinks(socket);
                callback({ ok: true,
                    observation });
            } catch {
                callback({ ok: false,
                    msg: "topology.unavailable" });
            }
        });
        agent.on("topology:get", async (callback) => {
            if (typeof callback !== "function") {
                return;
            }
            try {
                await authorizeServiceLinks(socket);
                const snapshot = await this.cache!.get();
                await authorizeServiceLinks(socket);
                callback({ ok: true,
                    snapshot });
            } catch {
                callback({ ok: false,
                    msg: "topology.unavailable" });
            }
        });
    }
}
