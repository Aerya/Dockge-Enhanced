import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { parse, compileScript } from "@vue/compiler-sfc";
import { transformSync } from "esbuild";
import { createSSRApp } from "vue";
import { renderToString } from "@vue/server-renderer";
import { createI18n } from "vue-i18n";

const source = readFileSync(new URL("./components/backup/BackupPortabase.vue", import.meta.url), "utf8");
const { descriptor } = parse(source);
const compiled = compileScript(descriptor, { id: "portabase-test",
    inlineTemplate: true });
const js = transformSync(compiled.content, { loader: "ts",
    format: "cjs" }).code;
const nativeRequire = createRequire(import.meta.url);
const module = { exports: {} as { default: object } };
runInNewContext(js, { module,
    exports: module.exports,
    require: (id: string) => {
        if (id === "vue-router") {
            return { useRouter: () => ({ push: () => {
                throw new Error("Unexpected navigation");
            } }) };
        }
        if (id === "./shared") {
            return { api: () => {
                throw new Error("Unexpected API call");
            } };
        }
        if (id.endsWith("portabase-compose")) {
            return { portabaseComposeDraft: () => {
                throw new Error("Unexpected install");
            } };
        }
        return nativeRequire(id);
    } });

test("Portabase starts collapsed with a translated optional title, linked introduction and install choice", async () => {
    for (const locale of [ "fr", "en", "de", "es", "zh-CN" ]) {
        const messages = JSON.parse(readFileSync(new URL(`./lang/${locale}.json`, import.meta.url), "utf8"));
        const app = createSSRApp(module.exports.default);
        app.use(createI18n({ legacy: false,
            locale,
            messages: { [locale]: messages } }));
        const html = await renderToString(app);
        assert.match(html, /<details[^>]*>/);
        assert.doesNotMatch(html, /<details[^>]*\bopen(?:=|\s|>)/);
        assert.ok(html.includes(messages.portabase.title));
        assert.match(html, /href="https:\/\/github.com\/Portabase\/portabase"[^>]*>Portabase<\/a>/);
        assert.ok(html.includes(messages.portabase.installNew));
        assert.doesNotMatch(html, /id="portabase-install-url"/);
    }
});
