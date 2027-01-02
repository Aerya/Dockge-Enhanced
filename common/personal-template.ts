import { parseDocument, visit } from "yaml";
import { MAX_COMPOSE_TEMPLATE_BYTES } from "./compose-templates";

// Let Compose perform interpolation. Never substitute arbitrary text into YAML.
export function templateVariables(source: string): string[] {
    if (typeof source !== "string" || new TextEncoder().encode(source).length > MAX_COMPOSE_TEMPLATE_BYTES) {
        throw new Error("personal.invalid");
    }
    const doc = parseDocument(source);
    if (doc.errors.length) {
        throw new Error("personal.invalid");
    }
    // Reject dangling aliases and excessive alias expansion before importing.
    const services = doc.toJS({ maxAliasCount: 100 })?.services;
    if (!services || typeof services !== "object" || Array.isArray(services)) {
        throw new Error("personal.invalid");
    }
    const variables = new Set<string>();
    visit(doc, {
        Scalar(key, node) {
            if (key === "key" || typeof node.value !== "string") {
                return;
            }
            for (const match of node.value.matchAll(/\$\$|\$\{([A-Za-z_][A-Za-z_0-9]*)\}|\$([A-Za-z_][A-Za-z_0-9]*)/g)) {
                const name = match[1] || match[2];
                // Keep Docker and Compose control variables out of the generated .env.
                if (name && !/^(COMPOSE_|DOCKER_)/i.test(name)) {
                    variables.add(name);
                }
            }
        },
    });
    if (variables.size > 100) {
        throw new Error("personal.invalid");
    }
    return [ ...variables ];
}

export function templateEnv(source: string, values: Map<string, string>): string {
    return templateVariables(source).map(name => {
        const value = values.get(name) || "";
        if (/[\r\n\0'\\]/.test(value)) {
            throw new Error("personal.value");
        }
        return value ? name + "='" + value + "'\n" : "";
    }).join("");
}
