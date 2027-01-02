"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { brotliCompressSync, brotliDecompressSync } = require("node:zlib");

async function main() {
    const [ major, minor, patch ] = process.versions.node.split(".").map(Number);
    assert.equal(major, 26, "L’image doit conserver Node 26");
    assert.ok(minor > 12 || (minor === 12 && patch >= 1), "Node >= 26.12.1 requis");
    console.log(`Runtime embarqué : Node ${process.versions.node}, ${process.platform}/${process.arch}`);
    const payload = Buffer.from("Dockge-Enhanced : test Brotli bénin");
    assert.deepEqual(brotliDecompressSync(brotliCompressSync(payload)), payload);
    if (process.argv.includes("--runtime-only")) return;

    // A working Node executable alone does not guarantee tsx can run TypeScript.
    const output = execFileSync("/app/node_modules/.bin/tsx", [
        "-e", "const value: number = 42; console.log(value)",
    ], { encoding: "utf8", timeout: 30000 });
    assert.equal(output.trim(), "42");
    console.log(`tsx: TypeScript execution OK on ${process.arch}`);

    const requireApp = createRequire("/app/package.json");
    for (const name of [ "tar", "tar-v8", "node-gyp" ]) {
        assert.throws(() => requireApp.resolve(name), { code: "MODULE_NOT_FOUND" });
    }
    console.log("Native archive build dependencies: absent from runtime");
    const sdk = requireApp("@1password/sdk");
    assert.equal(typeof sdk.createClient, "function");
    const fixtureSecrets = [{ name: "SMOKE_SECRET", value: "fixture-value", concealed: false }];
    const client = new sdk.Client({ id: "smoke", async invoke(config) {
        assert.equal(config.invocation.parameters.name, "EnvironmentsListSecrets");
        assert.deepEqual(config.invocation.parameters.parameters, {
            environment_name_id: "smoke-environment", reveal: true,
        });
        return JSON.stringify(fixtureSecrets);
    } });
    assert.deepEqual(await client.environments.listSecrets("smoke-environment", true), fixtureSecrets);
    console.log("1Password : chargement SDK/WASM et contrat listSecrets OK");
    const sqlite = requireApp("@louislam/sqlite3");
    const pty = requireApp("@homebridge/node-pty-prebuilt-multiarch");
    const directory = mkdtempSync(join(tmpdir(), "dockge-native-smoke-"));
    let database;
    try {
        database = await new Promise((resolve, reject) => {
            const db = new sqlite.Database(join(directory, "test.sqlite"), error => error ? reject(error) : resolve(db));
        });
        await new Promise((resolve, reject) => database.exec("CREATE TABLE smoke (value INTEGER); INSERT INTO smoke VALUES (42)", error => error ? reject(error) : resolve()));
        const row = await new Promise((resolve, reject) => database.get("SELECT value FROM smoke", (error, result) => error ? reject(error) : resolve(result)));
        assert.deepEqual(row, { value: 42 });
        console.log("sqlite3 : création, écriture et lecture OK");
        await new Promise((resolve, reject) => {
            const terminal = pty.spawn("/bin/sh", [ "-c", "printf dockge-pty-ok" ], {
                name: "xterm", cols: 80, rows: 24, cwd: directory, env: { PATH: "/usr/bin:/bin", TERM: "xterm" },
            });
            let output = "";
            let exitCode;
            const timer = setTimeout(() => {
                terminal.kill();
                reject(new Error("node-pty : délai dépassé"));
            }, 10000);
            const check = () => {
                if (exitCode !== undefined && exitCode !== 0) {
                    clearTimeout(timer);
                    reject(new Error(`node-pty : code de sortie ${exitCode}`));
                } else if (exitCode === 0 && output.includes("dockge-pty-ok")) {
                    clearTimeout(timer);
                    resolve();
                }
            };
            terminal.onData(data => { output += data; check(); });
            terminal.onExit(event => { exitCode = event.exitCode; check(); });
        });
        console.log("node-pty : création du PTY, sortie du shell et fermeture OK");
    } finally {
        if (database) await new Promise((resolve, reject) => database.close(error => error ? reject(error) : resolve()));
        rmSync(directory, { recursive: true, force: true });
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
