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
    findings.sort((a, b) => Number(a.ignored || a.known) - Number(b.ignored || b.known));
    const visible = findings.slice(0, 80);
    const shown = new Set(visible.filter(f => !f.ignored && !f.known).map(f => f.rule));
    const moreRules = [ ...new Set(findings.slice(80).filter(f => !f.ignored && !f.known && !shown.has(f.rule)).map(f => f.rule)) ];
    return { platform: scan.platform,
        findings: visible,
        moreRules,
        total: findings.length,
        diff,
        review,
        reference: reference?.id,
        fileCount: Object.keys(scan.files).length };
}
