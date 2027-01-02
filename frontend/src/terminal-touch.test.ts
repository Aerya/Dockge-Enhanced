import assert from "node:assert/strict";
import test from "node:test";
import { bindTerminalTouch } from "./terminal-touch";

function fixture(viewportY = 10, readOnly = false) {
    const host = Object.assign(new EventTarget(), { querySelector: () => ({ clientHeight: 200 }) });
    const moves: number[] = [];
    let focused = 0;
    const active = { type: "normal",
        baseY: 20,
        viewportY };
    const terminal = {
        rows: 10,
        buffer: { active },
        modes: { mouseTrackingMode: "none" },
        options: { disableStdin: readOnly },
        scrollLines: (n: number) => moves.push(n),
        focus: () => focused++,
    };
    const dispose = bindTerminalTouch(host as unknown as HTMLElement, terminal as unknown as Parameters<typeof bindTerminalTouch>[1]);
    function fire(type: string, y = 100, x = 50, time = 0, remainingFinger = false) {
        const event = new Event("touch" + type, { cancelable: true });
        Object.defineProperty(event, "timeStamp", { value: time });
        Object.assign(event, { touches: type === "end" && !remainingFinger ? [] : [{ clientX: x,
            clientY: y }] });
        host.dispatchEvent(event);
        return event.defaultPrevented;
    }
    return { fire,
        moves,
        focusCount: () => focused,
        dispose,
        active };
}

test("only short deliberate taps focus an interactive terminal", () => {
    const { fire, focusCount, dispose } = fixture();
    fire("start");
    fire("move", 104);
    fire("end");
    assert.equal(focusCount(), 1);
    fire("start");
    fire("cancel");
    fire("end");
    fire("start");
    fire("end", 100, 50, 700);
    fire("start");
    fire("end", 100, 50, 100, true);
    dispose();
    fire("start");
    fire("end");
    assert.equal(focusCount(), 1);
    const logs = fixture(10, true);
    logs.fire("start");
    logs.fire("end");
    assert.equal(logs.focusCount(), 0);
});

test("swipes accumulate partial lines without opening the keyboard or hijacking horizontal movement", () => {
    const { fire, moves, focusCount } = fixture();
    fire("start");
    assert.equal(fire("move", 91), true);
    assert.deepEqual(moves, []);
    fire("move", 78);
    fire("move", 40);
    fire("end");
    assert.deepEqual(moves, [ 1, 2 ]);
    fire("start");
    assert.equal(fire("move", 60, 100), false);
    assert.equal(fire("move", 38, 100), true);
    assert.deepEqual(moves, [ 1, 2, 1 ]);
    fire("end");
    assert.equal(focusCount(), 0);
});

test("swiping past either history boundary leaves page scrolling available", () => {
    for (const [ position, outward, inward ] of [[ 0, 140, 60 ], [ 20, 60, 140 ]]) {
        const { fire, moves } = fixture(position);
        fire("start");
        assert.equal(fire("move", outward), false);
        assert.deepEqual(moves, []);
        fire("end");
        fire("start");
        assert.equal(fire("move", inward), true);
        assert.deepEqual(moves, [ position ? -2 : 2 ]);
    }
});
