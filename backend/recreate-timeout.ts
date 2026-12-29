/** Per instance, in seconds. Reject malformed or unbounded values. */
export function recreateTimeoutMs(value = process.env.DOCKGE_RECREATE_TIMEOUT_SECONDS): number {
    const seconds = Number(value);
    return value && /^\d+$/.test(value) && seconds >= 30 && seconds <= 1800 ? seconds * 1000 : 300_000;
}
