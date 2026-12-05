export interface ConnectionRow {
    protocol: string;
    family: number;
    localAddress: string;
    localPort: number;
    remoteAddress: string;
    remotePort: number;
    state: string;
    scope: string;
    firstSeen: number;
    lastSeen: number;
    observations?: number;
    geo: { country: string;
        city: string;
        latitude: number | null;
        longitude: number | null } | null;
}
export interface ConnectionGroup {
    key: string;
    containers: Array<{ id: string;
        name: string;
        stack: string;
        service: string }>;
    gluetun: boolean;
    status: string;
    partial: boolean;
    connections: ConnectionRow[];
}
export interface ConnectionSnapshot {
    capturedAt: number;
    groups: ConnectionGroup[];
    unavailable: string[];
    geoAvailable: boolean;
    mode: string;
    samplingSeconds: number;
    historySeconds: number;
}
export interface NetworkMapSettings { enabled: boolean;
    includeGluetun: boolean }
export function connectionKey(group: ConnectionGroup, row: ConnectionRow): string {
    return [ group.key, ...group.containers.map(c => c.id).sort(), row.protocol, row.localAddress, row.localPort, row.remoteAddress, row.remotePort ].join("|");
}
