import { Document, isAlias, isMap, isScalar, isSeq, parseDocument, type Node } from "yaml";

type Edit = { start: number;
    end: number;
    text: string };

function equal(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) {
        return true;
    }
    if (!a || !b || typeof a !== "object" || typeof b !== "object") {
        return false;
    }
    if (Array.isArray(a) !== Array.isArray(b)) {
        return false;
    }
    const left = Object.keys(a);
    const right = Object.keys(b);
    return left.length === right.length && left.every(key => Object.hasOwn(b, key)
        && equal((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/** Patch source ranges, never serialize unrelated YAML. Validate the complete result before returning. */
export function editComposeYAML(source: string, next: Record<string, unknown>): string {
    const doc = parseDocument(source, { keepSourceTokens: true });
    if (doc.errors.length) {
        throw doc.errors[0];
    }
    const original = doc.toJS() ?? {};
    const target = { ...next };
    // UI-only empty collections must not turn an untouched document into a diff.
    for (const key of [ "services", "networks" ]) {
        if (!Object.hasOwn(original, key) && equal(target[key], {})) {
            delete target[key];
        }
    }
    if (equal(original, target)) {
        return source;
    }
    const edits: Edit[] = [];
    const eol = source.includes("\r\n") ? "\r\n" : "\n";
    const lineStart = (offset: number) => source.lastIndexOf("\n", offset - 1) + 1;
    const indentAt = (offset: number) => source.slice(lineStart(offset), offset).match(/^ */)?.[0].length ?? 0;
    const render = (value: unknown, indent: number): string => new Document(value).toString({ lineWidth: 0 })
        .trimEnd().split("\n").join(eol + " ".repeat(indent));

    // Keep the original delimiters and trivia. Only remove the selected entries
    // and their separators, and serialize just the new entries in flow context.
    const resizeFlow = (node: Node, removed: Set<number>, added: unknown[] | Record<string, unknown>, at: number) => {
        if ((!isMap(node) && !isSeq(node)) || node.srcToken?.type !== "flow-collection") {
            throw new Error("Missing flow collection tokens");
        }
        const token = node.srcToken;
        const comma = (index: number) => token.items[index]?.start.find(part => part.type === "comma");
        let trailing = comma(node.items.length);
        let kept = 0;
        let lastEnd = token.start.offset + 1;
        let insertBefore: number | undefined;
        for (let index = 0; index < node.items.length; index++) {
            const item = node.items[index];
            const key = (isMap(node) ? node.items[index].key : item) as Node;
            const value = (isMap(node) ? node.items[index].value ?? key : item) as Node;
            if (!key?.range || !value?.range) {
                throw new Error("Unsupported flow entry");
            }
            const prefix = token.items[index].start;
            const start = prefix.find(part => part.type === "anchor" || part.type === "tag" || part.type === "explicit-key-ind")?.offset ?? key.range[0];
            const separator = comma(index);
            // A standalone final entry owns its line. If it has a trailing
            // comma, leave the preceding separator as the new trailing comma.
            const finalRemoval = removed.has(index) && index === node.items.length - 1;
            const end = value.range[1];
            const line = lineStart(start);
            const suffix = finalRemoval ? source.slice(end, token.end[0].offset).match(/^[ \t]*(?:,[ \t]*)?\r?\n/) : null;
            const wholeLine = suffix && !source.slice(line, start).trim();
            const keepSeparator = wholeLine && kept && trailing && suffix[0].includes(",") && !removed.has(index - 1);
            if (separator && !keepSeparator && (removed.has(index) || !kept)) {
                edits.push({ start: separator.offset,
                    end: separator.offset + 1,
                    text: "" });
            }
            if (removed.has(index)) {
                const space = prefix.find(part => part.type === "space" && part.offset + part.source.length === start);
                // Remove the space after a deleted comma, never indentation on another line.
                const from = separator && space?.offset === separator.offset + 1 ? space.offset : start;
                if (wholeLine && suffix[0].includes(",")) {
                    // The trailing comma is part of the removed line.
                    trailing = keepSeparator ? separator : undefined;
                }
                edits.push({ start: wholeLine ? line : from,
                    end: wholeLine ? end + suffix[0].length : end,
                    text: "" });
            } else {
                if (index >= at && insertBefore === undefined) {
                    insertBefore = Math.min(start, prefix.find(part => part.type === "comment")?.offset ?? start);
                }
                kept++;
                lastEnd = value.range[1];
            }
        }
        if (!kept && trailing) {
            edits.push({ start: trailing.offset,
                end: trailing.offset + 1,
                text: "" });
        }
        if (!Object.keys(added).length) {
            return;
        }
        const fragment = new Document(added);
        fragment.contents.flow = true;
        const text = fragment.toString({ lineWidth: 0 }).trim().slice(1, -1).trim().replaceAll("\n", eol);
        if (insertBefore !== undefined) {
            edits.push({ start: insertBefore,
                end: insertBefore,
                text: text + ", " });
        } else {
            const close = token.end[0].offset;
            const multiline = lineStart(close) > lastEnd && !source.slice(lineStart(close), close).trim();
            if (multiline && kept && !trailing) {
                edits.push({ start: lastEnd,
                    end: lastEnd,
                    text: "," });
            }
            const offset = multiline ? lineStart(close) : lastEnd;
            const indent = " ".repeat(indentAt(token.start.offset) + 2);
            edits.push({ start: offset,
                end: offset,
                text: multiline ? indent + text + (trailing ? "," : "") + eol : (kept ? ", " : "") + text });
        }
    };

    const patch = (node: Node | null, before: unknown, after: unknown, inFlow = false) => {
        if (equal(before, after)) {
            return;
        }
        if (!node?.range) {
            throw new Error("This YAML structure cannot be edited safely; use the text editor.");
        }
        // An edit to the anchor already updates all its aliases. The final
        // comparison rejects independent changes that would break that link.
        if (isAlias(node)) {
            return;
        }
        if (isMap(node) && before && after && typeof before === "object" && typeof after === "object"
            && !Array.isArray(before) && !Array.isArray(after)) {
            const oldMap = before as Record<string, unknown>;
            const newMap = after as Record<string, unknown>;
            const additions: Record<string, unknown> = {};
            const removed = new Set<number>();
            // Empty block maps have no valid insertion range; use the bounded replacement below.
            if (node.flow || (node.items.length && Object.keys(newMap).length)) {
                for (const [ index, pair ] of node.items.entries()) {
                    if (!isScalar(pair.key) || typeof pair.key.value !== "string" || !pair.key.range) {
                        throw new Error("This YAML mapping cannot be edited safely; use the text editor.");
                    }
                    const key = pair.key.value;
                    if (!Object.hasOwn(newMap, key)) {
                        if (node.flow) {
                            removed.add(index);
                            continue;
                        }
                        const value = pair.value as Node | null;
                        const start = lineStart(pair.key.range[0]);
                        const end = value?.range?.[2] ?? pair.key.range[2];
                        // Leave preceding comments in place; only remove this entry's lines.
                        edits.push({ start,
                            end,
                            text: "" });
                    } else {
                        patch(pair.value as Node | null, oldMap[key], newMap[key], node.flow);
                    }
                }
                for (const key of Object.keys(newMap)) {
                    if (!Object.hasOwn(oldMap, key)) {
                        Object.defineProperty(additions, key, { value: newMap[key],
                            enumerable: true });
                    }
                }
                if (node.flow) {
                    if (removed.size || Object.keys(additions).length) {
                        resizeFlow(node, removed, additions, node.items.length);
                    }
                } else if (Object.keys(additions).length) {
                    const offset = node.range[1];
                    const indent = indentAt(node.range[0]);
                    const prefix = offset > 0 && source[offset - 1] !== "\n" ? eol : "";
                    edits.push({ start: offset,
                        end: offset,
                        text: prefix + " ".repeat(indent) + render(additions, indent) + eol });
                }
                return;
            }
        }
        if (isSeq(node) && Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
            node.items.forEach((item, index) => patch(item as Node | null, before[index], after[index], node.flow));
            return;
        }
        if (isSeq(node) && Array.isArray(before) && Array.isArray(after) && (node.flow || after.length)) {
            let prefix = 0;
            let suffix = 0;
            while (prefix < Math.min(before.length, after.length) && equal(before[prefix], after[prefix])) {
                prefix++;
            }
            while (suffix < Math.min(before.length, after.length) - prefix
                && equal(before[before.length - 1 - suffix], after[after.length - 1 - suffix])) {
                suffix++;
            }
            const inserted = after.slice(prefix, after.length - suffix);
            if (node.flow) {
                const removed = new Set<number>();
                for (let index = prefix; index < before.length - suffix; index++) {
                    removed.add(index);
                }
                resizeFlow(node, removed, inserted, prefix);
                return;
            }
            const first = node.items[prefix] as Node | undefined;
            const last = node.items[before.length - suffix - 1] as Node | undefined;
            const start = first?.range ? lineStart(first.range[0]) : node.range[1];
            const end = before.length - suffix > prefix && last?.range ? last.range[2] : start;
            const indent = indentAt(node.range[0]);
            const text = inserted.length ? (start > 0 && source[start - 1] !== "\n" ? eol : "")
                + " ".repeat(indent) + render(inserted, indent) + eol : "";
            edits.push({ start,
                end,
                text });
            return;
        }
        let text: string;
        if (isScalar(node) && (after === null || typeof after !== "object")) {
            const replacement = node.clone();
            replacement.value = after;
            // The source range excludes anchors/tags, which must not be duplicated.
            replacement.anchor = undefined;
            replacement.tag = undefined;
            replacement.comment = undefined;
            replacement.commentBefore = undefined;
            const fragment = new Document();
            // Commas and brackets in a plain scalar require quoting in flow context.
            if (inFlow) {
                const wrapper = fragment.createNode([ replacement ]);
                wrapper.flow = true;
                fragment.contents = wrapper;
            } else {
                fragment.contents = replacement;
            }
            const rendered = fragment.toString({ lineWidth: 0 }).trimEnd();
            const serialized = inFlow ? rendered.slice(1, -1).trim() : rendered;
            const indent = indentAt(node.range[0]) + (/^[|>]/.test(serialized) ? 2 : 0);
            text = serialized.split("\n").join(eol + " ".repeat(indent));
        } else {
            const fragment = new Document(after);
            if (isMap(fragment.contents) || isSeq(fragment.contents)) {
                fragment.contents.flow = true;
            }
            text = fragment.toString({ lineWidth: 0 }).trimEnd();
        }
        const end = node.range[1];
        if (source.slice(node.range[0], end).endsWith("\n")) {
            text += eol;
        }
        edits.push({ start: node.range[0],
            end,
            text });
    };
    let result = source;
    if (!doc.contents) {
        // Keep comments and document headers when adding the first service.
        result += (source && !source.endsWith("\n") ? eol : "") + new Document(target).toString({ lineWidth: 0 }).replaceAll("\n", eol);
    } else {
        patch(doc.contents as Node, original, target);
    }
    let boundary = source.length + 1;
    for (const edit of edits.sort((a, b) => b.start - a.start || b.end - a.end)) {
        if (edit.end > boundary) {
            throw new Error("Overlapping YAML edits; use the text editor.");
        }
        result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
        boundary = edit.start;
    }
    const checked = parseDocument(result);
    if (checked.errors.length || !equal(checked.toJS() ?? {}, target)) {
        throw new Error("The visual edit would change other YAML values; use the text editor. The Compose file was not changed.");
    }
    return result;
}
