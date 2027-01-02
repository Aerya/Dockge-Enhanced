import type { Terminal } from "@xterm/xterm";

const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;

function graphemes(text: string): string[] {
    return segmenter ? Array.from(segmenter.segment(text), item => item.segment) : Array.from(text);
}

// Bound the displayed draft conservatively. Only potentially wide characters
// need extra space. The actual cursor placement is left to xterm.
function draftWindow(line: string[], cursor: number, capacity: number): [number, number] {
    let start = cursor;
    let end = cursor;
    while (start > 0 || end < line.length) {
        const left = start > 0 && (end === line.length || cursor - start <= end - cursor);
        const glyph = line[left ? start - 1 : end];
        capacity -= /^[\x20-\xff]$/.test(glyph) ? 1 : 2 * Array.from(glyph).length;
        if (capacity < 0 && start !== end) {
            break;
        }
        if (left) {
            start--;
        } else {
            end++;
        }
    }
    return [ start, end ];
}

// A PTY write may end halfway through an escape, CSI or control string.
// Never splice a local redraw between the two parts of such a sequence.
const partialEscape = /\x1b(?:[ -/]*|\[[0-?]*[ -/]*|[\]PX^_][^\x07\x1b]*\x1b?)$/;

/** Use xterm's data stream for hardware keys, virtual keyboards and IME commits. */
export function bindTerminalInput(
    terminal: Pick<Terminal, "write" | "onData" | "attachCustomKeyEventHandler" | "cols" | "rows">,
    mode: string, send: (data: string) => void,
): { paste: (text: string) => void;
    output: (text: string) => string } {
    const passthrough = (text: string) => text;
    if (mode === "displayOnly") {
        return { paste: () => {},
            output: passthrough };
    }
    // Let the browser deliver the clipboard once, through the capture listener.
    terminal.attachCustomKeyEventHandler(event =>
        !((event.ctrlKey || event.metaKey) && event.key?.toLowerCase() === "v"));
    if (mode === "interactive") {
        terminal.onData(data => {
            if (data !== "\x16") {
                send(data);
            }
        });
        return { paste: send,
            output: passthrough };
    }

    // The console edits one line locally. IME events can contain a whole word
    // or just part of a grapheme, such as a combining accent.
    let line: string[] = [];
    let cursor = 0;
    // Let xterm measure the cells (including wide and combining characters).
    // Save the end of the prompt once, then replay the prefix to position the cursor.
    const save = "\x1b7";
    const restore = "\x1b8";
    const clear = restore + "\x1b[J";
    const render = () => {
        // Keep the saved prompt on screen. For an oversized paste, slide the
        // visible portion around the cursor without truncating the command.
        const capacity = (terminal.cols - 1) * (terminal.rows - 1) - 2;
        const [ start, end ] = draftWindow(line, cursor, capacity);
        const prefix = (start ? "…" : "") + line.slice(start, cursor).join("");
        const suffix = line.slice(cursor, end).join("") + (end < line.length ? "…" : "");
        return suffix ? prefix + suffix + restore + prefix : prefix;
    };
    // Keep PTY output ahead of the editable draft, even while a foreground
    // command is streaming. Subsequent edits only erase the draft after it.
    let pending = "";
    const output = (chunk: string) => {
        const data = pending + chunk;
        pending = "";
        if (!line.length || !data) {
            return data;
        }
        const part = partialEscape.exec(data);
        if (part && part[0].length <= 16384) {
            pending = part[0];
            if (!part.index) {
                return "";
            }
        }
        const complete = pending ? data.slice(0, -pending.length) : data;
        return clear + complete + save + render();
    };
    const insert = (data: string) => {
        const text = data.replace(/\r\n?|\n|\t/g, " ").replace(/[\x00-\x1f\x7f]/g, "");
        if (!text) {
            return;
        }
        const first = !line.length;
        const prefix = line.slice(0, cursor).join("") + text;
        const tail = line.slice(cursor).join("");
        line = graphemes(prefix + tail);
        cursor = tail ? graphemes(prefix).length : line.length;
        terminal.write((first ? save : clear) + render());
    };
    terminal.onData(data => {
        if (data === "\r" || data === "\x03") {
            if (data === "\r" && !line.length) {
                return;
            }
            if (line.length) {
                terminal.write(clear);
            }
            send(data === "\r" ? line.join("") + data : data);
            line = [];
            cursor = 0;
        } else if (data === "\x7f" || data === "\x1b[3~") {
            const backspace = data === "\x7f";
            if (backspace ? cursor === 0 : cursor === line.length) {
                return;
            }
            if (backspace) {
                cursor--;
            }
            line.splice(cursor, 1);
            terminal.write(clear + render());
        } else if (data === "\x1b[C" && cursor < line.length) {
            cursor++;
            terminal.write(clear + render());
        } else if (data === "\x1b[D" && cursor > 0) {
            cursor--;
            terminal.write(clear + render());
        } else if (!data.startsWith("\x1b")) {
            insert(data);
        }
    });
    return { paste: insert,
        output };
}
