import { crc32 } from "node:zlib";

const pngPrefix = "data:image/png;base64,";
const maxSize = 128 * 1024;

function isIcon(icon: string): boolean {
    if (!icon.startsWith(pngPrefix) || icon.length > pngPrefix.length + Math.ceil(maxSize / 3) * 4) {
        return false;
    }
    const encoded = icon.slice(pngPrefix.length);
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length > maxSize || bytes.length < 45 || bytes.toString("base64") !== encoded
        || bytes.toString("hex", 0, 8) !== "89504e470d0a1a0a") {
        return false;
    }
    // Only bounded, static PNGs. Reject invalid chunks and trailing payloads.
    let pixels = false;
    for (let offset = 8; offset + 12 <= bytes.length;) {
        const length = bytes.readUInt32BE(offset);
        const end = offset + 8 + length;
        if (end + 4 > bytes.length || crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) {
            return false;
        }
        const type = bytes.toString("latin1", offset + 4, offset + 8);
        if (offset === 8) {
            if (type !== "IHDR" || length !== 13) {
                return false;
            }
            const width = bytes.readUInt32BE(16);
            const height = bytes.readUInt32BE(20);
            if (!width || !height || width > 512 || height > 512) {
                return false;
            }
        } else if (type === "IHDR" || type === "acTL") {
            return false;
        } else if (type === "IDAT" && length) {
            pixels = true;
        } else if (type === "IEND") {
            return pixels && !length && end + 4 === bytes.length;
        }
        offset = end + 4;
    }
    return false;
}

/** Never expose unrelated settings or external URLs before sign-in. */
export function publicBranding(input: unknown) {
    if (!input || typeof input !== "object") {
        return null;
    }
    const { name, icon } = input as Record<string, unknown>;
    if (typeof name !== "string" || name.length > 64 || /[\p{Cc}\p{Cf}]/u.test(name)
        || typeof icon !== "string" || (icon && !isIcon(icon))) {
        return null;
    }
    return { name: name.trim(),
        icon };
}
