/** Process-local FIFO for manual updates; automatic updates retain their own locks. */
export class ManualUpdateQueue {
    private tail: Promise<void> = Promise.resolve();
    private keys = new Set<string>();

    async run<T>(key: string, action: (queued: boolean) => Promise<T>, onQueued: () => void): Promise<T> {
        if (this.keys.has(key)) {
            throw new Error("Another operation is active or queued for this update; wait for it to finish");
        }
        if (this.keys.size >= 100) {
            throw new Error("Manual update queue is full; retry later");
        }
        const queued = this.keys.size > 0;
        this.keys.add(key);
        const previous = this.tail;
        let release!: () => void;
        this.tail = new Promise<void>(resolve => {
            release = resolve;
        });
        try {
            if (queued) {
                onQueued();
            }
            await previous;
            return await action(queued);
        } finally {
            // Even a failed notification must not let successors overtake the
            // currently running update or leave the queue permanently blocked.
            await previous;
            this.keys.delete(key);
            release();
        }
    }
}

export const manualUpdateQueue = new ManualUpdateQueue();
