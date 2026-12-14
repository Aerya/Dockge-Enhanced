/** Synchronous admission shared by application workflows and native backup/restore. */
export type ApplicationDataOperation = "update" | "backup" | "restore";
const active = new Map<symbol, ApplicationDataOperation>();

export function tryReserveApplicationData(operation: ApplicationDataOperation): { release(): void } | null {
    // Native backup concurrency remains governed by BackupManager's own settings.
    // Updates are excluded in both directions, including the interval after their final probe.
    if ([ ...active.values() ].some(owner => owner === "update" || operation === "update")) {
        return null;
    }
    const token = Symbol(operation);
    active.set(token, operation);
    return { release: () => {
        active.delete(token);
    } };
}
