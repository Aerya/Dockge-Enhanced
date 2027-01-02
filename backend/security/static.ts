import { createHash } from "node:crypto";
import { chmod, writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { DIGEST, docker, type Docker, REGCTL, MALCONTENT, temporaryTool, withArchive } from "./tools";

export interface Finding {
    sha: string;
    path: string;
    rule: string;
    risk: "HIGH" | "CRITICAL";
}
export interface Inventory {
    config: Record<string, string>;
    files: Record<string, string>;
    root: boolean;
    launchers: string[];
    permissions: Record<string, string>;
}
export interface ImageScan extends Inventory {
    id: string;
    platform: string;
    findings: Finding[];
}
export const hash = (value: string) => createHash("sha256").update(value).digest("hex");

const fields = [ "Entrypoint", "Cmd", "User", "Healthcheck", "WorkingDir", "Env" ];
const script = /(?:\.(?:sh|bash|zsh|pl|py|rb|ps1|php|js|mjs|cjs)|\/(?:entrypoint|start|run|init))$/i;
const startup = /(?:entrypoint|^\/(?:etc\/(?:init\.d|cron|services\.d)|docker-entrypoint\.d|usr\/local\/bin)|^\/[^/]+\.sh$)/i;
const cleaned = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "?").slice(-240);

const layerItem = /^\+ (\S+ \d+\/\d+)\s+(\d+) (.+?)(?:\s+sha256:([a-f0-9]{64}))?\s*$/;

// Compare each layer with an empty tar. regctl hashes file bytes without extracting
// attacker-selected filenames onto the host. A whiteout hides only lower layers.
export function inventory(config: Record<string, unknown>, report: string): Inventory {
    const files = new Map<string, string>();
    const permissions = new Map<string, string>();
    const workingDir = typeof config.WorkingDir === "string" ? config.WorkingDir : "/";
    const searchPath = Array.isArray(config.Env) && config.Env.find(v => typeof v === "string" && v.startsWith("PATH="));
    if (workingDir.length > 4096 || searchPath && searchPath.length > 16_384) {
        throw new Error("Oversized startup path");
    }
    const search = (searchPath || "PATH=/usr/local/bin:/usr/bin:/bin").slice(5).split(":", 257);
    const args = [ config.Entrypoint, config.Cmd ].flatMap(v => Array.isArray(v) ? v : []);
    if (search.length > 256 || args.length > 1024 || search.length * args.length > 8192) {
        throw new Error("Oversized launcher search");
    }
    const tracked = new Set<string>([ "/etc/passwd", "/etc/group" ]);
    for (const arg of args) {
        if (typeof arg !== "string" || !arg || arg.startsWith("-") || arg.length > 4096) {
            continue;
        }
        tracked.add(posix.resolve("/", workingDir, arg));
        if (!arg.includes("/")) {
            for (const dir of search) {
                tracked.add(posix.resolve("/", workingDir, dir, arg));
            }
        }
        if (tracked.size > 4096) {
            throw new Error("Too many launcher candidates");
        }
    }
    for (const layer of report.split(/^DOCKGE_LAYER$/m).slice(1)) {
        const added = new Map<string, { digest: string;
            mode: string }>();
        const links = new Map<string, string>();
        const rows = layer.split("\n");
        // tar displays both names and targets literally. Match separators against
        // regctl's independent list of zero-length entries, including hard links.
        const names = new Set<string>();
        for (const row of rows) {
            const item = layerItem.exec(row);
            if (item?.[2] === "0") {
                names.add(item[3]);
            }
        }
        for (const row of rows) {
            if (!row.startsWith("DOCKGE_LINK ")) {
                continue;
            }
            const link = /^DOCKGE_LINK (\S+)\s+\S+\s+\d+\s+\d{4}-\d+-\d+\s+\d+:\d+(?::\d+)?\s+(.+)$/.exec(row);
            if (!link || link[2].length > 8192) {
                throw new Error("Invalid layer link");
            }
            const value = link[2];
            const regular = link[1].startsWith("-") && names.has(value);
            let name: string | undefined;
            for (let at = value.indexOf(" -> "); at !== -1; at = value.indexOf(" -> ", at + 1)) {
                const part = value.slice(0, at);
                if (names.has(part)) {
                    if (regular || name || links.has(part)) {
                        throw new Error("Ambiguous layer link");
                    }
                    name = part;
                }
            }
            if (regular) {
                continue;
            }
            if (!name || value.length <= name.length + 4) {
                throw new Error("Unknown layer link");
            }
            links.set(name, hash(JSON.stringify([ link[1][0], value.slice(name.length + 4) ])));
        }
        for (const line of rows) {
            if (!line || line.startsWith("@@") || line.startsWith("DOCKGE_LINK ")) {
                continue;
            }
            const match = layerItem.exec(line);
            if (!match || (Number(match[2]) > 0 && !match[4])) {
                throw new Error("Unrecognized layer report");
            }
            const [ , mode, , raw, digest ] = match;
            const path = "/" + raw.replace(/^(?:\.\/|\/)+/, "");
            if (path.endsWith("/")) {
                continue;
            }
            const whiteout = path.lastIndexOf("/.wh.");
            if (whiteout >= 0) {
                const opaque = path.endsWith("/.wh..wh..opq");
                const prefix = opaque ? path.slice(0, whiteout + 1) : path.replace("/.wh.", "/");
                for (const name of files.keys()) {
                    if (opaque ? name.startsWith(prefix) : name === prefix || name.startsWith(prefix + "/")) {
                        files.delete(name);
                        permissions.delete(name);
                    }
                }
            } else if (!digest && links.has(raw)) {
                added.set(path, { digest: links.get(raw)!,
                    mode });
                links.delete(raw);
                tracked.add(path);
            } else if (digest && (/[xst]/i.test(mode) || script.test(path) || startup.test(path) || tracked.has(path))) {
                added.set(path, { digest,
                    mode });
            } else {
                added.delete(path);
                files.delete(path);
                permissions.delete(path);
            }
        }
        if (links.size) {
            throw new Error("Link missing from layer report");
        }
        for (const [ name, file ] of added) {
            files.set(name, file.digest);
            permissions.set(name, file.mode);
        }
        if (files.size > 100_000) {
            throw new Error("Inventory too large");
        }
    }
    const user = String(config.User ?? "").split(":")[0];
    return { config: { ...Object.fromEntries(fields.map(key => [ key, hash(JSON.stringify(config[key] ?? null)) ])),
        PATH: hash(search.join(":")) },
    files: Object.fromEntries(files),
    launchers: [ ...files.keys() ].filter(path => tracked.has(path)),
    permissions: Object.fromEntries(permissions),
    root: !user || /^0+$/.test(user) || user === "root" };
}

export function changes(before: Inventory, after: Inventory) {
    const config = [ ...fields, "PATH" ].filter(key => before.config[key] !== after.config[key]);
    const names = new Set([ ...Object.keys(before.files), ...Object.keys(after.files) ]);
    const paths = [ ...names ].filter(key => before.files[key] !== after.files[key] || before.permissions[key] !== after.permissions[key]);
    const launchers = new Set([ ...before.launchers, ...after.launchers ]);
    const items = paths.map(path => ({ path: cleaned(path),
        action: !after.files[path] ? "removed" : !before.files[path] ? "added" : "modified",
        sensitive: launchers.has(path) || /[xst]/i.test((before.permissions[path] ?? "") + (after.permissions[path] ?? "")) || startup.test(path) || /\.(sh|bash|zsh|pl|ps1)$/i.test(path) }));
    items.sort((a, b) => Number(b.sensitive) - Number(a.sensitive));
    const review = config.some(key => [ "Entrypoint", "Cmd", "Healthcheck", "WorkingDir", "User", "PATH" ].includes(key))
        || (after.root && !before.root) || items.some(f => f.sensitive);
    return { config,
        rootChanged: after.root && !before.root,
        count: items.length,
        files: items.slice(0, 80),
        review };
}

// Discard MatchStrings, environment, arguments, URLs and arbitrary rule descriptions.
export function findings(json: string): Finding[] {
    const report = JSON.parse(json);
    if (!report || typeof report !== "object" || Array.isArray(report) || Object.keys(report).some(key => key !== "Files")
        || ("Files" in report && (!report.Files || typeof report.Files !== "object" || Array.isArray(report.Files)))) {
        throw new Error("Invalid Malcontent output");
    }
    const result = new Map<string, Finding>();
    for (const [ name, file ] of Object.entries(report.Files ?? {}) as [string, { SHA256?: string;
        RiskLevel: string;
        Behaviors?: { ID: string;
            RuleName: string;
            RiskLevel: string }[] }][]) {
        if (!file || !file.RiskLevel || !Array.isArray(file.Behaviors)) {
            throw new Error("Invalid finding");
        }
        if (![ "CRITICAL", "HIGH" ].includes(file.RiskLevel)) {
            continue;
        }
        const path = cleaned(name.replace(/^.*? ∴ \/blobs\/sha256\/[a-f0-9]{64}(?:_\d+)?\/(?:[a-f0-9]{64}(?:_\d+)?\/)?/, "/"));
        const behaviors = file.Behaviors.filter(b => b.RiskLevel === "HIGH" || b.RiskLevel === "CRITICAL");
        for (const b of behaviors.length ? behaviors : file.Behaviors.slice(0, 1)) {
            const rule = String(b.RuleName || b.ID).replace(/[^a-zA-Z0-9_/.:-]/g, "").slice(0, 100);
            if (!rule) {
                throw new Error("Invalid rule");
            }
            const key = (file.SHA256 || path) + ":" + rule;
            if (!result.has(key)) {
                result.set(key, { path,
                    rule,
                    sha: /^[a-f0-9]{64}$/.test(file.SHA256 ?? "") ? file.SHA256! : "",
                    risk: file.RiskLevel === "CRITICAL" ? "CRITICAL" : "HIGH" });
            }
        }
        if (!file.Behaviors.length) {
            throw new Error("Missing behaviors");
        }
    }
    return [ ...result.values() ].sort((a, b) => a.risk.localeCompare(b.risk));
}

const prepare = `set -eu
cd /tmp
ref=ocidir:///tmp/i:scan
# A containerd save can contain a partial multi-platform index. Read the
# Docker-generated OCI envelope by immutable digest, never unpack its layers.
if tar -tf image.tar | grep -qx oci-layout; then
    mkdir i
    tar -xf image.tar -C i blobs/ index.json oci-layout
    if test -f "i/blobs/sha256/\${2#sha256:}" && regctl manifest get "ocidir:///tmp/i@$2" --platform "$1" --format '{{.Config.Digest}}' >/dev/null 2>&1; then
        ref=ocidir:///tmp/i@$2
    else
        regctl image import "$ref" /tmp/image.tar
    fi
else
    regctl image import "$ref" /tmp/image.tar
fi
# BusyBox tar cannot list zstd layers. Regctl can recompress the local
# platform copy without changing the uncompressed layer identities.
types=$(regctl manifest get "$ref" --platform "$1" --format '{{range .Layers}}{{.MediaType}} {{end}}')
case "$types" in
    *zstd*)
        source=$(regctl image digest "$ref" --platform "$1")
        regctl image mod "ocidir:///tmp/i@$source" --layer-compress gzip --create ocidir:///tmp/normalized:scan >/dev/null
        ref=ocidir:///tmp/normalized:scan
        ;;
esac
echo "$ref" > /tmp/reference
regctl image inspect "$ref" --platform "$1"`;
const layers = `set -eu
set -o pipefail
cd /tmp
ref=$(cat /tmp/reference)
root=/tmp/i
if test "$ref" = "ocidir:///tmp/normalized:scan"; then root=/tmp/normalized; fi
repo=ocidir://$root
empty=$(dd if=/dev/zero bs=1024 count=1 2>/dev/null | regctl blob put "$repo")
layers=$(regctl manifest get "$ref" --platform "$1" --format '{{range .Layers}}{{.Digest}} {{end}}')
for layer in $layers; do
    echo DOCKGE_LAYER
    regctl blob diff-layer "$repo" "$empty" "$repo" "$layer" --ignore-timestamp
    # diff-layer omits tar link targets. List metadata only, never extract the layer.
    tar -tvf "$root/blobs/sha256/\${layer#sha256:}" | awk '$3 == 0 && / -> / {print "DOCKGE_LINK " $0}'
done`;

export class ScanFailure extends Error {
    constructor(readonly phase: "Regctl" | "Malcontent") {
        super(phase + " scan incomplete");
    }
}
export async function inspectImage(id: string, command: Docker = docker): Promise<ImageScan> {
    if (!DIGEST.test(id)) {
        throw new Error("Invalid image ID");
    }
    const info = JSON.parse(await command([ "image", "inspect", "--format", "{{json .}}", id ]));
    const platform = [ info.Os, info.Architecture, info.Variant ].filter(Boolean).join("/");
    if (info.Id !== id || !/^linux\/[a-z0-9_]+(?:\/[a-z0-9.]+)?$/.test(platform)) {
        throw new Error("Unsupported platform");
    }
    return withArchive(id, info.Size, async (file, dir) => {
        const input = join(dir, "image-config.sh");
        const manifest = await temporaryTool([ "--network", "none", REGCTL, "sleep", "1200" ], async tool => {
            await command([ "start", tool ]);
            await command([ "cp", file, tool + ":/tmp/image.tar" ], 600_000);
            const exec = (program: string) => command([ "exec", tool, "sh", "-ec", program, "sh", platform, id ], 600_000);
            const parsed = JSON.parse(await exec(prepare));
            if (!parsed.config || parsed.os !== info.Os || parsed.architecture !== info.Architecture
                || JSON.stringify(parsed.rootfs?.diff_ids ?? []) !== JSON.stringify(info.RootFS?.Layers ?? [])) {
                throw new Error("OCI layers differ");
            }
            const report = await exec(layers);
            if ((report.match(/^DOCKGE_LAYER$/gm) ?? []).length !== (parsed.rootfs?.diff_ids?.length ?? 0)) {
                throw new Error("Missing OCI layers");
            }
            const c = parsed.config;
            // Pure input for YARA. Never passed to a shell. No secrets in persisted inventory.
            await writeFile(input, [ "#!/bin/sh", ...(c.Env ?? []), [ ...(c.Entrypoint ?? []), ...(c.Cmd ?? []) ].join(" "), (c.Healthcheck?.Test ?? []).join(" ") ].join("\n"), { mode: 0o644 });
            await chmod(input, 0o644);
            return inventory(c, report);
        }, command).catch(() => {
            throw new ScanFailure("Regctl");
        });
        // Scan the saved archive, including lower layers and embedded archives.
        const alerts = await temporaryTool([ "--network", "none", MALCONTENT, "--format", "json", "--jobs", "2", "--min-risk", "high", "--min-file-risk", "high",
            "--exit-extraction", "--exit-on-extractor-panic", "analyze", "/tmp/image.tar", "/tmp/image-config.sh" ], async tool => {
            await command([ "cp", file, tool + ":/tmp/image.tar" ], 600_000);
            await command([ "cp", input, tool + ":/tmp/image-config.sh" ]);
            const output = await command([ "start", "-a", tool ], 900_000);
            if ((await command([ "inspect", "--format", "{{.State.ExitCode}}", tool ])).trim() !== "0") {
                throw new Error("Scanner failed");
            }
            return findings(output);
        }, command).catch(() => {
            throw new ScanFailure("Malcontent");
        });
        return { ...manifest,
            id,
            platform,
            findings: alerts };
    }, command);
}
