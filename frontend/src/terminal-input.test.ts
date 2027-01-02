import assert from "node:assert/strict";
import test from "node:test";
import { bindTerminalInput } from "./terminal-input";

function fixture(mode: string) {
    const sent: string[] = [];
    let onData: ((text: string) => void) | undefined;
    let handleKey: ((event: KeyboardEvent) => boolean) | undefined;
    const paste = bindTerminalInput({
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
