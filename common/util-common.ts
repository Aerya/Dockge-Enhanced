/*
 * Common utilities for backend and frontend
 */
import yaml, { Document, visit } from "yaml";
import { DotenvParseOutput } from "dotenv";
import { portLinkIpLiteral } from "./port-link-settings";

// Init dayjs
import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import relativeTime from "dayjs/plugin/relativeTime";
// @ts-ignore
import { replaceVariablesSync } from "@inventage/envsubst";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(relativeTime);

export interface LooseObject {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [key: string]: any
}

export interface BaseRes {
    ok: boolean;
    msg?: string;
}

let randomBytes : (numBytes: number) => Uint8Array;
initRandomBytes();

async function initRandomBytes() {
    if (typeof window !== "undefined" && window.crypto) {
        randomBytes = function randomBytes(numBytes: number) {
            const bytes = new Uint8Array(numBytes);
            for (let i = 0; i < numBytes; i += 65536) {
                window.crypto.getRandomValues(bytes.subarray(i, i + Math.min(numBytes - i, 65536)));
            }
            return bytes;
        };
    } else {
        randomBytes = (await import("node:crypto")).randomBytes;
    }
}

export const ALL_ENDPOINTS = "##ALL_DOCKGE_ENDPOINTS##";

// Stack Status
export const UNKNOWN = 0;
export const CREATED_FILE = 1;
export const CREATED_STACK = 2;
export const RUNNING = 3;
export const EXITED = 4;
export const PAUSED = 5;

export function statusName(status : number) : string {
    switch (status) {
        case CREATED_FILE:
            return "draft";
        case CREATED_STACK:
            return "created_stack";
        case RUNNING:
            return "running";
        case EXITED:
            return "exited";
        case PAUSED:
            return "paused";
        default:
            return "unknown";
    }
}

export function statusNameShort(status : number) : string {
    switch (status) {
        case CREATED_FILE:
            return "inactive";
        case CREATED_STACK:
            return "inactive";
        case RUNNING:
            return "active";
        case EXITED:
            return "exited";
        case PAUSED:
            return "paused";
        default:
            return "?";
    }
}

export function statusColor(status : number) : string {
    switch (status) {
        case CREATED_FILE:
            return "dark";
        case CREATED_STACK:
            return "dark";
        case RUNNING:
            return "primary";
        case EXITED:
            return "danger";
        case PAUSED:
            return "warning";
        default:
            return "secondary";
    }
}

export const isDev = process.env.NODE_ENV === "development";
export const TERMINAL_COLS = 105;
export const TERMINAL_ROWS = 10;
export const PROGRESS_TERMINAL_ROWS = 18;

export const COMBINED_TERMINAL_COLS = 58;
export const COMBINED_TERMINAL_ROWS = 20;

export const ERROR_TYPE_VALIDATION = 1;

export const acceptedComposeFileNames = [
    "compose.yaml",
    "docker-compose.yaml",
    "docker-compose.yml",
    "compose.yml",
];

/**
 * À partir d'une référence d'image Docker, retourne l'URL web de la page source
 * (dépôt GitHub pour ghcr.io, page Docker Hub, dépôt Quay, etc.).
 * Retourne null si on ne sait pas construire de lien fiable.
 *
 * Exemples :
 *   ghcr.io/aerya/ddns-updater-enhanced:latest → https://github.com/aerya/ddns-updater-enhanced
 *   nginx                                       → https://hub.docker.com/_/nginx
 *   linuxserver/qbittorrent                     → https://hub.docker.com/r/linuxserver/qbittorrent
 *   quay.io/prometheus/node-exporter            → https://quay.io/repository/prometheus/node-exporter
 *   lscr.io/linuxserver/sonarr                  → https://hub.docker.com/r/linuxserver/sonarr
 */
export function imageRegistryUrl(image : string) : string | null {
    if (!image || typeof image !== "string") {
        return null;
    }

    // Retire le digest (@sha256:...) et le tag (:xxx)
    let ref = image.trim().split("@")[0];

    // Sépare un éventuel registre (host avec . ou : ou "localhost") du reste
    let registry = "";
    let remainder = ref;
    const firstSlash = ref.indexOf("/");
    if (firstSlash !== -1) {
        const maybeHost = ref.slice(0, firstSlash);
        if (maybeHost.includes(".") || maybeHost.includes(":") || maybeHost === "localhost") {
            registry = maybeHost.toLowerCase();
            remainder = ref.slice(firstSlash + 1);
        }
    }

    // Retire le tag sur la dernière partie (path:tag)
    const lastColon = remainder.lastIndexOf(":");
    const lastSlash = remainder.lastIndexOf("/");
    if (lastColon !== -1 && lastColon > lastSlash) {
        remainder = remainder.slice(0, lastColon);
    }

    if (!remainder) {
        return null;
    }

    switch (registry) {
        case "ghcr.io":
            // ghcr.io/owner/repo[/sub] → github.com/owner/repo
            return "https://github.com/" + remainder.split("/").slice(0, 2).join("/");
        case "quay.io":
            return "https://quay.io/repository/" + remainder;
        case "lscr.io":
            // Registre LinuxServer : pointe vers la page Docker Hub correspondante
            return "https://hub.docker.com/r/" + remainder;
        case "registry.gitlab.com":
            return "https://gitlab.com/" + remainder;
        case "":
        case "docker.io":
        case "registry-1.docker.io":
        case "index.docker.io": {
            // Docker Hub
            let parts = remainder.split("/");
            if (parts[0] === "library") {
                parts = parts.slice(1);
            }
            if (parts.length === 1) {
                return "https://hub.docker.com/_/" + parts[0];
            }
            return "https://hub.docker.com/r/" + parts.slice(0, 2).join("/");
        }
        default:
            // Registre privé/inconnu : pas de lien fiable
            return null;
    }
}

/**
 * Generate a decimal integer number from a string
 * @param str Input
 * @param length Default is 10 which means 0 - 9
 */
export function intHash(str : string, length = 10) : number {
    // A simple hashing function (you can use more complex hash functions if needed)
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash += str.charCodeAt(i);
    }
    // Normalize the hash to the range [0, 10]
    return (hash % length + length) % length; // Ensure the result is non-negative
}

/**
 * Delays for specified number of seconds
 * @param ms Number of milliseconds to sleep for
 */
export function sleep(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Generate a random alphanumeric string of fixed length
 * @param length Length of string to generate
 * @returns string
 */
export function genSecret(length = 64) {
    let secret = "";
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const charsLength = chars.length;
    for ( let i = 0; i < length; i++ ) {
        secret += chars.charAt(getCryptoRandomInt(0, charsLength - 1));
    }
    return secret;
}

/**
 * Get a random integer suitable for use in cryptography between upper
 * and lower bounds.
 * @param min Minimum value of integer
 * @param max Maximum value of integer
 * @returns Cryptographically suitable random integer
 */
export function getCryptoRandomInt(min: number, max: number):number {
    // synchronous version of: https://github.com/joepie91/node-random-number-csprng

    const range = max - min;
    if (range >= Math.pow(2, 32)) {
        console.log("Warning! Range is too large.");
    }

    let tmpRange = range;
    let bitsNeeded = 0;
    let bytesNeeded = 0;
    let mask = 1;

    while (tmpRange > 0) {
        if (bitsNeeded % 8 === 0) {
            bytesNeeded += 1;
        }
        bitsNeeded += 1;
        mask = mask << 1 | 1;
        tmpRange = tmpRange >>> 1;
    }

    const bytes = randomBytes(bytesNeeded);
    let randomValue = 0;

    for (let i = 0; i < bytesNeeded; i++) {
        randomValue |= bytes[i] << 8 * i;
    }

    randomValue = randomValue & mask;

    if (randomValue <= range) {
        return min + randomValue;
    } else {
        return getCryptoRandomInt(min, max);
    }
}

export function getComposeTerminalName(endpoint : string, stack : string) {
    return "compose-" + endpoint + "-" + stack;
}

export function getCombinedTerminalName(endpoint : string, stack : string) {
    return "combined-" + endpoint + "-" + stack;
}

export function getStackLogsTerminalName(endpoint : string, stack : string, service = "", since = "") {
    if (!service) {
        return getCombinedTerminalName(endpoint, stack) + (since ? "-since-" + since : "");
    }
    return "combined-" + endpoint + "-" + stack + "-service-" + service + (since ? "-since-" + since : "");
}

export function getContainerTerminalName(endpoint : string, container : string) {
    return "container-" + endpoint + "-" + container;
}

export function getContainerExecTerminalName(endpoint : string, stackName : string, container : string, index : number) {
    return "container-exec-" + endpoint + "-" + stackName + "-" + container + "-" + index;
}

export function copyYAMLComments(doc : Document, src : Document) {
    doc.comment = src.comment;
    doc.commentBefore = src.commentBefore;

    if (doc && doc.contents && src && src.contents) {
        // @ts-ignore
        copyYAMLCommentsItems(doc.contents.items, src.contents.items);
    }
}

/**
 * Copy yaml comments from srcItems to items
 * Attempts to preserve comments by matching content rather than just array indices
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function copyYAMLCommentsItems(items: any, srcItems: any) {
    if (!items || !srcItems) {
        return;
    }

    // First pass - try to match items by their content
    for (let i = 0; i < items.length; i++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const item: any = items[i];

        // Try to find matching source item by content
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const srcIndex = srcItems.findIndex((srcItem: any) =>
            JSON.stringify(srcItem.value) === JSON.stringify(item.value) &&
            JSON.stringify(srcItem.key) === JSON.stringify(item.key)
        );

        if (srcIndex !== -1) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const srcItem: any = srcItems[srcIndex];
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const nextSrcItem: any = srcItems[srcIndex + 1];

            if (item.key && srcItem.key) {
                item.key.comment = srcItem.key.comment;
                item.key.commentBefore = srcItem.key.commentBefore;
            }

            if (srcItem.comment) {
                item.comment = srcItem.comment;
            }

            // Handle comments between array items
            if (nextSrcItem && nextSrcItem.commentBefore) {
                if (items[i + 1]) {
                    items[i + 1].commentBefore = nextSrcItem.commentBefore;
                }
            }

            // Handle trailing comments after array items
            if (srcItem.value && srcItem.value.comment) {
                if (item.value) {
                    item.value.comment = srcItem.value.comment;
                }
            }

            if (item.value && srcItem.value) {
                if (typeof item.value === "object" && typeof srcItem.value === "object") {
                    item.value.comment = srcItem.value.comment;
                    item.value.commentBefore = srcItem.value.commentBefore;

                    if (item.value.items && srcItem.value.items) {
                        copyYAMLCommentsItems(item.value.items, srcItem.value.items);
                    }
                }
            }
        }
    }
}

/**
 * Possible Inputs:
 * ports:
 *   - "3000"
 *   - "3000-3005"
 *   - "8000:8000"
 *   - "9090-9091:8080-8081"
 *   - "49100:22"
 *   - "8000-9000:80"
 *   - "127.0.0.1:8001:8001"
 *   - "127.0.0.1:5000-5010:5000-5010"
 *   - "0.0.0.0:8080->8080/tcp"
 *   - "6060:6060/udp"
 * @param input
 * @param hostname
 */
export interface DockerPortObject {
    mode?: string;
    protocol?: string;
    published?: string | number;
    target?: string | number;
    host_ip?: string;
}

function formatDockerPortHostname(hostname: string): string {
    const trimmed = hostname.trim();
    if (trimmed.includes(":") && !trimmed.startsWith("[") && !trimmed.endsWith("]")) {
        return `[${trimmed}]`;
    }
    return trimmed;
}

export function parseDockerPort(input : string | number | DockerPortObject, hostname : string) {
    // Compose long syntax:
    // ports:
    //   - mode: ingress
    //     protocol: tcp
    //     published: 30432
    //     target: 30432
    if (input && typeof input === "object") {
        const published = input.published;
        const target = input.target;

        if (published === undefined || published === null || published === "") {
            return {
                url: "",
                display: target !== undefined && target !== null ? String(target) : "",
            };
        }

        const port = String(published);
        const portInt = parseInt(port, 10);
        if (!Number.isFinite(portInt)) {
            return {
                url: "",
                display: port,
            };
        }

        let protocol = typeof input.protocol === "string" && input.protocol ? input.protocol : "tcp";
        let targetHostname = typeof input.host_ip === "string" && input.host_ip.trim()
            ? input.host_ip.trim()
            : hostname;

        targetHostname = formatDockerPortHostname(targetHostname);

        if (portInt === 443) {
            protocol = "https";
        } else if (protocol === "tcp") {
            protocol = "http";
        }

        return {
            url: protocol + "://" + targetHostname + ":" + portInt,
            display: port,
        };
    }

    if (typeof input === "number" && Number.isInteger(input) && input > 0 && input <= 65535) {
        input = String(input);
    }
    if (typeof input !== "string") {
        return {
            url: "",
            display: "",
        };
    }

    let port;
    let display;

    const parts = input.split("/");
    let part1 = parts[0];
    let protocol = parts[1] || "tcp";

    // coming from docker ps, split host part
    const arrow = part1.indexOf("->");
    if (arrow >= 0) {
        // Docker lists both 0.0.0.0:port and [::]:port. Extract the
        // published port at the LAST colon, not inside the IPv6 address.
        const published = part1.slice(0, arrow).trim();
        part1 = published.slice(published.lastIndexOf(":") + 1);
    }

    // Split the last ":"
    const lastColon = part1.lastIndexOf(":");

    if (lastColon === -1) {
        // No colon, so it's just a port or port range
        // Check if it's a port range
        const dash = part1.indexOf("-");
        if (dash === -1) {
            // No dash, so it's just a port
            port = part1;
        } else {
            // Has dash, so it's a port range, use the first port
            port = part1.substring(0, dash);
        }

        display = part1;

    } else {
        // Has colon, so it's a port mapping
        let hostPart = part1.substring(0, lastColon);
        display = hostPart;

        // Check if it's a port range
        const dash = part1.indexOf("-");

        if (dash !== -1) {
            // Has dash, so it's a port range, use the first port
            hostPart = part1.substring(0, dash);
        }

        // Check if it has a ip (ip:port)
        const colon = hostPart.indexOf(":");

        if (colon !== -1) {
            // Has colon, so it's a ip:port
            hostname = hostPart.substring(0, colon);
            port = hostPart.substring(colon + 1);
        } else {
            // No colon, so it's just a port
            port = hostPart;
        }
    }

    let portInt = parseInt(port);

    if (!Number.isInteger(portInt) || portInt < 1 || portInt > 65535) {
        return { url: "",
            display: display || input };
    }

    if (portInt == 443) {
        protocol = "https";
    } else if (protocol === "tcp") {
        protocol = "http";
    }

    return {
        url: protocol + "://" + hostname + ":" + portInt,
        display: display,
    };
}
export function parseDockerPortLink(input: string | number | DockerPortObject, hostname: string, addressMode = "hostname") {
    const parsed = parseDockerPort(input, hostname);
    if (addressMode !== "ip") {
        return parsed;
    }
    if (!hostname) {
        return { ...parsed,
            url: "" };
    }
    if (parsed.url) {
        try {
            const url = new URL(parsed.url);
            url.hostname = hostname;
            parsed.url = url.toString();
        } catch {
            parsed.url = "";
        }
    }
    return parsed;
}

export function resolveEndpointHostname(endpoint: string, agentUrl: string | undefined, localHostname: string, protocol = "http:", primaryHostname = "", addressMode = "hostname", explicitIp = ""): string {
    if (addressMode === "ip") {
        const configuredIp = portLinkIpLiteral(explicitIp);
        if (configuredIp) {
            return configuredIp;
        }
        // For a remote stack, never fall back to the central server's address.
        const instanceHost = resolveEndpointHostname(endpoint, agentUrl, localHostname, protocol, "");
        const endpointHost = endpoint ? resolveEndpointHostname(endpoint, undefined, "", protocol, "") : "";
        return portLinkIpLiteral(instanceHost) || portLinkIpLiteral(endpointHost) || portLinkIpLiteral(primaryHostname);
    }
    // Only an explicitly configured hostname overrides the instance/browser fallback.
    // The legacy stack.primaryHostname also contains synthetic "localhost" defaults.
    const configured = primaryHostname.trim();
    if (configured) {
        return formatDockerPortHostname(configured);
    }
    if (!endpoint) {
        return localHostname;
    }
    try {
        return new URL(agentUrl || `${protocol}//${endpoint}`).hostname;
    } catch {
        const ipv6 = /^\[([^\]]+)\](?::\d+)?$/.exec(endpoint);
        if (ipv6) {
            return `[${ipv6[1]}]`;
        }
        return endpoint.replace(/:\d+$/, "");
    }
}

export function envsubst(string : string, variables : LooseObject) : string {
    return replaceVariablesSync(string, variables)[0];
}

/** Normalize bare Compose parameters for display only, without modifying the source or watcher. */
function previewValue(value: string, env: DotenvParseOutput): string {
    if (!value.includes("$")) {
        return value;
    }
    // NUL cannot occur in a process environment. Keep escaped dollars out of
    // recursive interpolation until all parameters have been resolved.
    if (value.includes("\0")) {
        return envsubst(value, env);
    }
    const normalized = value.replace(/\$\$|\$([A-Za-z_][A-Za-z_0-9]*)/g, (token, name) => {
        if (token === "$$") {
            return "\0";
        }
        return Object.hasOwn(env, name) ? "${" + name + "}" : token;
    });
    return envsubst(normalized, env).replaceAll("\0", "$");
}

/**
 * Traverse all values in the yaml and for each value, if there are template variables, replace it environment variables
 * Emulates the behavior of how docker-compose handles environment variables in yaml files
 * @param content Yaml string
 * @param env Environment variables
 * @param preview Resolve bare parameters for the editor preview
 * @returns string Yaml string with environment variables replaced
 */
export function envsubstYAML(content : string, env : DotenvParseOutput, preview = false) : string {
    const doc = yaml.parseDocument(content);
    visit(doc, (key, node) => {
        if (key === "key") {
            return visit.SKIP;
        }
        if (yaml.isScalar(node) && typeof node.value === "string") {
            node.value = preview ? previewValue(node.value, env) : envsubst(node.value, env);
        }
    });
    return doc.toString();
}
