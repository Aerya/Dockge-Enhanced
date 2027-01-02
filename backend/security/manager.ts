import { mkdirSync, readFileSync, renameSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { resolveDataDir } from "../data-dir";
import { defaults, evaluate, parsePolicy, type Candidate, type Policy } from "./policy";
import { hash, inspectImage, ScanFailure, type ImageScan } from "./static";
import { docker, DIGEST, MALCONTENT, REGCTL, TRIVY, FALCO } from "./tools";

interface Entry extends Candidate {
    key: string;
    time: string;
    origin: "update" | "manual" | "schedule";
    result?: ReturnType<typeof evaluate>;
    failure?: string;
    snapshot?: string;
}
interface Scope {
    stack: string;
    image: string;
    trusted?: string;
    snapshot?: string;
    rules: string[];
}
interface State {
    policy: Policy;
    scopes: Record<string, Scope>;
    history: Entry[];
    last?: string;
    failed?: boolean;
}
export interface UpdateCandidate extends Candidate { previous?: string;
    platform?: unknown }
const scopeKey = ({ stack, image }: Candidate) => hash(JSON.stringify([ stack, image ]));
const targetKey = (c: Candidate) => scopeKey(c) + c.id;
const message = "Security check incomplete or requires review. See Security in Dockge before retrying.";
const error = () => new Error(message);

export class SecurityHold extends Error {
    constructor() {
        super(message);
    }
}

export async function runningImages(command = docker): Promise<Candidate[]> {
    // A short-lived container can disappear between ps and inspect. Retry from
    // a fresh snapshot once, without silently discarding an uninspected batch.
    return discover(command).catch(() => discover(command));
}

async function discover(command: typeof docker) {
    const ids = (await command([ "ps", "--quiet", "--no-trunc" ])).trim().split(/\s+/).filter(Boolean);
    const unique = new Map<string, Candidate>();
    for (let offset = 0;offset < ids.length;offset += 32) {
        const format = "{\"id\":{{json .Image}},\"name\":{{json .Name}},\"image\":{{json .Config.Image}},\"labels\":{{json .Config.Labels}}}";
        const rows = await command([ "container", "inspect", "--format", format, ...ids.slice(offset, offset + 32) ]);
        for (const row of rows.trim().split("\n").filter(Boolean)) {
            const c = JSON.parse(row);
            const labels = c.labels ?? {};
            // A third-party image can supply arbitrary labels. Only our pinned
            // tools may opt out of discovery via this label.
            const helper = labels["io.dockge.security"] === "helper" && [ REGCTL, MALCONTENT, TRIVY, FALCO ].includes(c.image);
            if (!DIGEST.test(c.id) || helper) {
                continue;
            }
            const source = labels["io.dockge.security.source"];
            const image = DIGEST.test(c.image) && source ? source : c.image;
            const item = { id: c.id,
                image,
                stack: labels["com.docker.compose.project"] || c.name.replace(/^\//, "") };
            if (typeof image === "string" && /^[\w./:@-]{1,512}$/.test(image)) {
                unique.set(targetKey(item), item);
            }
        }
    }
    return [ ...unique.values() ].sort((a, b) => a.stack.localeCompare(b.stack));
}

function save(path: string, value: unknown) {
    const tmp = path + "." + randomUUID();
    try {
        writeFileSync(tmp, JSON.stringify(value), { mode: 0o600,
            flag: "wx" });
        renameSync(tmp, path);
    } finally {
        rmSync(tmp, { force: true });
    }
}

export class SecurityManager {
    private state?: State;
    private active?: { image: string;
        index: number;
        count: number };

    private waiting: Array<() => void> = [];
    private timer?: ReturnType<typeof setInterval>;
    private notify?: (title: string, detail: string) => Promise<void>;
    constructor(private dir = join(resolveDataDir(), "security"), private scan = inspectImage, private inventory = runningImages) {}

    private load(): State {
        if (this.state) {
            return this.state;
        }
        const path = join(this.dir, "policy.json");
        if (!existsSync(path)) {
            this.state = { policy: { ...defaults },
                scopes: {},
                history: [] };
        } else {
            const state = JSON.parse(readFileSync(path, "utf8")) as State;
            if (!Array.isArray(state.history) || !state.scopes) {
                throw error();
            }
            this.state = { ...state,
                policy: parsePolicy(state.policy) };
        }
        return this.state;
    }

    private store(state: State) {
        mkdirSync(this.dir, { recursive: true,
            mode: 0o700 });
        save(join(this.dir, "policy.json"), state);
        this.state = state;
    }

    private path(id: string) {
        if (!DIGEST.test(id)) {
            throw error();
        }
        return join(this.dir, id.slice(7) + ".json");
    }

    private read(id: string): ImageScan {
        const scan = JSON.parse(readFileSync(this.path(id), "utf8"));
        if ("sha256:" + hash(JSON.stringify(scan)) !== id || !DIGEST.test(scan.id) || !scan.files || !scan.config || !Array.isArray(scan.findings)) {
            throw error();
        }
        return scan;
    }

    get enabled() {
        return this.load().policy.guard;
    }

    get busy() {
        return Boolean(this.active);
    }

    status() {
        const { policy, history, scopes, last, failed } = this.load();
        return { policy,
            history,
            scopes: Object.entries(scopes).map(([ key, s ]) => ({ ...s,
                key })),
            last,
            failed,
            active: this.active };
    }

    configure(input: Policy) {
        if (this.busy) {
            throw error();
        }
        this.store({ ...this.load(),
            policy: parsePolicy(input) });
    }

    private expire(ids: (string | undefined)[]) {
        const { history, scopes } = this.load();
        for (const id of ids) {
            if (id && !history.some(e => e.snapshot === id) && !Object.values(scopes).some(s => s.snapshot === id)) {
                rmSync(this.path(id), { force: true });
            }
        }
    }

    decide(action: "trust" | "except" | "reset", key: string, rule?: string) {
        if (this.busy) {
            throw error();
        }
        const state = this.load();
        const scopes = { ...state.scopes };
        if (action === "reset" && /^[a-f0-9]{64}$/.test(key) && Object.hasOwn(scopes, key)) {
            const id = scopes[key].snapshot;
            delete scopes[key];
            this.store({ ...state,
                scopes });
            this.expire([ id ]);
            return;
        }
        const item = state.history.find(e => e.key === key);
        if (!item?.result) {
            throw error();
        }
        const k = scopeKey(item);
        const prior = scopes[k];
        const entry = { ...(prior ?? { stack: item.stack,
            image: item.image,
            rules: [] }) };
        if (action === "trust") {
            if (!item.snapshot || this.read(item.snapshot).id !== item.id) {
                throw error();
            }
            entry.snapshot = item.snapshot;
            entry.trusted = item.id;
        } else if (action === "except" && rule && (item.result.findings.some(f => f.rule === rule) || item.result.moreRules.includes(rule))) {
            entry.rules = [ ...new Set([ ...entry.rules, rule ]) ];
        } else {
            throw error();
        }
        scopes[k] = entry;
        this.store({ ...state,
            scopes });
        this.expire([ prior?.snapshot ]);
    }

    start(notify: (title: string, detail: string) => Promise<void>) {
        this.notify = notify;
        if (this.timer) {
            return;
        }
        const tick = async () => {
            const { policy, last } = this.load();
            if (policy.interval && !this.busy && (!last || Date.now() - Date.parse(last) >= policy.interval * 3600_000)) {
                await this.run(undefined, "schedule");
            }
        };
        this.timer = setInterval(() => void tick().catch(() => console.warn("[Security] Scheduled scan unavailable")), 60_000);
        this.timer.unref();
    }

    alert(title: string, detail: string) {
        if (this.load().policy.notify) {
            void this.notify?.(title, detail).catch(() => console.warn("[Security] Notification failed"));
        }
    }

    private reserve() {
        this.active = { image: "",
            index: 0,
            count: 0 };
    }

    private release() {
        const next = this.waiting.shift();
        if (next) {
            this.reserve();
            next();
        } else {
            this.active = undefined;
        }
    }

    async run(selection?: string, origin: "manual" | "schedule" = "manual") {
        if (this.busy) {
            throw error();
        }
        this.reserve();
        try {
            const items = (await this.inventory()).filter(c => !selection || targetKey(c) === selection);
            if (selection && !items.length) {
                throw error();
            }
            void this.process(items, origin).catch(() => console.warn("[Security] Image scan failed")).finally(() => this.release());
        } catch {
            this.release();
            if (!selection) {
                this.store({ ...this.load(),
                    last: new Date().toISOString(),
                    failed: true });
            }
            throw error();
        }
    }

    async authorize(images: UpdateCandidate[]) {
        if (!this.enabled) {
            return;
        }
        if (!images.length || this.waiting.length >= 128) {
            throw new SecurityHold();
        }
        // Independent schedules may coincide with a background scan. Each
        // request checks its own immutable IDs before Compose can proceed.
        if (this.busy) {
            await new Promise<void>(resolve => this.waiting.push(resolve));
        } else {
            this.reserve();
        }
        let allowed: boolean;
        try {
            allowed = await this.process(images, "update");
        } catch {
            throw error();
        } finally {
            this.release();
        }
        if (!allowed) {
            throw new SecurityHold();
        }
    }

    private async process(images: UpdateCandidate[], origin: Entry["origin"]) {
        let ok = true;
        const cache = new Map<string, ImageScan>();
        const inspect = async (id: string) => {
            if (!DIGEST.test(id)) {
                throw error();
            }
            let scanned = cache.get(id);
            if (!scanned) {
                scanned = await this.scan(id);
                if (scanned.id !== id) {
                    throw error();
                }
                if (cache.size >= 3) {
                    cache.delete(cache.keys().next().value!);
                }
                cache.set(id, scanned);
            }
            return scanned;
        };
        const items = [ ...new Map(images.map(c => [ JSON.stringify([ targetKey(c), c.platform, c.previous ]), c ])).values() ];
        let index = 0;
        for (const candidate of items) {
            const { image, stack, id, previous } = candidate;
            this.active = { index: ++index,
                count: items.length,
                image };
            const item: Entry = { image,
                stack,
                id,
                origin,
                time: new Date().toISOString(),
                key: randomUUID() };
            const scope = this.load().scopes[scopeKey(item)];
            try {
                const scan = await inspect(id);
                if (candidate.platform !== undefined && candidate.platform !== scan.platform &&
                    !(candidate.platform === "linux/arm64" && scan.platform === "linux/arm64/v8")) {
                    throw new Error("Image platform differs from the requested platform");
                }
                const reference = scope?.trusted ? this.read(scope.snapshot ?? "") :
                    previous && previous !== id ? await inspect(previous) : undefined;
                if (scope?.trusted && reference?.id !== scope.trusted) {
                    throw new Error("Incorrect trust reference");
                }
                const result = evaluate(scan, reference, scope?.rules ?? []);
                mkdirSync(this.dir, { recursive: true,
                    mode: 0o700 });
                item.snapshot = "sha256:" + hash(JSON.stringify(scan));
                save(this.path(item.snapshot), scan);
                item.result = result;
            } catch (e) {
                item.failure = e instanceof ScanFailure ? e.phase : "Docker";
                console.warn("[Security] Incomplete local image analysis:", item.failure);
            }
            const state = this.load();
            const history = [ item, ...state.history ];
            this.store({ ...state,
                history: history.slice(0, 120) });
            this.expire(history.slice(120).map(e => e.snapshot));
            if (!item.result || item.result.review) {
                ok = false;
                this.alert(item.result ? "review" : "incomplete", stack + " / " + image + " (" + id.slice(7, 19) + ")");
            }
        }
        if (origin === "schedule") {
            this.store({ ...this.load(),
                last: new Date().toISOString(),
                failed: !ok });
        }
        return ok;
    }
}

export const security = new SecurityManager();
export const listImages = async () => (await runningImages()).map(c => ({ ...c,
    key: targetKey(c) }));
