import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { INTERFACE_TEMPLATES, normalizeTemplate, paletteKey, readPalettes, readSidebarWidths, readStackPanels, resolveSidebarWidth, sidebarWidthKey, stackPanelKey } from "./interface-template";
import { DARK_PALETTES, LIGHT_PALETTES } from "./theme-palettes";

test("the classic layout and its existing palette keys remain the default", () => {
    assert.equal(normalizeTemplate(null), "classic");
    assert.equal(normalizeTemplate("unknown"), "classic");
    assert.equal(paletteKey("classic", "day"), "dayPalette");
    assert.equal(paletteKey("classic", "night"), "nightPalette");
    const settings = new Map([[ "dayPalette", "cat-latte" ], [ "nightPalette", "nord" ]]);
    const pairs = readPalettes({ getItem: key => settings.get(key) ?? null });
    assert.deepEqual(pairs.orbit, pairs.classic);
    pairs.orbit.day = "autolog";
    assert.equal(pairs.classic.day, "cat-latte");
    assert.equal(pairs.console.day, "cat-latte");
});

test("saved day and night colors are isolated by layout and validated by mode", () => {
    const settings = new Map<string, string>();
    INTERFACE_TEMPLATES.forEach((view, i) => {
        assert.equal(normalizeTemplate(view), view);
        settings.set(paletteKey(view, "day"), LIGHT_PALETTES[i + 1]);
        settings.set(paletteKey(view, "night"), DARK_PALETTES[i + 2]);
    });
    assert.equal(settings.size, 6);
    const storage = { getItem: (key: string) => settings.get(key) ?? null };
    const pairs = readPalettes(storage);
    INTERFACE_TEMPLATES.forEach((view, i) => {
        assert.equal(pairs[view].day, LIGHT_PALETTES[i + 1]);
        assert.equal(pairs[view].night, DARK_PALETTES[i + 2]);
    });
    settings.set(paletteKey("console", "day"), "dracula");
    settings.set(paletteKey("console", "night"), "solarized-light");
    assert.deepEqual(readPalettes(storage).console, { day: "default",
        night: "default" });
});

test("both custom layouts show stacks by default even if the classic sidebar is collapsed", () => {
    const settings = new Map<string, string>([[ "stackSidebarCollapsed", "true" ]]);
    const read = () => readStackPanels({ getItem: key => settings.get(key) ?? null });
    assert.deepEqual(read(), { orbit: true,
        console: true });
    settings.set(stackPanelKey("orbit"), "false");
    assert.deepEqual(read(), { orbit: false,
        console: true });
    settings.set(stackPanelKey("console"), "false");
    settings.set(stackPanelKey("orbit"), "true");
    assert.deepEqual(read(), { orbit: true,
        console: false });
    assert.equal(settings.get("stackSidebarCollapsed"), "true");
});

test("an explicit shared preference is preserved until the user changes each layout", () => {
    const settings = new Map<string, string>([[ "stackPanelOpen", "false" ]]);
    const read = () => readStackPanels({ getItem: key => settings.get(key) ?? null });
    assert.deepEqual(read(), { orbit: false,
        console: false });
    settings.set(stackPanelKey("console"), "true");
    assert.deepEqual(read(), { orbit: false,
        console: true });
    settings.set(stackPanelKey("orbit"), "invalid");
    assert.equal(read().orbit, true);
});

test("layouts inherit the classic width and density until individually resized", () => {
    const settings = new Map<string, string>([[ "stackPanelWidth", "38" ]]);
    const read = () => readSidebarWidths({ getItem: key => settings.get(key) ?? null });
    assert.equal(sidebarWidthKey("classic"), "stackSidebarWidth");
    assert.equal(new Set(INTERFACE_TEMPLATES.map(sidebarWidthKey)).size, 3);
    for (const layout of INTERFACE_TEMPLATES) {
        assert.equal(resolveSidebarWidth(read(), layout, false), 25);
        assert.equal(resolveSidebarWidth(read(), layout, true), 19);
    }
    settings.set("stackSidebarWidth", "31");
    const widths = read();
    assert.equal(resolveSidebarWidth(widths, "orbit", true), 31);
    assert.equal(resolveSidebarWidth(widths, "console", false), 31);
    widths.orbit = 22;
    widths.classic = 33;
    assert.equal(resolveSidebarWidth(widths, "orbit", false), 22);
    assert.equal(resolveSidebarWidth(widths, "console", false), 33);
});

test("saved widths round-trip independently and resetting one restores classic inheritance", () => {
    const settings = new Map<string, string>();
    const read = () => readSidebarWidths({ getItem: key => settings.get(key) ?? null });
    const target = { classic: 27,
        orbit: 18,
        console: 40 };
    for (const layout of INTERFACE_TEMPLATES) {
        settings.set(sidebarWidthKey(layout), String(target[layout]));
    }
    assert.deepEqual(read(), target);
    settings.delete(sidebarWidthKey("orbit"));
    assert.equal(resolveSidebarWidth(read(), "orbit", false), 27);
    assert.equal(resolveSidebarWidth(read(), "console", false), 40);
    settings.set(sidebarWidthKey("classic"), "NaN");
    settings.set(sidebarWidthKey("orbit"), "4");
    settings.set(sidebarWidthKey("console"), "120");
    assert.equal(resolveSidebarWidth(read(), "classic", true), 19);
    assert.equal(resolveSidebarWidth(read(), "orbit", false), 18);
    assert.equal(resolveSidebarWidth(read(), "console", false), 40);
});

test("layout labels and dashboard controls are translated in all supported locales", () => {
    const translations = (lang: string) => JSON.parse(readFileSync(new URL("./lang/" + lang + ".json", import.meta.url), "utf8"));
    const keys = Object.keys(translations("en")).filter(key => key.startsWith("views."));
    for (const lang of [ "en", "fr", "de", "es", "ru", "zh-CN", "zh-TW" ]) {
        const labels = translations(lang);
        for (const key of [ ...keys, ...INTERFACE_TEMPLATES.map(name => "views." + name) ]) {
            assert.ok(labels[key]?.trim(), lang + ": " + key);
        }
    }
});
