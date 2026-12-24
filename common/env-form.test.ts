import assert from "node:assert/strict";
import test from "node:test";
import { parseEnvForm, editEnvValue } from "./env-form";
import { profileSelection } from "./compose-profiles";

test("environment form keeps comments, CRLF, quotes, interpolation and duplicate keys unchanged", () => {
    const text = "# comment\r\nexport A =\"${OTHER:-value}\" # note\r\nA=second\r\nINVALID LINE\r\n";
    assert.equal(parseEnvForm(text).map(line => line.raw + line.ending).join(""), text);
    assert.equal(editEnvValue(text, 2, "changed"), text.replace("A=second", "A=changed"));
    assert.throws(() => editEnvValue(text, 0, "value"));
    assert.throws(() => editEnvValue(text, 2, "value\nINJECT=1"));
});

test("multiline quoted values are not editable as independent variables", () => {
    const text = "MULTI='first\nNOT_A_KEY=value\nlast'\nNORMAL=yes";
    const lines = parseEnvForm(text);
    assert.deepEqual(lines.map(line => line.key), [ undefined, undefined, undefined, "NORMAL" ]);
    assert.equal(editEnvValue(text, 3, "no"), text.replace("NORMAL=yes", "NORMAL=no"));
});

test("escaped quotes do not expose multiline content as editable variables", () => {
    const text = "MULTI=\"first\\\"\nNOT_A_KEY=value\nlast\"\nNORMAL=yes";
    assert.deepEqual(parseEnvForm(text).map(line => line.key), [ undefined, undefined, undefined, "NORMAL" ]);
    assert.throws(() => editEnvValue(text, 1, "changed"));
});

test("profile edits preserve the rest of the environment and local formatting", () => {
    const text = "# header\r\nexport COMPOSE_PROFILES = 'old,web' # note\r\nOTHER=1\r\n";
    const selection = profileSelection(text);
    assert.deepEqual(selection?.selected, [ "old", "web" ]);
    assert.equal(selection?.update([ "web", "db", "web" ]), text.replace("old,web", "web,db"));
    assert.equal(profileSelection("COMPOSE_PROFILES=db # note")?.update([]), "COMPOSE_PROFILES=\"\" # note");
    assert.equal(profileSelection("COMPOSE_PROFILES=\"db\"")?.update([]), "COMPOSE_PROFILES=\"\"");
    assert.throws(() => selection?.update([ "db\nINJECT=1" ]));
    assert.equal(profileSelection("OTHER=1\r\n")?.update([ "db" ]), "COMPOSE_PROFILES=db\r\nOTHER=1\r\n");
    assert.equal(profileSelection("")?.inherited, true);
    assert.equal(profileSelection("COMPOSE_PROFILES=")?.inherited, false);
});

test("profile controls leave ambiguous assignments to the raw editor", () => {
    for (const value of [ "*", "${DEFAULT}", "a,,b", "db\nCOMPOSE_PROFILES=x", "'a\nb'", "-invalid" ]) {
        assert.equal(profileSelection("COMPOSE_PROFILES=" + value), null);
    }
    assert.equal(profileSelection("OTHER='a\nCOMPOSE_PROFILES=db\n'"), null);
});
