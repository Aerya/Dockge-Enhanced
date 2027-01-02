import type { Terminal } from "@xterm/xterm";

/** Keep page scrolling available when the terminal has no more history. */
export function bindTerminalTouch(
    host: HTMLElement, terminal: Pick<Terminal, "buffer" | "options" | "modes" | "rows" | "focus" | "scrollLines">,
): () => void {
    const controller = new AbortController();
    const { signal } = controller;
    let touch: { x: number;
        y: number;
        start: number;
        moved: boolean } | undefined;

    host.addEventListener("touchstart", event => {
        touch = undefined;
        // Leave mouse reporting and full-screen applications to xterm.
        if (terminal.buffer.active.type !== "normal" || terminal.modes.mouseTrackingMode !== "none") {
            return;
        }
        // xterm cancels touchstart on document, even at the scrollback limits.
        event.stopPropagation();
        if (event.touches.length === 1) {
            const { clientX, clientY } = event.touches[0];
            touch = {
                x: clientX,
                y: clientY,
                start: event.timeStamp,
                moved: false,
            };
        }
    }, { signal });

    host.addEventListener("touchmove", event => {
        if (!touch || event.touches.length !== 1) {
            touch = undefined;
            return;
        }
        event.stopPropagation();
        const { clientX, clientY } = event.touches[0];
        const dy = touch.y - clientY;
        const dx = Math.abs(clientX - touch.x);
        if (!touch.moved && Math.max(Math.abs(dy), dx) < 6) {
            return;
        }
        touch.moved = true;
        const { viewportY, baseY } = terminal.buffer.active;
        if (!event.cancelable || dx > Math.abs(dy) || (dy < 0 && viewportY === 0) || (dy > 0 && viewportY === baseY)) {
            touch.x = clientX;
            touch.y = clientY;
            return;
        }
        const screenHeight = host.querySelector(".xterm-screen")?.clientHeight;
        if (!screenHeight) {
            return;
        }
        event.preventDefault();
        const rowHeight = screenHeight / terminal.rows;
        const lines = Math.trunc(dy / rowHeight);
        if (lines) {
            terminal.scrollLines(lines);
            touch.y -= lines * rowHeight;
            touch.x = clientX;
        }
    }, { signal,
        passive: false });

    host.addEventListener("touchend", event => {
        if (!touch) {
            return;
        }
        event.stopPropagation();
        if (!event.touches.length && !touch.moved && event.timeStamp - touch.start < 500 && !terminal.options.disableStdin) {
            terminal.focus();
        }
        touch = undefined;
    }, { signal });
    host.addEventListener("touchcancel", () => {
        touch = undefined;
    }, { signal });
    return () => controller.abort();
}
