const maxBytes = 128 * 1024;

function checkDimensions(width: number, height: number) {
    if (!width || !height || width > 512 || height > 512) {
        throw new Error("Invalid logo dimensions");
    }
}

// Bound the raster before decoding it. Truncated headers throw on DataView reads.
function checkHeader(type: string, bytes: DataView) {
    if (type === "image/png" && bytes.getUint32(0) === 0x89504e47 && bytes.getUint32(4) === 0x0d0a1a0a) {
        return checkDimensions(bytes.getUint32(16), bytes.getUint32(20));
    }
    if (type === "image/jpeg" && bytes.getUint16(0) === 0xffd8) {
        // Skip metadata segments until the baseline, extended or progressive frame.
        let offset = 2;
        while (bytes.getUint8(offset++) === 0xff) {
            while (bytes.getUint8(offset) === 0xff) {
                offset++;
            }
            const marker = bytes.getUint8(offset++);
            const length = bytes.getUint16(offset);
            if (length < 2 || offset + length > bytes.byteLength || marker === 0xda || marker === 0xd9) {
                break;
            }
            if (marker >= 0xc0 && marker <= 0xc2 && length >= 8) {
                return checkDimensions(bytes.getUint16(offset + 5), bytes.getUint16(offset + 3));
            }
            offset += length;
        }
    }
    if (type === "image/webp" && bytes.getUint32(0) === 0x52494646 && bytes.getUint32(8) === 0x57454250) {
        // WebP uses little-endian sizes and three distinct frame headers.
        switch (bytes.getUint32(12)) {
            case 0x56503820: // VP8
                return checkDimensions(bytes.getUint16(26, true) & 0x3fff, bytes.getUint16(28, true) & 0x3fff);
            case 0x5650384c: { // VP8L
                const size = bytes.getUint32(21, true);
                return checkDimensions(1 + (size & 0x3fff), 1 + ((size >>> 14) & 0x3fff));
            }
            case 0x56503858: // VP8X
                if (!(bytes.getUint8(20) & 2)) { // Reject animations.
                    return checkDimensions(1 + (bytes.getUint32(23, true) >>> 8), 1 + (bytes.getUint32(26, true) >>> 8));
                }
        }
    }
    throw new Error("Invalid logo format");
}

export async function readBrandIcon(file: File): Promise<string> {
    if (!file.size || file.size > maxBytes) {
        throw new Error("Invalid logo size");
    }
    checkHeader(file.type, new DataView(await file.arrayBuffer()));
    const bitmap = await createImageBitmap(file);
    try {
        checkDimensions(bitmap.width, bitmap.height);
        // Keep original PNGs byte-for-byte for the server's structural validation.
        let png: Blob | null = file;
        if (file.type !== "image/png") {
            const canvas = document.createElement("canvas");
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            const context = canvas.getContext("2d");
            if (!context) {
                throw new Error("Cannot draw logo");
            }
            context.drawImage(bitmap, 0, 0);
            png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
        }
        if (!png || png.size > maxBytes) {
            throw new Error("Invalid PNG size");
        }
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(png);
        });
    } finally {
        bitmap.close();
    }
}
