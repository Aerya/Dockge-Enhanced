import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { publicBranding } from "../../backend/branding";
import { readBrandIcon } from "./branding-icon";

const png = readFileSync(new URL("../public/icon-192x192.png", import.meta.url));

function jpeg(width: number) {
    const header = Buffer.from("ffd8ffe000040000ffc20008080001000101", "hex");
    header.writeUInt16BE(width, 15);
    return new File([ header ], "logo.jpg", { type: "image/jpeg" });
}

function webp(frame: string, width: number, animated = false) {
    const header = Buffer.alloc(30);
    header.write("RIFF");
    header.write("WEBP" + frame, 8);
    if (frame === "VP8 ") {
        header.writeUInt16LE(width, 26);
        header.writeUInt16LE(1, 28);
    } else if (frame === "VP8L") {
        header.writeUInt32LE(width - 1, 21);
    } else {
        header[20] = animated ? 2 : 0;
        header.writeUInt16LE(width - 1, 24);
    }
    return new File([ header ], "logo.webp", { type: "image/webp" });
}

test("reject oversized, animated, truncated and mislabeled sources before decoding", async () => {
    const invalid = [
        jpeg(513), webp("VP8 ", 513), webp("VP8X", 513), webp("VP8L", 513), webp("VP8X", 10, true),
        new File([ png ], "wrong.jpg", { type: "image/jpeg" }),
        new File([ "<svg/>" ], "unsafe.svg", { type: "image/svg+xml" }),
        new File([ png.subarray(0, 10) ], "truncated.png", { type: "image/png" }),
        new File([ png, Buffer.alloc(128 * 1024) ], "large.png", { type: "image/png" }),
    ];
    for (const file of invalid) {
        await assert.rejects(readBrandIcon(file), err => err instanceof RangeError ||
            (err instanceof Error && err.message.startsWith("Invalid logo")));
    }
});

test("convert JPEG and WebP only, recheck PNG size and release bitmaps on failure", async t => {
    const original = new File([ png ], "logo.png", { type: "image/png" });
    let encoded: Blob | null = original;
    let draws = 0;
    let closed = 0;
    const canvas = {
        getContext: () => ({ drawImage: () => draws++ }),
        toBlob: (callback: BlobCallback, type: string) => {
            assert.equal(type, "image/png");
            callback(encoded);
        },
    };
    const browser = {
        createImageBitmap: async () => ({ width: 192,
            height: 192,
            close: () => closed++ }),
        document: { createElement: () => canvas },
        FileReader: class {
            result = "";
            onload!: () => void;
            async readAsDataURL(blob: Blob) {
                this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`;
                this.onload();
            }
        },
    };
    Object.assign(globalThis, browser);
    t.after(() => {
        for (const key of Object.keys(browser)) {
            Reflect.deleteProperty(globalThis, key);
        }
    });
    const expected = await readBrandIcon(original);
    assert.equal(draws, 0);
    for (const source of [ jpeg(512), webp("VP8 ", 512), webp("VP8L", 512), webp("VP8X", 512) ]) {
        const icon = await readBrandIcon(source);
        assert.equal(icon, expected);
        assert.ok(publicBranding({ name: "test",
            icon }));
    }
    assert.equal(draws, 4);
    encoded = new Blob([ Buffer.alloc(128 * 1024 + 1) ], { type: "image/png" });
    await assert.rejects(readBrandIcon(jpeg(10)), /Invalid PNG size/);
    encoded = null;
    await assert.rejects(readBrandIcon(jpeg(10)), /Invalid PNG size/);
    assert.equal(closed, 7);
});
