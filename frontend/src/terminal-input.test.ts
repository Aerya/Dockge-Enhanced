import assert from "node:assert/strict";
import test from "node:test";
import xterm from "@xterm/xterm";
import { bindTerminalInput } from "./terminal-input";

function fixture(mode: string) {
    const sent: string[] = [];
    let onData: ((text: string) => void) | undefined;
    let handleKey: ((event: KeyboardEvent) => boolean) | undefined;
    const { paste } = bindTerminalInput({
        rows: 24,
        cols: 80,
        write: () => {},
        onData: handler => {
            onData = handler;
            return { dispose() {} };
        },
        attachCustomKeyEventHandler: handler => {
            handleKey = handler;
        },
    }, mode, text => sent.push(text));
    return { sent,
        onData,
        handleKey,
        paste };
}

test("a console edits whole IME commits and waits for Enter", () => {
    const { sent, onData, paste } = fixture("mainTerminal");
    const type = onData!;
    type("echo ");
    type("café");
    type("\x1b[D");
    type("日本");
    type("\x7f");
    type("\x1b[3~");
    paste(" abc\r\ndef");
    assert.deepEqual(sent, []);
    type("\r");
    type("\r");
    assert.deepEqual(sent, [ "echo caf日 abc def\r" ]);
    type("🚀");
    type("\x7f");
    type("ok");
    type("\r");
    assert.equal(sent[1], "ok\r");
});

test("pasted tabs separate command arguments without triggering completion", () => {
    const { sent, onData, paste } = fixture("mainTerminal");
    paste("echo\tok");
    onData!("\r");
    assert.deepEqual(sent, [ "echo ok\r" ]);
});

test("editing wide characters preserves xterm cursor cells and the shell prompt", async t => {
    const terminal = new xterm.Terminal();
    t.after(() => terminal.dispose());
    const sent: string[] = [];
    bindTerminalInput(terminal, "mainTerminal", text => sent.push(text));
    const flush = () => new Promise<void>(resolve => terminal.write("", resolve));
    terminal.write("$ ");
    terminal.input("a日本");
    terminal.input("\x1b[D");
    terminal.input("b");
    await flush();
    const row = () => terminal.buffer.active.getLine(0)?.translateToString(true);
    assert.equal(row(), "$ a日b本");
    assert.equal(terminal.buffer.active.cursorX, 6);
    terminal.input("\x7f");
    terminal.input("\x7f");
    await flush();
    assert.equal(row(), "$ a本");
    assert.equal(terminal.buffer.active.cursorX, 3);
    terminal.input("\r");
    await flush();
    assert.equal(row(), "$ ");
    assert.equal(terminal.buffer.active.cursorX, 2);
    assert.deepEqual(sent, [ "a本\r" ]);
});

test("editing a console draft keeps concurrent PTY output, including wrapped lines", async t => {
    const terminal = new xterm.Terminal({ cols: 12 });
    t.after(() => terminal.dispose());
    const sent: string[] = [];
    const { output } = bindTerminalInput(terminal, "mainTerminal", text => sent.push(text));
    terminal.write(output("log 1\r\n"));
    terminal.input("echo streaming!");
    terminal.input("\x1b[D");
    terminal.write(output("\x1b["));
    terminal.write(output("32mlog 2\x1b[0"));
    terminal.write(output("m\r\n\x1b]0;title"));
    terminal.write(output("\x07"));
    terminal.write(output("log 3\r\n"));
    terminal.input("\x1b[3~");
    terminal.input("\r");
    await new Promise<void>(resolve => terminal.write("", resolve));
    const row = (n: number) => terminal.buffer.active.getLine(n)?.translateToString(true);
    assert.deepEqual([ 0, 1, 2, 3, 4 ].map(row), [ "log 1", "log 2", "log 3", "", "" ]);
    assert.deepEqual(sent, [ "echo streaming\r" ]);
});

test("editing a command longer than the viewport keeps the prompt and full input", async t => {
    const terminal = new xterm.Terminal({ cols: 10,
        rows: 3 });
    t.after(() => terminal.dispose());
    const sent: string[] = [];
    bindTerminalInput(terminal, "mainTerminal", text => sent.push(text));
    terminal.write("one\r\ntwo\r\n$ ");
    terminal.input("0123456789éabc");
    const flush = () => new Promise<void>(resolve => terminal.write("", resolve));
    await flush();
    assert.ok(terminal.buffer.active.getLine(2)?.translateToString(true).includes("$ 012345"));
    terminal.input("\x03");
    assert.equal(sent.shift(), "\x03");
    terminal.input("a".repeat(29));
    await flush();
    const buffer = terminal.buffer.active;
    const rows = () => [ 0, 1, 2 ].map(i => buffer.getLine(buffer.baseY + i)?.translateToString(true));
    const before = rows();
    terminal.input("\x1b[D");
    await flush();
    assert.deepEqual(rows(), before);
    terminal.input("b");
    terminal.input("\r");
    await flush();
    assert.ok(rows().includes("$ "));
    assert.deepEqual(sent, [ "a".repeat(28) + "ba\r" ]);
});

test("backspace and delete remove a whole grapheme, even across input events", () => {
    const { sent, onData } = fixture("mainTerminal");
    const type = onData!;
    for (const glyph of [ "e\u0301", "🇫🇷", "👩‍💻" ]) {
        type("ok");
        for (const point of glyph) {
            type(point);
        }
        type("\x7f");
        type(glyph);
        type("\x1b[D");
        type("\x1b[3~");
        type("\r");
    }
    assert.deepEqual(sent, [ "ok\r", "ok\r", "ok\r" ]);
});

test("interrupt resets the command and paste shortcuts do not send a second input", () => {
    const { sent, onData, handleKey, paste } = fixture("mainTerminal");
    onData!("unfinished");
    onData!("\x03");
    assert.equal(handleKey!({ ctrlKey: true,
        key: "v" } as KeyboardEvent), false);
    assert.equal(handleKey!({ metaKey: true,
        key: "V" } as KeyboardEvent), false);
    assert.equal(handleKey!({ key: "v" } as KeyboardEvent), true);
    onData!("\x16");
    paste("pwd");
    onData!("\r");
    assert.deepEqual(sent, [ "\x03", "pwd\r" ]);
});

test("an interactive shell forwards text and control sequences without buffering", () => {
    const { sent, onData, paste } = fixture("interactive");
    onData!("français");
    onData!("\x1b[A");
    onData!("\x16");
    paste("one\ntwo");
    onData!("\r");
    assert.deepEqual(sent, [ "français", "\x1b[A", "one\ntwo", "\r" ]);
});

test("log viewers do not register an input listener or forward pastes", () => {
    const { sent, onData, handleKey, paste } = fixture("displayOnly");
    assert.equal(onData, undefined);
    assert.equal(handleKey, undefined);
    paste("echo ignored");
    assert.deepEqual(sent, []);
});
