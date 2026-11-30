import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

// Audit only source-owned text in logging calls. Never constrain interpolated
// user names, upstream error messages, or translated UI/notification strings.
test("server log literals do not reintroduce French diagnostics", () => {
    const files = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const file = path.join(directory, entry.name);
        return entry.isDirectory() ? files(file) : file.endsWith(".ts") && !file.endsWith(".test.ts") ? [ file ] : [];
    });
    const violations: string[] = [];
    for (const file of files(new URL(".", import.meta.url).pathname)) {
        const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        const literals = (node: ts.Node) => {
            if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
                if (/[éèêëàâùûîïôçœ]|\b(?:Erreur|Impossible|Aucun|Aucune|requis|introuvable|indisponible)\b/i.test(node.text)) {
                    const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
                    violations.push(`${file}:${line}: ${node.text}`);
                }
            }
            // Log interpolations are data, not log message literals.
            if (ts.isTemplateSpan(node)) {
                literals(node.literal);
            } else {
                ts.forEachChild(node, literals);
            }
        };
        const visit = (node: ts.Node) => {
            if (ts.isCallExpression(node) && /^(console|log)\.(log|info|warn|error|debug|trace)$/.test(node.expression.getText(source))) {
                for (const argument of node.arguments) {
                    // Traverse conditional literal branches too, but not arbitrary calls
                    // which can contain translated notification payloads or user data.
                    if (!ts.isCallExpression(argument)) {
                        literals(argument);
                    }
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(source);
    }
    assert.deepEqual(violations, []);
});
