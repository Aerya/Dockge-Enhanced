import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { copyVolumePath } from "./volume-path";

const source = "/mnt/user data/volumes/été #1/_data";

function fixture(writeText?: (text: string) => Promise<void>, fallback = false) {
    const events: string[] = [];
    const element = {
        textContent: source,
        isConnected: true,
        ownerDocument: {
            defaultView: { navigator: { clipboard: writeText && { writeText } } },
            getSelection: () => ({
                selectAllChildren: (node: HTMLElement) => events.push(node.textContent!),
                removeAllRanges: () => events.push("clear"),
            }),
            execCommand: (command: string) => {
                events.push(command);
                return fallback;
            },
        },
    } as unknown as HTMLElement;
    return { events,
        element };
}

test("copies the exact Docker source without the volume name or destination", async () => {
    const copied: string[] = [];
    const f = fixture(async text => {
        copied.push(text);
    });
    assert.equal(await copyVolumePath(f.element), true);
    assert.deepEqual(copied, [ source ]);
    assert.deepEqual(f.events, []);
});

test("HTTP fallback copies the selected path and clears the selection on success", async () => {
    const f = fixture(undefined, true);
    assert.equal(await copyVolumePath(f.element), true);
    assert.deepEqual(f.events, [ source, "copy", "clear" ]);
});

test("denied copy leaves the path selected for manual copying", async () => {
    const f = fixture(async () => {
        throw new Error("denied");
    });
    assert.equal(await copyVolumePath(f.element), false);
    assert.deepEqual(f.events, [ source, "copy" ]);
});

test("empty paths do not change the clipboard", async () => {
    const f = fixture();
    f.element.textContent = "";
    assert.equal(await copyVolumePath(f.element), false);
    assert.deepEqual(f.events, []);
});

test("host path controls and news are localized", () => {
    for (const locale of [ "en", "fr", "de", "es", "zh-CN", "zh-TW" ]) {
        const messages = JSON.parse(readFileSync(new URL(`../lang/${locale}.json`, import.meta.url), "utf8"));
        for (const key of [ "volumeHostPath", "volumeCopyPath", "volumePathCopied", "volumePathCopyManual", "releaseNews.item.volumeHostPath" ]) {
            assert.ok(messages[key]?.trim(), locale + " " + key);
        }
    }
});
