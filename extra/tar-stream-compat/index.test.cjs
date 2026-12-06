/* eslint-disable @typescript-eslint/no-require-imports -- Native installers load this adapter through CommonJS. */
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = fs.promises;
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { gzipSync } = require("node:zlib");
const tar = require("./index.cjs");

async function directory(t) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), "dockge-tar8-"));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    const out = path.join(root, "out");
    await fsp.mkdir(out);
    return { root, out };
}

// Independent, small ustar fixtures; no resource-exhaustion payloads.
function archive(name, body = Buffer.from("fixture")) {
    const header = Buffer.alloc(512);
    header.write(name);
    header.write("0000644\0", 100); header.write("0000000\0", 108); header.write("0000000\0", 116);
    header.write(body.length.toString(8).padStart(11, "0") + "\0", 124);
    header.write("00000000000\0", 136); header.fill(32, 148, 156);
    header.write("0", 156); header.write("ustar\0", 257); header.write("00", 263);
    const sum = header.reduce((a, b) => a + b, 0);
    header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
    return Buffer.concat([header, body, Buffer.alloc((512 - body.length % 512) % 512), Buffer.alloc(1024)]);
}

test("stream extraction waits for disk writes, strips paths and reports entries", async t => {
    const { out } = await directory(t);
    const entries = [];
    await pipeline(Readable.from([gzipSync(archive("root/test.txt"))]), tar.extract({
        cwd: out, strip: 1, onentry: entry => entries.push(entry.path),
    }));
    assert.equal(await fsp.readFile(path.join(out, "test.txt"), "utf8"), "fixture");
    assert.deepEqual(entries, ["root/test.txt"]);
});

test("file extraction supports SQLite synchronous mode and asynchronous filters", async t => {
    const { root, out } = await directory(t);
    const file = path.join(root, "fixture.tgz");
    await fsp.writeFile(file, gzipSync(archive("test.txt")));
    tar.extract({ file, cwd: out, sync: true });
    assert.equal(fs.readFileSync(path.join(out, "test.txt"), "utf8"), "fixture");
    await fsp.unlink(path.join(out, "test.txt"));
    await tar.extract({ file, cwd: out, filter: () => false });
    assert.equal(fs.existsSync(path.join(out, "test.txt")), false);
});

test("node-pre-gyp archive creation callback reports completion", async t => {
    const { root, out } = await directory(t);
    await fsp.writeFile(path.join(root, "module.node"), "mock binary");
    const file = path.join(root, "binary.tgz");
    await new Promise((resolve, reject) => tar.create({ cwd: root, file, gzip: true }, ["module.node"],
        error => error ? reject(error) : resolve()));
    await tar.extract({ file, cwd: out });
    assert.equal(await fsp.readFile(path.join(out, "module.node"), "utf8"), "mock binary");
});

test("corrupt archives reject the pipeline without a detached rejection", async t => {
    const { out } = await directory(t);
    await assert.rejects(pipeline(Readable.from([Buffer.from("invalid archive")]), tar.extract({ cwd: out, strict: true })));
});

test("tar 8 path traversal protection is preserved", async t => {
    const { root, out } = await directory(t);
    await assert.rejects(pipeline(Readable.from([archive("../escape.txt")]), tar.extract({ cwd: out, strict: true })));
    assert.equal(fs.existsSync(path.join(root, "escape.txt")), false);
});

test("decompression limit is passed through to tar 8", async t => {
    const { out } = await directory(t);
    const compressed = gzipSync(archive("zeros", Buffer.alloc(256 * 1024)));
    await assert.rejects(pipeline(Readable.from([compressed]), tar.extract({
        cwd: out, strict: true, maxDecompressionRatio: 2,
    })));
});

test("source errors reject extraction", async t => {
    const { out } = await directory(t);
    const source = Readable.from((async function* () { yield Buffer.alloc(128); throw new Error("source failed"); })());
    await assert.rejects(pipeline(source, tar.extract({ cwd: out })), /source failed/);
});

test("trailing bytes do not leave a stalled pipeline", { timeout: 5000 }, async t => {
    const { out } = await directory(t);
    const source = Readable.from((async function* () {
        yield archive("test.txt");
        for (let i = 0; i < 32; i++) yield Buffer.alloc(65536);
    })());
    await pipeline(source, tar.extract({ cwd: out }));
    assert.equal(await fsp.readFile(path.join(out, "test.txt"), "utf8"), "fixture");
});


test("all native installers resolve the audited adapter", () => {
    const { createRequire } = require("node:module");
    for (const name of ["@louislam/sqlite3", "@mapbox/node-pre-gyp", "node-gyp"]) {
        const requireInstaller = createRequire(require.resolve(name + "/package.json"));
        assert.equal(requireInstaller("tar").extract, tar.extract);
    }
    assert.equal(require("tar-v8/package.json").name, "tar");
    assert.ok(Number(require("tar-v8/package.json").version.split(".")[0]) >= 8);
});
