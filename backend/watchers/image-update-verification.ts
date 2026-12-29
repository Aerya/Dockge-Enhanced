/** Verify immutable image IDs and every expected Compose replica, not CLI exit status. */
import { setTimeout as sleep } from "node:timers/promises";
import { recreateTimeoutMs } from "../recreate-timeout";
import { parseResolvedComposeModel, targetedComposeRecreateArgsForTargets } from "../compose-network-namespace";

export type VerificationCommand = (args: string[], timeout: number) => Promise<string>;
export interface ServiceImageTarget {
    service: string;
    image: string;
    imageId: string;
    replicas: number;
}
export class ImageUpdateVerificationError extends Error {
    constructor(message: string, readonly verification: "failed" | "unverified" = "failed") {
        super(message);
    }
}

async function containers(compose: VerificationCommand, docker: VerificationCommand, service: string) {
    try {
        const ids = (await compose([ "ps", "--all", "-q", service ], 15_000)).trim().split(/\s+/).filter(Boolean);
        if (!ids.length) {
            return [];
        }
        const output = await docker([ "container", "inspect", "--format", "{{json .}}", ...ids ], 15_000);
        return output.trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as {
            Id?: string;
            Image?: string;
            State?: { Running?: boolean;
                Status?: string;
                Paused?: boolean;
                Restarting?: boolean;
                StartedAt?: string;
                Health?: { Status?: string } };
            Config?: { Image?: string;
                Labels?: Record<string, string> };
        });
    } catch (error) {
        throw new ImageUpdateVerificationError(`Cannot inspect service ${service}: ${error instanceof Error ? error.message : String(error)}`, "unverified");
    }
}

export async function captureServiceImageTargets(
    compose: VerificationCommand, docker: VerificationCommand, services: string[],
): Promise<ServiceImageTarget[]> {
    if (!services.length) {
        return [];
    }
    const model = parseResolvedComposeModel(await compose([ "config", "--format", "json" ], 30_000));
    const targets: ServiceImageTarget[] = [];
    for (const service of services) {
        const current = await containers(compose, docker, service);
        // Build-only namespace consumers use their existing Compose-generated image reference.
        const image = model.services[service]?.image ?? current[0]?.Config?.Image;
        if (typeof image !== "string" || !image) {
            throw new ImageUpdateVerificationError(`Cannot verify image for service ${service}`, "unverified");
        }
        if (!current.length || current.some(container => !container.State?.Running)) {
            throw new ImageUpdateVerificationError(`Service ${service} has absent or stopped replicas`);
        }
        targets.push({ service,
            image,
            imageId: "",
            replicas: current.length });
    }
    return targets;
}

/** Snapshot the pulled IDs before up; do not let a moving registry tag redefine success. */
export async function resolveServiceImageTargets(targets: ServiceImageTarget[], docker: VerificationCommand): Promise<void> {
    for (const target of targets) {
        try {
            target.imageId = (await docker([ "image", "inspect", "--format", "{{.Id}}", target.image ], 15_000)).trim();
        } catch (error) {
            throw new ImageUpdateVerificationError(`Cannot inspect expected image for ${target.service}: ${error instanceof Error ? error.message : String(error)}`, "unverified");
        }
        if (!/^sha256:[a-f0-9]{64}$/i.test(target.imageId)) {
            throw new ImageUpdateVerificationError(`Cannot resolve expected image for ${target.service}`, "unverified");
        }
    }
}

type Replica = Awaited<ReturnType<typeof containers>>[number];

function active(container: Replica): boolean {
    const state = container.State;
    return !!state?.Running && !state.Paused && !state.Restarting && (!state.Status || state.Status === "running");
}

function matches(container: Replica, target: ServiceImageTarget): boolean {
    return container.Config?.Labels?.["com.docker.compose.service"] === target.service
        && container.Image === target.imageId;
}

async function replicas(target: ServiceImageTarget, compose: VerificationCommand, docker: VerificationCommand) {
    const current = await containers(compose, docker, target.service);
    if (current.length !== target.replicas) {
        throw new ImageUpdateVerificationError(`Service ${target.service}: expected ${target.replicas} replicas, found ${current.length}`);
    }
    return current;
}

export async function verifyServiceImageTargets(
    targets: ServiceImageTarget[], compose: VerificationCommand, docker: VerificationCommand,
    initial = new Map<string, Replica[]>(),
): Promise<void> {
    const deadline = Date.now() + recreateTimeoutMs();
    for (;;) {
        let pending = "";
        for (const target of targets) {
            const current = initial.get(target.service) ?? await replicas(target, compose, docker);
            if (current.some(c => !matches(c, target) || !active(c)
                || (c.State?.Health && ![ "starting", "healthy" ].includes(c.State.Health.Status ?? "")))) {
                throw new ImageUpdateVerificationError(`Service ${target.service}: a replica is stopped, unhealthy or does not run expected image ${target.imageId}`);
            }
            if (current.some(c => c.State?.Health?.Status === "starting")) {
                pending = target.service;
            }
        }
        if (!pending) {
            return;
        }
        if (Date.now() >= deadline) {
            throw new ImageUpdateVerificationError(`Service ${pending}: health check still starting`);
        }
        initial.clear();
        await sleep(1000);
    }
}

/** Only the current update owns a recovery attempt. Never infer intent from an old failed history entry. */
export async function recreateAndVerify(
    targets: ServiceImageTarget[], compose: VerificationCommand, docker: VerificationCommand, allowed: () => boolean,
): Promise<void> {
    const previous = new Map<string, Replica[]>();
    for (const target of targets) {
        const before = await replicas(target, compose, docker);
        if (!before.every(active)) {
            throw new ImageUpdateVerificationError(`Service ${target.service} stopped before recreation`);
        }
        previous.set(target.service, before);
    }
    if (!allowed()) {
        throw new ImageUpdateVerificationError("Recreation cancelled by update policy");
    }
    const timeout = recreateTimeoutMs();
    let failure: Error | undefined;
    try {
        await compose(targetedComposeRecreateArgsForTargets(targets.map(t => t.service)), timeout);
    } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error));
    }

    // Use immutable IDs. A second compose up could replace a healthy sibling or undo a user stop.
    const inspected = new Map<string, Replica[]>();
    let recovered = false;
    for (const target of targets) {
        const before = previous.get(target.service)!;
        const current = await replicas(target, compose, docker);
        inspected.set(target.service, current);
        for (const c of current) {
            if (c.State?.Status !== "created" || c.State.Running !== false || !matches(c, target)
                || !c.Id || !/^[a-f0-9]{64}$/.test(c.Id) || c.State.StartedAt !== "0001-01-01T00:00:00Z"
                || !before.every(old => old.Id && old.Id !== c.Id && old.Config?.Labels?.["com.docker.compose.project"]
                    && old.Config.Labels["com.docker.compose.project"] === c.Config?.Labels?.["com.docker.compose.project"])
                || !allowed()) {
                continue;
            }
            console.warn("[ImageWatcher] Starting a new replica left in Created:", target.service);
            await docker([ "start", c.Id ], timeout);
            recovered = true;
        }
    }
    if (failure && !recovered) {
        throw failure;
    }
    await verifyServiceImageTargets(targets, compose, docker, recovered ? undefined : inspected);
}
