import type { Terminal } from "@xterm/xterm";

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

    // The main console edits one line locally until Enter. A single input event
    // can contain several characters, including astral code points.
    let line: string[] = [];
    let cursor = 0;
    const insert = (data: string) => {
        const text = data.replace(/\r\n?|\n/g, " ").replace(/[\x00-\x1f\x7f]/g, "");
        if (!text) {
            return;
        }
        const tail = line.slice(cursor);
        line = line.slice(0, cursor).concat(Array.from(text), tail);
        cursor = line.length - tail.length;
        terminal.write(text + tail.join("") + "\b".repeat(tail.length));
    };
    terminal.onData(data => {
        if (data === "\r" || data === "\x03") {
            if (data === "\r" && !line.length) {
                return;
            }
            terminal.write(" ".repeat(line.length - cursor) + "\b \b".repeat(line.length));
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
            const tail = line.slice(cursor);
            terminal.write((backspace ? "\b" : "") + tail.join("") + " " + "\b".repeat(tail.length + 1));
        } else if (data === "\x1b[C" && cursor < line.length) {
            terminal.write(line[cursor++]);
        } else if (data === "\x1b[D" && cursor > 0) {
            terminal.write("\b");
            cursor--;
        } else if (!data.startsWith("\x1b")) {
            insert(data);
        }
    });
    return insert;
}
