import { randomUUID } from "node:crypto";
import { readFile, mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { resolveDataDir } from "../data-dir";
import { docker, type Docker, FALCO } from "./tools";

interface Host {
    OSType: string;
    OperatingSystem: string;
    Architecture: string;
    KernelVersion: string;
    SecurityOptions?: string[];
}
export function unsupported(host: Host) {
    if (/synology|diskstation|\bdsm\b/i.test(host.OperatingSystem + " " + host.KernelVersion)) {
        return "synology";
    }
    const version = /^(\d+)\.(\d+)/.exec(host.KernelVersion);
    if (host.OSType !== "linux" || ![ "amd64", "arm64", "x86_64", "aarch64" ].includes(host.Architecture)
        || !version || Number(version[1]) < 5 || Number(version[1]) === 5 && Number(version[2]) < 8
        || host.SecurityOptions?.some(s => s.includes("rootless"))) {
        return "kernel";
    }
    return "";
}
const rules = [ "New Executable", "Download", "Shell", "Credentials", "Cron", "Outbound" ];
export function parseEvent(line: string) {
    try {
        const data = JSON.parse(line);
        const f = data.output_fields;
        if (!rules.some(rule => data.rule === "Dockge " + rule) || ![ "Critical", "Warning" ].includes(data.priority)
            || !Number.isFinite(Date.parse(data.time)) || !/^[a-f0-9]{12,64}$/.test(f["container.id"])) {
            return;
        }
        const safe = (value: unknown) => String(value ?? "").replace(/[^a-zA-Z0-9_.:+-]/g, "").slice(0, 48);
        return { time: String(data.time).slice(0, 40),
            rule: String(data.rule).slice(7).replace(" ", ""),
            priority: String(data.priority),
            container: String(f["container.id"]),
            process: safe(f["proc.name"]),
            parent: safe(f["proc.pname"]),
            remote: safe(f["fd.rip"]) };
    } catch {
        return;
    }
}
type Event = NonNullable<ReturnType<typeof parseEvent>>;
const owner = "io.dockge.security.owner";
const file = fileURLToPath(new URL("./falco-rules.yaml", import.meta.url));

export class FalcoSensor {
    private ref?: { id: string;
        token: string };

    private events: Event[] = [];
    private state = "off";
    private reason = "checking";
    private busy = false;
    private ready?: Promise<void>;
    private lastAlert = 0;
    private timer?: ReturnType<typeof setInterval>;
    private notify?: (event: Event) => void;

    constructor(private dir = join(resolveDataDir(), "security"), private command: Docker = docker) {}

    async probe() {
        if (this.busy) {
            throw new Error("Sensor busy");
        }
        this.busy = true;
        try {
            return await this.checkHost(true);
        } finally {
            this.busy = false;
        }
    }

    private async checkHost(features = false) {
        try {
            const info = JSON.parse(await this.command([ "info", "--format", "{{json .}}" ]));
            const reason = unsupported(info);
            if (!reason && features) {
                // Check the daemon host, even if Dockge itself sees a different /sys.
                const check = await this.command([ "run", "--rm", "--network", "none", "--read-only", "--user", "65534:65534", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
                    "--mount", "type=bind,src=/etc,dst=/host/etc,readonly", FALCO, "sh", "-c",
                    "if test -e /host/etc/synoinfo.conf || test -L /host/etc/synoinfo.conf; then echo synology; elif ! test -r /sys/kernel/btf/vmlinux; then echo btf; else echo ok; fi" ], 300_000);
                this.reason = check.trim() === "ok" ? "" : check.trim() === "synology" ? "synology" : "btf";
            } else {
                this.reason = reason;
            }
        } catch {
            this.reason = "unavailable";
        }
        return this.reason;
    }

    start(notify: (event: Event) => void) {
        this.notify = notify;
        this.ready ??= this.init();
        return this.ready;
    }

    private async init() {
        await this.checkHost();
        try {
            const saved = JSON.parse(await readFile(join(this.dir, "falco.json"), "utf8"));
            if (saved.id && /^[a-f0-9]{64}$/.test(saved.id) && /^[a-f0-9-]{36}$/.test(saved.token)) {
                this.ref = saved;
            }
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
                this.state = "error";
            }
        }
        if (this.ref) {
            await this.tick();
        }
        this.timer = setInterval(() => void this.tick(), 5000);
        this.timer.unref();
    }

    private async persist() {
        await mkdir(this.dir, { recursive: true,
            mode: 0o700 });
        const path = join(this.dir, "falco.json");
        await writeFile(path + ".tmp", JSON.stringify(this.ref ?? {}), { mode: 0o600 });
        await rename(path + ".tmp", path);
    }

    status() {
        return { state: this.state,
            reason: this.reason,
            events: this.events,
            managed: !!this.ref };
    }

    private async inspect() {
        if (!this.ref) {
            throw new Error("Missing sensor");
        }
        const info = JSON.parse(await this.command([ "container", "inspect", "--format", "{{json .}}", this.ref.id ]));
        if (info.Id !== this.ref.id || info.Config.Labels?.[owner] !== this.ref.token || info.Config.Image !== FALCO) {
            throw new Error("Unmanaged sensor");
        }
        return info.State.Running === true;
    }

    private async tick() {
        if (this.busy || !this.ref) {
            return;
        }
        this.busy = true;
        try {
            if (!await this.inspect()) {
                throw new Error("Sensor stopped");
            }
            const text = await this.command([ "logs", "--tail", "300", "--since", "60s", this.ref.id ]);
            const seen = new Set(this.events.map(e => e.time));
            for (const line of text.split("\n")) {
                const event = parseEvent(line);
                if (!event || seen.has(event.time)) {
                    continue;
                }
                this.events.unshift(event);
                this.events.length = Math.min(300, this.events.length);
                if (Date.now() - this.lastAlert > 60_000) {
                    this.lastAlert = Date.now();
                    this.notify?.(event);
                }
            }
            this.state = "on";
        } catch {
            this.state = "error";
        } finally {
            this.busy = false;
        }
    }

    async toggle(enabled: boolean) {
        await this.ready;
        if (this.busy || enabled === !!this.ref) {
            throw new Error("Sensor busy");
        }
        this.busy = true;
        try {
            if (!enabled && this.ref) {
                try {
                    await this.inspect();
                    await this.command([ "rm", "-f", this.ref.id ]);
                } catch {
                    // A missing managed sensor can be forgotten. Never remove by name.
                    if ((await this.command([ "ps", "-aq", "--no-trunc", "--filter", "id=" + this.ref.id ])).trim()) {
                        throw new Error("Sensor mismatch");
                    }
                }
                this.ref = undefined;
                await this.persist();
                this.state = "off";
                await this.checkHost();
                return;
            }
            if (await this.checkHost(true)) {
                this.state = "off";
                throw new Error("Unsupported host");
            }
            this.state = "starting";
            const token = randomUUID();
            const profile = (await readFile(file)).toString("base64");
            const id = (await this.command([ "create", "--name", "dockge-falco-" + token, "--label", owner + "=" + token, "--label", "io.dockge.security=helper",
                "--network", "none", "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,size=32m", "--cap-drop", "ALL",
                "--cap-add", "BPF", "--cap-add", "PERFMON", "--cap-add", "SYS_RESOURCE", "--cap-add", "SYS_PTRACE", "--security-opt", "no-new-privileges",
                "--mount", "type=bind,src=/proc,dst=/host/proc,readonly", "--mount", "type=bind,src=/sys/kernel/tracing,dst=/sys/kernel/tracing,readonly",
                "--log-driver", "json-file", "--log-opt", "max-size=2m", "--log-opt", "max-file=2", "--memory", "1g",
                "--env", "DOCKGE_PROFILE=" + profile, FALCO, "sh", "-ec", "printf \"%s\" \"$DOCKGE_PROFILE\" | base64 -d > /tmp/dockge.yaml; exec \"$@\"", "sh", "falco", "-r", "/tmp/dockge.yaml", "-o", "engine.kind=modern_ebpf", "-o", "json_output=true",
                "-o", "webserver.enabled=false", "-o", "log_syslog=false", "-o", "watch_config_files=false" ])).trim();
            if (!/^[a-f0-9]{64}$/.test(id)) {
                throw new Error("Invalid sensor id");
            }
            this.ref = { id,
                token };
            try {
                await this.persist();
                await this.command([ "start", id ]);
                await sleep(3500);
                if (!await this.inspect()) {
                    throw new Error("Falco start failed");
                }
                await this.command([ "update", "--restart", "unless-stopped", id ]);
                this.state = "on";
            } catch {
                await this.command([ "rm", "-f", id ]);
                this.ref = undefined;
                await this.persist();
                throw new Error("Falco not available");
            }
        } catch {
            if (!this.reason) {
                this.state = "error";
            }
            throw new Error("Falco operation failed");
        } finally {
            this.busy = false;
        }
    }
}
export const falco = new FalcoSensor();
