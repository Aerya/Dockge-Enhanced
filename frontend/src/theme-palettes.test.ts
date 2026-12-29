import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compile, createSSRApp } from "vue";
import { renderToString } from "@vue/server-renderer";
import { DARK_PALETTES, LIGHT_PALETTES, normalizePalette } from "./theme-palettes";

test("keeps only palettes compatible with the selected light or dark mode", () => {
    assert.equal(normalizePalette("cat-latte", "light"), "cat-latte");
    assert.equal(normalizePalette("cat-mocha", "dark"), "cat-mocha");
    assert.equal(normalizePalette("cat-mocha", "light"), "default");
    assert.equal(normalizePalette("cat-latte", "dark"), "default");
    assert.equal(normalizePalette("unknown", "dark"), "default");
    assert.equal(normalizePalette(null, "light"), "default");
});

test("AutoLog is opt-in and selectable independently for day and night in Appearance", async () => {
    const source = readFileSync(new URL("./components/settings/Appearance.vue", import.meta.url), "utf8");
    for (const [ period, tone ] of [[ "day", "light" ], [ "night", "dark" ]] as const) {
        const root = { dayPalette: "default",
            nightPalette: "default" };
        const template = source.match(new RegExp(`<select id="${period}-palette"[\\s\\S]*?</select>`))?.[0];
        assert.ok(template);
        const render = compile(template);
        let update: ((value: string) => void) | undefined;
        const app = createSSRApp({
            render() {
                const vnode = render({ $root: root,
                    lightPalettes: LIGHT_PALETTES,
                    darkPalettes: DARK_PALETTES,
                    $t: (key: string) => key }, []);
                update = vnode.props!["onUpdate:modelValue"];
                return vnode;
            },
        });
        const html = await renderToString(app);
        assert.equal(html.match(/themePalette\.autolog/g)?.length, 1);
        assert.ok(update);
        update(normalizePalette("autolog", tone));
        assert.equal(root.dayPalette, period === "day" ? "autolog" : "default");
        assert.equal(root.nightPalette, period === "night" ? "autolog" : "default");
        update("default");
        assert.equal(root.dayPalette, root.nightPalette);
    }
});

test("AutoLog has a name and a localized announcement in each supported catalogue", () => {
    for (const locale of [ "en", "fr", "de", "es", "ru", "zh-CN", "zh-TW" ]) {
        const lang = JSON.parse(readFileSync(new URL(`./lang/${locale}.json`, import.meta.url), "utf8"));
        assert.equal(lang["themePalette.autolog"], "AutoLog");
        assert.match(lang["releaseNews.item.autolog"], /AutoLog/);
    }
});
