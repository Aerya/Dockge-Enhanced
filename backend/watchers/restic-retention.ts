import type { ResticSnapshot, BackupSettings } from "./backup-manager";

// Explicit, one-off consolidation only. Never infer ownership from paths or tags.
export function planSnapshotCleanup(snapshots: ResticSnapshot[], current: string, legacy: unknown,
    retention: BackupSettings["retention"]) {
    if (!Array.isArray(legacy) || legacy.length > 500 ||
        legacy.some(host => typeof host !== "string" || !/^[a-f0-9]{12}$/.test(host))) {
        throw new Error("Invalid legacy hosts");
    }
    const hosts = new Set([ current, ...legacy ]);
    const owned = snapshots.filter(s => (hosts.has(s.hostname) || (s.hostname === `${current}-self-update` && s.tags?.includes("self-update"))) && s.tags?.includes("dockge-enhanced"));
    if (owned.some(s => !/^[a-f0-9]{64}$/.test(s.id) || !Number.isFinite(Date.parse(s.time)))) {
        throw new Error("Invalid snapshot metadata");
    }
    owned.sort((a, b) => Date.parse(b.time) - Date.parse(a.time) || a.id.localeCompare(b.id));
    const updates = owned.filter(s => s.tags!.includes("self-update"));
    const regular = owned.filter(s => !s.tags!.includes("self-update"));
    const scheduled = regular.filter(s => s.tags!.includes("scheduled"));
    if (!scheduled.some(s => s.hostname === current)) {
        throw new Error("A scheduled snapshot from this installation is required");
    }
    const { keepLast, keepDaily, keepWeekly, keepMonthly } = retention;
    if (![ keepLast, keepDaily, keepWeekly, keepMonthly ].every(n => Number.isSafeInteger(n) && n >= 0) || keepLast < 1) {
        throw new Error("Invalid retention policy");
    }
    const keep = new Set([ ...updates.slice(0, 2), ...scheduled.slice(0, keepLast) ]);
    const days = new Set<string>();
    const weeks = new Set<string>();
    const months = new Set<string>();
    for (const snapshot of scheduled) {
        const date = new Date(snapshot.time);
        const day = date.toISOString().slice(0, 10);
        date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
        const week = date.toISOString().slice(0, 10);
        const month = day.slice(0, 7);
        if ((!days.has(day) && days.size < keepDaily) ||
            (!weeks.has(week) && weeks.size < keepWeekly) ||
            (!months.has(month) && months.size < keepMonthly)) {
            keep.add(snapshot);
        }
        days.add(day);
        weeks.add(week);
        months.add(month);
    }
    // Leave unclassified snapshots untouched.
    return owned.filter(s => !keep.has(s) &&
        s.tags!.some(tag => [ "scheduled", "manual", "on-save", "self-update" ].includes(tag))).map(s => s.id);
}
