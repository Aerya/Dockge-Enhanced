import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createI18n } from "vue-i18n";
import ts from "typescript";
import { localizeCleanupResult, localizeServerMessage, localizeServerResponse, serverMessageTemplates } from "./server-message";

for (const lang of [ "fr", "en", "de", "es", "zh-CN" ]) {
    const text = readFileSync(new URL(`./lang/${lang}.json`, import.meta.url), "utf8");
    const dictionary: Record<string, string> = JSON.parse(text);
    const i18n = createI18n({ legacy: false,
        locale: lang,
        messages: { [lang]: dictionary } });
    const translate = (key: string, values: Record<string, string | number> = {}) => i18n.global.te(key) ? i18n.global.t(key, values) : key;
    test(`${lang}: messages from local and older linked instances are localized without changing payloads`, () => {
        for (const message of [ "Chemin invalide", "Fenêtre de rollback expirée (24h dépassées)", "Webhook fonctionnel !", "Un backup Restic est déjà en cours", "Aucun fichier sélectionné" ]) {
            assert.ok(dictionary[message]);
            const response = { ok: false,
                message,
                data: { path: message,
                    count: 4 } };
            const result = localizeServerResponse(response, translate);
            assert.equal(result.message, dictionary[message]);
            if (lang !== "fr") {
                assert.notEqual(result.message, message);
            }
            assert.equal(result.data, response.data);
            assert.equal(response.message, message, "do not mutate persisted/API data");
        }
        assert.equal(localizeServerMessage("Réseau utilisé par 3 conteneur(s)", translate), translate("serverMessage.networkUsed", { count: 3 }));
        const conjunction = translate("serverMessage.and");
        assert.equal(localizeServerMessage("key et digest requis", translate), translate("serverMessage.required", { fields: `key ${conjunction} digest`,
            detail: "" }));
        for (const raw of [ "Error response from daemon: network abc not found", "/backup/Chemin invalide", "Fichier utilisateur : Chemin invalide", "" ]) {
            assert.equal(localizeServerMessage(raw, translate), raw);
        }
        assert.deepEqual(localizeServerResponse({ msg: { key: "access.denied" } }, translate), { msg: { key: "access.denied" } });
        const keys = [ ...text.matchAll(/^ {4}("(?:[^"\\]|\\.)*"):/gm) ].map(match => JSON.parse(match[1]) as string);
        assert.equal(new Set(keys).size, keys.length, "no duplicate translation keys");
    });
}

const english: Record<string, string> = JSON.parse(readFileSync(new URL("./lang/en.json", import.meta.url), "utf8"));
const enI18n = createI18n({ legacy: false,
    locale: "en",
    messages: { en: english } });
const en = (key: string, values: Record<string, string | number> = {}) => enI18n.global.te(key) ? enI18n.global.t(key, values) : key;

test("English validation errors translate complete field lists and diagnostic prefixes", () => {
    for (const [ source, expected ] of [
        [ "amount et unit sont requis", "amount and unit required" ],
        [ "registry, username et token requis", "registry, username and token required" ],
        [ "key requis (format: stack::image)", "key required (format: stack::image)" ],
        [ "Error: Aperçu obligatoire avant application", "Error: Preview required before applying" ],
        [ "historyEnabled doit être un booléen", "historyEnabled must be a boolean" ],
        [ "Nom de réseau invalide", "Invalid network name" ],
    ]) {
        assert.equal(localizeServerMessage(source, en), expected);
    }
});

for (const template of serverMessageTemplates) {
    test(`English diagnostic template: ${template}`, () => {
        assert.ok(Object.hasOwn(english, template), "every diagnostic template has an English translation");
        const values: Record<string, string> = {};
        const source = template.replace(/\{([a-zA-Z]+)\}/g, (_token, field: string) => {
            values[field] = field === "detail" ? "Chemin invalide" : `user@host/Terminé-${field}:tag {literal}`;
            return values[field];
        });
        const expected = en(template, { ...values,
            ...(values.detail ? { detail: "Invalid path" } : {}) });
        assert.equal(localizeServerMessage(source, en), expected);
    });
}

test("English cleanup results preserve resource names and raw Docker output", () => {
    for (const [ source, expected ] of [
        [ "Terminé", "Completed" ],
        [ "Terminé avec erreurs", "Completed with errors" ],
        [ "Exclu", "Excluded" ],
        [ "Reporté : un build Docker est en cours", "Deferred: a Docker build is in progress" ],
        [ "Échec : Error: Chemin invalide", "Failed: Error: Invalid path" ],
        [ "0 supprimé(s)", "0 removed" ],
        [ "2 supprimé(s) : Chemin invalide, user@host", "2 removed : Chemin invalide, user@host" ],
    ]) {
        assert.equal(localizeCleanupResult(source, en), expected);
    }
    for (const source of [
        "Deleted Volumes:\nChemin invalide\nTotal reclaimed space: 1GB",
        "/backup/Chemin invalide", "Error: user-defined failure", "User note: Dépôt inaccessible",
    ]) {
        assert.equal(localizeServerMessage(source, en), source);
        assert.equal(localizeCleanupResult(source, en), source);
    }
});

test("English presentation leaves persisted paths, labels and nested data unchanged", () => {
    const payload = { ok: true,
        data: [{ label: "Chemin invalide",
            detail: "Mot de passe Restic non configuré" }] };
    const rendered = payload.data.map(item => ({ ...item,
        detail: localizeServerMessage(item.detail, en) }));
    assert.equal(rendered[0].detail, "Restic password not configured");
    assert.equal(rendered[0].label, "Chemin invalide");
    assert.equal(payload.data[0].detail, "Mot de passe Restic non configuré");
    assert.equal(localizeServerResponse(payload, en).data, payload.data);
});

test("English covers fixed French errors and diagnostic fields from WebUI backend services", () => {
    let checked = 0;
    for (const file of [
        "routers/monitoring-router.ts", "routers/watcher-router.ts", "routers/docker-resources-router.ts",
        "watchers/backup-manager.ts", "watchers/auto-prune-manager.ts", "watchers/stack-scheduler.ts",
        "watchers/image-watcher.ts", "volume-files.ts", "watchers/backup-repository-safety.ts", "watchers/dozzle-manager.ts",
    ]) {
        const text = readFileSync(new URL(`../../backend/${file}`, import.meta.url), "utf8");
        const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
        const visit = (node: ts.Node) => {
            if (ts.isStringLiteralLike(node)) {
                const parent = node.parent;
                const error = ts.isNewExpression(parent) && parent.expression.getText(source) === "Error";
                const diagnostic = ts.isPropertyAssignment(parent) && [ "message", "msg", "detail", "error" ].includes(parent.name.getText(source));
                if ((error || diagnostic) && /[éèêàùçœ]|\b(?:requis|invalide|introuvable|Impossible|Aucun|Aucune|plage)\b/.test(node.text)) {
                    checked++;
                    assert.notEqual(localizeServerMessage(node.text, en), node.text, `${file}: ${node.text}`);
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(source);
    }
    assert.ok(checked > 50, "the audit must inspect real backend diagnostics");
});

for (const lang of [ "fr", "en", "de", "es", "zh-CN" ]) {
    test(`${lang}: stack operation feedback translates the blocker and duration, including linked agents`, () => {
        const dictionary = JSON.parse(readFileSync(new URL(`./lang/${lang}.json`, import.meta.url), "utf8"));
        const i18n = createI18n({ legacy: false,
            locale: lang,
            messages: { [lang]: dictionary } });
        const translate = (key: string, values: Record<string, string | number> = {}) => i18n.global.te(key) ? i18n.global.t(key, values) : key;
        for (const key of Object.keys(dictionary).filter(key => key.startsWith("stackOperation.") && key !== "stackOperation.busy")) {
            const code = key.slice("stackOperation.".length);
            const message = `Another operation is active on this stack; retry when it finishes (operation: ${code}; elapsed: 42s)`;
            const expected = translate("stackOperation.busy", { operation: translate(key),
                seconds: 42 });
            assert.equal(localizeServerMessage(message, translate), expected);
            assert.equal(localizeServerResponse({ ok: false,
                msg: message }, translate).msg, expected);
            assert.equal(localizeServerMessage(`Error: ${message}`, translate), `Error: ${expected}`);
        }
        assert.equal(localizeServerMessage("Another operation is active on this stack; retry when it finishes (operation: future-action; elapsed: 0s)", translate),
            translate("stackOperation.busy", { operation: translate("stackOperation.other"),
                seconds: 0 }));
        for (const message of [
            "Another operation is active on this stack; retry when it finishes",
            "Rolling update pending: waiting for connections or automatic recovery",
            "Another operation is active or queued for this update; wait for it to finish",
            "Manual update queue is full; retry later",
            "Docker cleanup is active; retry later",
            "Another Docker update is active; retry later",
            "Self-update is active; retry later",
            "Another operation is already running, please try again later.",
        ]) {
            assert.ok(dictionary[message]);
            assert.equal(localizeServerMessage(message, translate), dictionary[message]);
        }
        const dockerOutput = "container log: Another operation is active on this stack; retry when it finishes (operation: update; elapsed: 42s)";
        assert.equal(localizeServerMessage(dockerOutput, translate), dockerOutput);
    });
}
