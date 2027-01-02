import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { composeProgressArgs, mainTerminalShell, Terminal } from "./terminal";
import { DockgeServer } from "./dockge-server";

test("captures progress output without changing the terminal exit contract", async () => {
    let output = "";
    const exitCode = await Terminal.exec({} as DockgeServer, undefined, `terminal-capture-${Date.now()}`, process.execPath, [ "-e", "process.stderr.write('\\u001b[31mport is already allocated\\u001b[0m\\n');" ], process.cwd(), data => {
        output += data;
    });

    assert.equal(exitCode, 0);
    assert.match(output, /port is already allocated/);
});

test("a guarded command deadline closes the PTY and reports a timeout", async () => {
    const name = "progress-deadline-" + Date.now();
    const code = await Terminal.exec({} as DockgeServer, undefined, name, process.execPath, [ "-e", "setTimeout(() => {}, 15000)" ], process.cwd(), undefined, 250);
    assert.equal(code, 124);
    assert.equal(Terminal.getTerminal(name), undefined);
});

test("the progress PTY passes plain mode before Compose options for build, pull and up", async t => {
    const dir = await mkdtemp(path.join(tmpdir(), "dockge-progress-"));
    const previousPath = process.env.PATH;
    t.after(async () => {
        process.env.PATH = previousPath;
        await rm(dir, { recursive: true,
            force: true });
    });
    await writeFile(path.join(dir, "docker"), "#!/bin/sh\nprintf \"%s\\n\" \"$@\"\n", { mode: 0o700 });
    process.env.PATH = dir;
    for (const command of [ "build", "pull", "up" ]) {
        const options = [ "--env-file", "my stack.env", "-f", "compose.yaml", command, "web" ];
        const args = [ "compose", ...options ];
        let output = "";
        assert.equal(await Terminal.exec({} as DockgeServer, undefined, "progress-" + command, "docker", args, dir, data => {
            output += data;
        }), 0);
        assert.deepEqual(output.trim().split(/\r?\n/), [ "compose", "--progress", "plain", ...options ]);
        assert.deepEqual(args, [ "compose", ...options ]);
    }
});

test("leave non-Compose commands and explicit progress modes alone", () => {
    for (const args of [[ "ps" ], [ "compose", "--progress=quiet", "up" ], [ "compose", "--progress", "tty", "pull" ]]) {
        assert.equal(composeProgressArgs(args), args);
    }
});

test("uses bash on Unix when it is available", () => {
    assert.equal(mainTerminalShell("linux", (command) => command === "bash"), "bash");
});

test("falls back to sh on Unix when bash is unavailable", () => {
    assert.equal(mainTerminalShell("linux", () => false), "sh");
});

test("prefers PowerShell 7 and keeps the Windows PowerShell fallback", () => {
    assert.equal(mainTerminalShell("win32", (command) => command === "pwsh.exe"), "pwsh.exe");
    assert.equal(mainTerminalShell("win32", () => false), "powershell.exe");
});
