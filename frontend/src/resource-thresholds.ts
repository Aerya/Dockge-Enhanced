interface ResourceStat {
    cpu: number;
    memUsed: number;
    cpuLimit?: number;
    memLimit?: number;
}

export function resourcePercent(stat: ResourceStat, metric: "cpu" | "memory"): number | null {
    const limit = metric === "cpu" ? stat.cpuLimit : stat.memLimit;
    if (typeof limit === "number" && Number.isFinite(limit) && limit > 0) {
        return metric === "cpu" ? stat.cpu / limit : stat.memUsed / limit * 100;
    }
    return metric === "cpu" ? stat.cpu : null;
}

export function resourceClass(percent: number | null): string {
    if (percent === null) {
        return "";
    }
    return percent >= 85 ? "stat-danger" : percent >= 70 ? "stat-warning" : "stat-ok";
}
