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
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import { library } from "@fortawesome/fontawesome-svg-core";
import { faDatabase } from "@fortawesome/free-solid-svg-icons";
library.add(faDatabase);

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

test("Portabase uses the Zerobyte header and disabled switch, with configuration hidden by default", async () => {
    for (const locale of [ "fr", "en", "de", "es", "zh-CN" ]) {
        const messages = JSON.parse(readFileSync(new URL(`./lang/${locale}.json`, import.meta.url), "utf8"));
        const app = createSSRApp(module.exports.default);
        app.component("FontAwesomeIcon", FontAwesomeIcon);
        app.use(createI18n({ legacy: false,
            locale,
            messages: { [locale]: messages } }));
        const html = await renderToString(app);
        assert.match(html, /<section[^>]*class="shadow-box big-padding mb-4"[^>]*aria-label="Portabase"/);
        assert.match(html, /<h5 class="settings-subheading mb-0">/);
        assert.match(html, /id="portabase-enabled"[^>]*role="switch"[^>]*aria-expanded="false"/);
        assert.ok(html.includes(messages.portabase.title));
        assert.ok(html.includes(messages["watcher.zerobyte.enable"]));
        assert.doesNotMatch(html, /<summary/);
        assert.doesNotMatch(html, /id="portabase-(?:url|install-url|content)"/);
    }
});
