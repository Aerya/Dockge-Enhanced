import { withSecretOperation } from "./secrets/runtime";
import { AsyncLocalStorage } from "node:async_hooks";
import { requireLocalRuntime } from "./hub-mode";

const owners = new Map<string, { token: symbol;
    operation: string;
    startedAt: number }>();

// Only application-owned operation names cross the socket boundary; never paths or arguments.
const methodOperations: Record<string, string> = {
    save: "save",
    deploy: "deploy",
    delete: "delete",
    start: "start",
    stop: "stop",
    setPaused: "pause",
    startScheduled: "scheduled-start",
    stopScheduled: "scheduled-stop",
    recreateScheduled: "scheduled-recreate",
    serviceScheduled: "scheduled-service",
    restart: "restart",
    restartService: "restart",
    recreateServiceInBackground: "recreate",
    executeServiceAction: "service",
    recreate: "recreate",
    recreateInBackground: "recreate",
    down: "down",
    executeGitUpdate: "update",
    executePullAndRecreate: "update",
    buildAndRecreate: "build",
    runContainerInstanceAction: "container",
};
const context = new AsyncLocalStorage<ReadonlyMap<string, symbol>>();
const draining = new Map<string, number>();
const pending = new Map<string, Set<string>>();
const recovery = new AsyncLocalStorage<string>();

export function hasActiveStackMutations(): boolean {
    return owners.size > 0 || pending.size > 0;
}

/** Durable operations register here before listeners/watchers start. */
export function registerPendingRollout(project: string, id: string): void {
    const entries = pending.get(project) ?? new Set<string>();
    entries.add(id);
    pending.set(project, entries);
}

export function releasePendingRollout(project: string, id: string): void {
    const entries = pending.get(project);
    entries?.delete(id);
    if (!entries?.size) {
        pending.delete(project);
    }
}

export function hasPendingRollout(project: string): boolean {
    return !!pending.get(project)?.size;
}

export function withRolloutRecovery<T>(project: string, action: () => Promise<T>): Promise<T> {
    return recovery.run(project, () => withStackMutation(project, action, "recovery"));
}

/** Synchronous reservation, reentrant only within the owning async operation. */
export async function withStackMutation<T>(project: string, action: () => Promise<T>, operation = "other"): Promise<T> {
    const current = context.getStore();
    const owner = owners.get(project);
    if (owner) {
        if (current?.get(project) === owner.token) {
            return action();
        }
        const seconds = Math.max(0, Math.floor((performance.now() - owner.startedAt) / 1000));
        throw new Error(`Another operation is active on this stack; retry when it finishes (operation: ${owner.operation}; elapsed: ${seconds}s)`);
    }
    if (hasPendingRollout(project) && recovery.getStore() !== project) {
        throw new Error("Rolling update pending: waiting for connections or automatic recovery");
    }
    const token = Symbol(project);
    owners.set(project, { token,
        operation,
        startedAt: performance.now() });
    const next = new Map(current);
    next.set(project, token);
    try {
        return await context.run(next, () => withSecretOperation(action));
    } finally {
        if (owners.get(project)?.token === token) {
            owners.delete(project);
        }
    }
}

export function stackMutation<This extends { operationProject: string }, Args extends unknown[], Result>(
    method: (this: This, ...args: Args) => Promise<Result>,
    _context: ClassMethodDecoratorContext<This, (this: This, ...args: Args) => Promise<Result>>,
): (this: This, ...args: Args) => Promise<Result> {
    return function (...args: Args): Promise<Result> {
        requireLocalRuntime();
        let operation = methodOperations[String(_context.name)] ?? "other";
        if (_context.name === "executeServiceAction" && [ "start", "stop", "restart", "update", "recreate", "pull-recreate" ].includes(String(args[2]))) {
            operation = args[2] === "pull-recreate" ? "update" : String(args[2]);
        }
        return withStackMutation(this.operationProject, () => method.apply(this, args), operation);
    };
}

/** Only intentionally drained old replicas are exempt from automatic healing. */
export function markRolloutDraining(ids: string[]): () => void {
    ids.forEach(id => draining.set(id, (draining.get(id) ?? 0) + 1));
    let released = false;
    return () => {
        if (released) {
            return;
        }
        released = true;
        for (const id of ids) {
            const count = (draining.get(id) ?? 1) - 1;
            if (count > 0) {
                draining.set(id, count);
            } else {
                draining.delete(id);
            }
        }
    };
}

export function isRolloutDraining(id: string): boolean {
    return draining.has(id);
}
