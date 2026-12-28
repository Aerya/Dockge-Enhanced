import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { publicBranding } from "./branding";

const prefix = "data:image/png;base64,";
const png = readFileSync(new URL("../frontend/public/icon-192x192.png", import.meta.url));

test("public identity keeps only the two display fields and supports a full reset", () => {
    const icon = prefix + png.toString("base64");
    assert.deepEqual(publicBranding({ name: "  Maison  ",
        icon,
        unrelated: true }), { name: "Maison",
        icon });
    assert.deepEqual(publicBranding({ name: "",
        icon: "" }), { name: "",
        icon: "" });
    for (const name of [ null, 2, "x".repeat(65), "hello\nworld", "abc\u202e" ]) {
        assert.equal(publicBranding({ name,
            icon }), null);
    }
});

test("reject remote icons, SVG, oversized, malformed or truncated data and trailing bytes", () => {
    for (const icon of [ "https://example.org/logo", "data:image/svg+xml;base64,PHN2Zy8+",
        prefix + "A".repeat(200000), prefix + png.subarray(0, -1).toString("base64"),
        prefix + Buffer.concat([ png, png ]).toString("base64"), prefix + Buffer.alloc(55).toString("base64") ]) {
        assert.equal(publicBranding({ name: "test",
            icon }), null);
    }
    const broken = Buffer.from(png);
    broken[40] ^= 1;
    assert.equal(publicBranding({ name: "test",
        icon: prefix + broken.toString("base64") }), null);
});
