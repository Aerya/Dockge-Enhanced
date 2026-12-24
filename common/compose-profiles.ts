import { editEnvValue, parseEnvForm } from "./env-form";

const key = "COMPOSE_PROFILES";
const valid = (name: string) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name);

// Only change a single literal assignment. Dynamic values belong in the raw editor.
export function profileSelection(text: string) {
    const lines = parseEnvForm(text);
    const matches = lines.flatMap((line, index) => line.key === key ? [ index ] : []);
    if (matches.length > 1 || lines.some(line => !line.key && /^\s*(?:export\s+)?COMPOSE_PROFILES\b/.test(line.raw))) {
        return null;
    }
    const index = matches[0] ?? -1;
    const value = lines[index]?.value ?? "";
    const trimmed = value.trimStart();
    const parts = trimmed.match(/^(["']?)([a-zA-Z0-9_.-]*(?:,[a-zA-Z0-9_.-]+)*)\1(\s+(?:#.*)?)?$/);
    if (!parts) {
        return null;
    }
    const selected = parts[2] ? parts[2].split(",") : [];
    if (!selected.every(valid)) {
        return null;
    }
    return {
        selected,
        inherited: index === -1,
        update(names: string[]) {
            if (!names.every(valid)) {
                throw new Error("Invalid Compose profile");
            }
            const list = [ ...new Set(names) ].join(",");
            if (index < 0) {
                // Prepend so an unterminated multiline value cannot swallow the assignment.
                const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
                return bom + key + "=" + list + (text.match(/\r\n|\n|\r/)?.[0] ?? "\n") + text.slice(bom.length);
            }
            const quote = parts[1] || (!list && parts[3]?.includes("#") ? "\"" : "");
            return editEnvValue(text, index, value.slice(0, value.length - trimmed.length) + quote + list + quote + (parts[3] ?? ""));
        },
    };
}
