import path from "node:path";
import { mapConfigured } from "./network-map-transport";
import type { DockgeServer } from "./dockge-server";
import type { ConnectionSnapshot } from "../common/network-map";
import { topologyStackNames } from "./docker-topology";
import { collectConnectionInventory } from "./network-map-inventory";
import { collectConnections } from "./network-connections";
import { NetworkMapManager } from "./network-map-manager";
const managers = new WeakMap<DockgeServer, NetworkMapManager>();
export function networkMapFor(server: DockgeServer): NetworkMapManager {
    let manager = managers.get(server);
    if (!manager) {
        manager = new NetworkMapManager(path.join(server.config.dataDir, "network-map-state.json"), () => mapConfigured(server.config.dataDir), async include => {
            const { snapshot, inspector } = await collectConnectionInventory(await topologyStackNames(server));
            const result = await collectConnections(snapshot, include, inspector, server.config.dataDir);
            if (!result.snapshot) {
                throw new Error("Network map collector unavailable");
            }
            return result.snapshot as ConnectionSnapshot;
        });
        managers.set(server, manager);
    }
    return manager;
}
