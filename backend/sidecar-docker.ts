import { stat } from "node:fs/promises";
import path from "node:path";
import type { CurrentContainerInspect } from "./current-container";
import { planSidecarNetworks } from "./self-update/sidecar-network";

type Connection = { kind: "unix";
    socket: string } |
    { kind: "tcp";
        host: string;
        networks: string[];
        tlsArgs: string[] };

function tlsArgs(inspected: CurrentContainerInspect, env: NodeJS.ProcessEnv, destinations: readonly string[]): string[] {
    const verify = env.DOCKER_TLS_VERIFY?.trim();
    if (!verify && !env.DOCKER_TLS) {
        return [];
    }
    // Compose interpolates the helper environment when recreating Dockge.
    // Normalize only the mount lookup and target, preserving the original value.
    const configured = env.DOCKER_CERT_PATH?.trim();
    const dir = configured && path.isAbsolute(configured) ? path.resolve(configured) : "";
    if (!configured || !dir || dir === "/" || configured.split("/").includes("..") || dir.includes(":")) {
        throw new Error("Docker TLS requires an absolute DOCKER_CERT_PATH for the isolated helper");
    }
    if (dir === "/state" || destinations.some(destination => path.resolve(destination) === dir)) {
        throw new Error("DOCKER_CERT_PATH conflicts with a reserved helper mount");
    }
    const mount = (inspected.Mounts ?? []).filter(({ Destination: dest }) =>
        dest && (dir === dest || dir.startsWith(`${dest}/`)))
        .sort((a, b) => b.Destination!.length - a.Destination!.length)[0];
    const source = mount?.Type === "volume"
        ? (mount.Destination === dir && mount.Name)
        : mount?.Source && mount.Source + dir.slice(mount.Destination!.length);
    if (!source) {
        throw new Error("DOCKER_CERT_PATH must be on a shareable Docker mount for the isolated helper");
    }
    return [ "-v", `${source}:${dir}:ro`, "-e", verify ? `DOCKER_TLS_VERIFY=${verify}` : "DOCKER_TLS=1",
        "-e", `DOCKER_CERT_PATH=${configured}` ];
}

export function sidecarDockerConnection(inspected: CurrentContainerInspect, env = process.env, destinations: readonly string[] = []): Connection {
    const host = env.DOCKER_HOST?.trim();
    if (!host || host.startsWith("unix://")) {
        const socket = host ? host.slice("unix://".length) : env.DOCKGE_DOCKER_SOCKET ?? "/var/run/docker.sock";
        if (!path.isAbsolute(socket)) {
            throw new Error("Docker socket path must be absolute");
        }
        return { kind: "unix",
            socket };
    }
    if (!host.startsWith("tcp://") || !URL.canParse(host)) {
        throw new Error("The isolated helper requires a unix:// or tcp:// DOCKER_HOST");
    }
    const url = new URL(host);
    if (!url.hostname || !url.port || url.username || url.password || url.search || url.hash || url.pathname) {
        throw new Error("DOCKER_HOST must use tcp://host:port for the isolated helper");
    }
    if (/^(localhost\.?$|127\.|\[::1\]$)/i.test(url.hostname)) {
        throw new Error("The isolated helper cannot reach a loopback DOCKER_HOST");
    }
    return { kind: "tcp",
        host,
        networks: Object.keys(inspected.NetworkSettings?.Networks ?? {}),
        tlsArgs: tlsArgs(inspected, env, destinations) };
}

export async function composeHelperDockerArgs(inspected: CurrentContainerInspect, env = process.env, destinations: readonly string[] = []): Promise<string[]> {
    const connection = sidecarDockerConnection(inspected, env, destinations);
    if (connection.kind === "unix") {
        const { gid } = await stat(connection.socket);
        return [ "--network", "none", "--group-add", String(gid), "-v", `${connection.socket}:/var/run/docker.sock` ];
    }
    // Attach every network at creation so the helper can immediately reach the proxy.
    const { initialNetwork, additionalNetworks } = planSidecarNetworks(connection.networks);
    return [ ...[ initialNetwork, ...additionalNetworks ].flatMap(network => [ "--network", network ]),
        "-e", `DOCKER_HOST=${connection.host}`, ...connection.tlsArgs ];
}
