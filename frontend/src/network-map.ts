import type { ConnectionGroup, ConnectionRow, ConnectionSnapshot } from "../../common/network-map";
export type DisplayConnection = ConnectionRow & { group: ConnectionGroup;
    key: string;
    endpoint?: string;
    instanceLabel?: string };
export function stackLabel(group: ConnectionGroup): string {
    return [ ...new Set(group.containers.map(c => c.stack || c.name)) ].sort().join(" + ");
}
export interface ConnectionSource {
    endpoint: string;
    label: string;
    snapshot: ConnectionSnapshot;
    containers: Array<{ stack: string }>;
    filterActive: boolean;
}
/** Namespace identities by endpoint; equal container/namespace IDs on different hosts are unrelated. */
export function combinedConnectionGroups(sources: ConnectionSource[]) {
    return sources.flatMap(source => {
        const stacks = new Set(source.containers.map(c => c.stack));
        return source.snapshot.groups.filter(group => !source.filterActive || group.containers.some(c => stacks.has(c.stack))).map(group => ({
            ...group,
            key: JSON.stringify([ source.endpoint, group.key ]),
            endpoint: source.endpoint,
            instanceLabel: source.label,
        }));
    });
}
export function combinedConnectionRows(sources: ConnectionSource[]): DisplayConnection[] {
    return combinedConnectionGroups(sources).flatMap(group => group.connections.map(row => ({ ...row,
        group,
        endpoint: group.endpoint,
        instanceLabel: group.instanceLabel,
        key: JSON.stringify([ group.key, row.protocol, row.localAddress, row.localPort, row.remoteAddress, row.remotePort ]) })));
}
export function connectionLabel(row: DisplayConnection): string {
    return [ row.instanceLabel, stackLabel(row.group) ].filter(Boolean).join(" · ");
}
export function groupConnections(rows: DisplayConnection[]) {
    const buckets = new Map<string, { key: string;
        label: string;
        rows: DisplayConnection[];
        countries: Set<string> }>();
    for (const row of rows) {
        const label = connectionLabel(row);
        const key = JSON.stringify([ row.endpoint || "", stackLabel(row.group) ]);
        const bucket = buckets.get(key) || { key,
            label,
            rows: [],
            countries: new Set<string>() };
        bucket.rows.push(row);
        if (row.geo?.country) {
            bucket.countries.add(row.geo.country);
        }
        buckets.set(key, bucket);
    }
    return [ ...buckets.values() ].sort((a, b) => a.key.localeCompare(b.key));
}
export function connectionPoints(rows: DisplayConnection[], byCountry: boolean) {
    const points = new Map<string, { key: string;
        x: number;
        y: number;
        count: number;
        country: string;
        city: string;
        stacks: Map<string, number> }>();
    for (const row of rows) {
        const geo = row.geo;
        if (!geo || typeof geo.latitude !== "number" || typeof geo.longitude !== "number" || !Number.isFinite(geo.latitude) || !Number.isFinite(geo.longitude)) {
            continue;
        }
        const key = byCountry && geo.country ? geo.country : `${geo.longitude.toFixed(1)}|${geo.latitude.toFixed(1)}`;
        const point = points.get(key) || { key,
            x: 0,
            y: 0,
            count: 0,
            country: geo.country,
            city: byCountry ? "" : geo.city,
            stacks: new Map<string, number>() };
        point.x += geo.longitude + 180;
        point.y += 90 - geo.latitude;
        point.count++;
        const stack = connectionLabel(row);
        point.stacks.set(stack, (point.stacks.get(stack) || 0) + 1);
        points.set(key, point);
    }
    return [ ...points.values() ].map(point => ({ ...point,
        x: point.x / point.count,
        y: point.y / point.count,
        stacks: [ ...point.stacks ].sort((a, b) => b[1] - a[1]) }));
}
export function zoomMap(view: { x: number;
    y: number;
    zoom: number }, factor: number, anchor = { x: 0.5,
    y: 0.5 }) {
    const zoom = Math.max(1, Math.min(24, view.zoom * factor));
    const x = view.x + 360 / view.zoom * anchor.x - 360 / zoom * anchor.x;
    const y = view.y + 180 / view.zoom * anchor.y - 180 / zoom * anchor.y;
    return { zoom,
        x: Math.max(0, Math.min(360 - 360 / zoom, x)),
        y: Math.max(0, Math.min(180 - 180 / zoom, y)) };
}
