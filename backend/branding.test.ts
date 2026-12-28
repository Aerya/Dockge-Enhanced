import { crc32 } from "node:zlib";
import { Settings } from "./settings";
import { DockgeServer } from "./dockge-server";
import type { Socket } from "socket.io";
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

test("reject a corrupted IDAT stream even with valid chunk checksums", () => {
    const broken = Buffer.from(png);
    const type = broken.indexOf("IDAT", 8, "latin1");
    assert.ok(type > 8);
    const end = type + 4 + broken.readUInt32BE(type - 4);
    broken.fill(0, type + 4, end);
    broken.writeUInt32BE(crc32(broken.subarray(type, end)), end);
    assert.equal(publicBranding({ name: "test",
        icon: prefix + broken.toString("base64") }), null);
});

test("a save during the public info request cannot be superseded by an old identity", async t => {
    const server = Object.create(DockgeServer.prototype) as DockgeServer;
    server.branding = { name: "old",
        icon: "" };
    t.mock.method(Settings, "getSettings", async () => ({}));
    t.mock.method(Settings, "get", async (key: string) => {
        if (key === "primaryHostname") {
            server.branding = { name: "new",
                icon: "" };
        }
        return null;
    });
    let payload: unknown;
    await server.sendInfo({ emit: (_event: string, value: { branding: unknown }) => {
        payload = value.branding;
    } } as unknown as Socket, true);
    assert.deepEqual(payload, { name: "new",
        icon: "" });
});
