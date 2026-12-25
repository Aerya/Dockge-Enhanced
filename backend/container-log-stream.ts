import { spawn } from "node:child_process";

// Keep the last 200 lines in memory, including output without a trailing newline.
export function appendLog(previous: string, chunk: string) {
    const text = (previous + chunk).slice(-128 * 1024);
    return text.split("\n").slice(text.endsWith("\n") ? -201 : -200).join("\n");
}

// Deliver snapshots via request acknowledgements. Agent event broadcasts would
// also send the logs to other sessions sharing the same federation transport.
export function followLogs(id: string, startedAt: string | undefined, running: boolean, dispose: () => void) {
    const child = spawn("docker", [ "logs", "--follow", "--tail", "200", "--timestamps", id ], { stdio: [ "ignore", "pipe", "pipe" ] });
    let logs = "";
    let dirty = false;
    let failed = false;
    let ended = false;
    const close = () => {
        clearTimeout(expiry);
        dispose();
        if (!ended) {
            child.kill();
        }
    };
    const expiry = setTimeout(close, 15000);
    for (const stream of [ child.stdout, child.stderr ]) {
        stream.setEncoding("utf8").on("data", (chunk: string) => {
            logs = appendLog(logs, chunk);
            dirty = true;
        });
    }
    child.on("error", () => {
        failed = true;
    });
    child.on("close", code => {
        failed ||= code !== 0;
        ended = true;
    });
    return { close,
        read(snapshot = false) {
            expiry.refresh();
            if (ended && (running || failed)) {
                close();
            }
            if (!snapshot && !dirty && !failed) {
                return { unchanged: true };
            }
            dirty = false;
            if (failed) {
                throw new Error("logTabs.unavailable");
            }
            return { logs,
                startedAt };
        } };
}
