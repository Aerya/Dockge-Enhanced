export function favoriteKey(username: string, endpoint: string, registrationId?: number) {
    // Removed agents can be replaced at the same network address.
    if (endpoint && !registrationId) {
        return "";
    }
    return "dockge.mountPaths.v1:" + JSON.stringify([ username, endpoint, endpoint ? registrationId : null ]);
}

export function validMountPath(path: unknown): path is string {
    return typeof path === "string" && path.startsWith("/") && path.length <= 4096
        && path === path.trim() && !/[:$\p{Cc}]/u.test(path);
}

export function readFavorites(raw: string | null): string[] {
    const paths = JSON.parse(raw ?? "[]");
    if (!Array.isArray(paths)) {
        return [];
    }
    return [ ...new Set(paths.filter(validMountPath)) ];
}

export function targetUsed(volumes: unknown[], target: string) {
    const normalized = (path: string) => path.replace(/\/+$/, "");
    return volumes.some(value => {
        if (typeof value !== "string") {
            return false;
        }
        // Short syntax also allows an anonymous volume with just a destination.
        const parts = value.replace(/^[a-zA-Z]:[\\/]/, "/").split(":");
        return normalized(parts[1] ?? parts[0]) === normalized(target);
    });
}
