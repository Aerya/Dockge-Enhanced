/* eslint-disable @typescript-eslint/no-require-imports -- Native installers load this adapter through CommonJS. */
"use strict";

// Only the APIs used by sqlite3, node-gyp and node-pre-gyp are adapted.
// All archive parsing, path checks and decompression limits belong to tar 8.
const tar = require("tar-v8");
const { PassThrough, Writable } = require("node:stream");

function optionsForV8(options) {
    const { onentry, ...optionsV8 } = options;
    delete optionsV8.sync;
    if (onentry && !optionsV8.onEntry) optionsV8.onEntry = onentry;
    return optionsV8;
}

function extract(options = {}, files) {
    const optionsV8 = optionsForV8(options);
    if (options.sync) return tar.extractSync(optionsV8, files);
    if (options.file || options.input) return tar.extract(optionsV8, files);

    const input = new PassThrough();
    const iterator = input.iterator({ destroyOnReturn: false });
    const source = {
        [Symbol.asyncIterator]() { return this; },
        next() { return iterator.next(); },
        async return() {
            // tar 8 stops at EOF. Consume remaining transport bytes without
            // buffering them or cancelling an in-flight Node write callback.
            await iterator.return();
            input.resume();
            return { done: true, value: undefined };
        },
    };
    const completion = tar.extract({ ...optionsV8, input: source }, files);
    const output = new Writable({
        write(chunk, encoding, callback) {
            input.write(chunk, encoding, callback);
        },
        final(callback) {
            input.end();
            // A successful pipeline means that extraction, not just input, ended.
            completion.then(() => callback(), callback);
        },
        destroy(error, callback) {
            input.destroy(error || undefined);
            callback(error);
        },
    });
    input.on("error", error => output.destroy(error));
    completion.catch(error => output.destroy(error));
    return output;
}

function create(options = {}, files, callback) {
    const optionsV8 = optionsForV8(options);
    if (options.sync) return tar.createSync(optionsV8, files);
    const result = tar.create(optionsV8, files);
    if (callback) {
        if (!options.file) throw new TypeError("Callback requires an archive file");
        result.then(() => callback(), callback);
    }
    return result;
}

module.exports = { extract, x: extract, create, c: create };
