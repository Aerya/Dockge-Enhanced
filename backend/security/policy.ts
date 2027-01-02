import type { ImageScan } from "./static";
import { changes } from "./static";

export interface Candidate {
    stack: string;
    image: string;
    id: string;
}
export interface Policy {
    guard: boolean;
    interval: number;
    notify: boolean;
}
export const defaults: Policy = { guard: false,
    interval: 0,
    notify: false };

export function parsePolicy(input: Policy): Policy {
    if (!input || typeof input.guard !== "boolean" || typeof input.notify !== "boolean" || ![ 0, 12, 24, 72, 168 ].includes(input.interval)) {
        throw new Error("Invalid security settings");
    }
    return { guard: input.guard,
        interval: input.interval,
        notify: input.notify };
}

export function evaluate(scan: ImageScan, reference: ImageScan | undefined, exceptions: string[]) {
    const diff = reference ? changes(reference, scan) : null;
    const known = new Set(reference?.findings.map(f => JSON.stringify(f)));
    const findings = scan.findings.map(f => ({ ...f,
        ignored: exceptions.includes(f.rule),
        known: known.has(JSON.stringify(f)) }));
    const review = Boolean(diff?.review || findings.some(f => !f.ignored && !f.known));
    return { platform: scan.platform,
        findings: findings.sort((a, b) => Number(a.ignored || a.known) - Number(b.ignored || b.known)).slice(0, 80),
        total: findings.length,
        diff,
        review,
        reference: reference?.id,
        fileCount: Object.keys(scan.files).length };
}
