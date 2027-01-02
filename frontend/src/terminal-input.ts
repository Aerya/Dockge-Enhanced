import type { Terminal } from "@xterm/xterm";

const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;

function graphemes(text: string): string[] {
    return segmenter ? Array.from(segmenter.segment(text), item => item.segment) : Array.from(text);
}

/** Use xterm's data stream for hardware keys, virtual keyboards and IME commits. */
export function bindTerminalInput(
    terminal: Pick<Terminal, "write" | "onData" | "attachCustomKeyEventHandler">,
    mode: string, send: (data: string) => void,
): (text: string) => void {
    if (mode === "displayOnly") {
        return () => {};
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
        return send;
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
    const redraw = () => {
        const position = cursor < line.length ? restore + line.slice(0, cursor).join("") : "";
        terminal.write(clear + line.join("") + position);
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
        if (tail) {
            redraw();
        } else {
            terminal.write((first ? save : "") + text);
        }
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
            redraw();
        } else if (data === "\x1b[C" && cursor < line.length) {
            terminal.write(line[cursor++]);
        } else if (data === "\x1b[D" && cursor > 0) {
            cursor--;
            terminal.write(restore + line.slice(0, cursor).join(""));
        } else if (!data.startsWith("\x1b")) {
            insert(data);
        }
    });
    return insert;
}
