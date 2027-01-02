<template>
    <div
        class="shadow-box terminal-wrapper" :class="{ 'terminal-no-wrap': !wrapLines }"
        @touchstart="touchStart" @touchmove="touchMove" @touchend="touchEnd" @touchcancel="touch = null"
        @paste.capture="handleBrowserPaste"
    >
        <div v-pre ref="terminal" class="main-terminal"></div>
    </div>
</template>

<script>
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { TERMINAL_COLS, TERMINAL_ROWS } from "../../../common/util-common";
import { bindTerminalInput } from "../terminal-input";
import { configureTerminalFocus } from "../terminal-focus";

export default {
    /**
     * @type {Terminal}
     */
    terminal: null,
    components: {

    },
    props: {
        containerId: { type: String,
            default: "" },
        name: {
            type: String,
            require: true,
        },

        endpoint: {
            type: String,
            require: true,
        },

        // Require if mode is interactive
        stackName: {
            type: String,
        },

        // Require if mode is interactive
        serviceName: {
            type: String,
        },

        // Require if mode is interactive
        shell: {
            type: String,
            default: "bash",
        },
        shellSession: { type: Boolean,
            default: false },

        rows: {
            type: Number,
            default: TERMINAL_ROWS,
        },

        cols: {
            type: Number,
            default: TERMINAL_COLS,
        },

        wrapLines: {
            type: Boolean,
            default: true,
        },

        followOutput: {
            type: Boolean,
            default: true,
        },

        // Mode
        // displayOnly: Only display terminal output
        // mainTerminal: Allow input limited commands and output
        // interactive: Free input and output
        mode: {
            type: String,
            default: "displayOnly",
        }
    },
    emits: [ "has-data", "shell-ready" ],
    data() {
        return {
            terminalDisposed: false,
            first: true,
            touch: null,
            lastSearchTerm: "",
            lastSearchLine: -1,
            searchLines: [],
            partialSearchLine: "",
            suppressSelectionCopy: false,
            longestOutputLine: 0,
            terminalResizeObserver: null,
            terminalResizeFrame: null,
            pausedViewportY: null,
            terminalScrollDisposable: null,
        };
    },
    watch: {
        wrapLines() {
            this.$nextTick(() => this.updateTerminalSize());
        },
        followOutput(value) {
            if (!this.terminal || this.mode !== "displayOnly") {
                return;
            }

            if (value) {
                this.pausedViewportY = null;
                this.$nextTick(() => this.terminal?.scrollToBottom());
            } else {
                this.pausedViewportY = this.terminal.buffer.active.viewportY;
            }
        },
    },
    created() {

    },
    mounted() {
        let cursorBlink = true;

        if (this.mode === "displayOnly") {
            cursorBlink = false;
        }

        this.terminal = new Terminal({
            fontSize: 14,
            fontFamily: "'JetBrains Mono', monospace",
            cursorBlink,
            cols: this.cols,
            rows: this.rows,
            scrollback: 100000,
        });
        this.terminalSearchAddOn = new SearchAddon();
        this.terminal.loadAddon(this.terminalSearchAddOn);

        this.pasteText = bindTerminalInput(this.terminal, this.mode, data => {
            this.$root.emitAgent(this.endpoint, "terminalInput", this.name, data, res => {
                if (res && !res.ok) {
                    this.$root.toastRes(res);
                }
            });
        });

        this.terminal.open(this.$refs.terminal);
        configureTerminalFocus(this.terminal, this.mode, window.matchMedia("(any-pointer: coarse)").matches);
        // Fit before binding the initial buffer, then recheck once fonts load.
        this.updateTerminalSize();
        document.fonts?.ready.then(() => this.updateTerminalSize());

        // Add selection handler for copy to clipboard
        this.terminal.onSelectionChange(() => {
            this.handleSelection();
        });

        this.terminalScrollDisposable = this.terminal.onScroll((viewportY) => {
            if (this.mode === "displayOnly" && !this.followOutput) {
                this.pausedViewportY = viewportY;
            }
        });

        // Notify parent component when data is received
        this.terminal.onCursorMove(() => {
            console.debug("onData triggered");
            if (this.first) {
                this.$emit("has-data");
                this.first = false;
            }
        });

        if (this.mode === "displayOnly") {
            this.bind();
        }

        // Create a new Terminal
        if (this.mode === "mainTerminal") {
            this.$root.emitAgent(this.endpoint, "mainTerminal", this.name, (res) => {
                if (this.terminalDisposed) {
                    return;
                }
                if (!res.ok) {
                    this.$root.toastRes(res);
                } else {
                    this.bindSession();
                }
            });
        } else if (this.mode === "interactive") {
            console.debug("Create Interactive terminal:", this.name);
            const args = this.containerId
                ? [ "containerManager", "shell", this.containerId, { name: this.name,
                    shell: this.shell }]
                : [ this.shellSession ? "interactiveTerminalV2" : "interactiveTerminal", this.stackName, this.serviceName, this.shell ];
            this.$root.emitAgent(this.endpoint, ...args, (res) => {
                if (this.containerId && res.ok && this.terminalDisposed) {
                    this.closeSession();
                }
                if (this.terminalDisposed) {
                    return;
                }
                if (!res.ok) {
                    this.$root.toastRes(res);
                } else {
                    if (this.containerId && this.endpoint) {
                        this.sessionTimer = setInterval(() => {
                            this.$root.emitAgent(this.endpoint, "containerManager", "keepAlive", this.containerId, { name: this.name }, () => {});
                        }, 30000);
                    }
                    this.bindSession();
                    this.$emit("shell-ready", res);
                }
            });
        }
        this.observeTerminalSize();
        this.$nextTick(() => {
            window.requestAnimationFrame(() => this.updateTerminalSize());
        });
    },

    unmounted() {
        this.terminalDisposed = true;
        clearInterval(this.sessionTimer);
        if (this.containerId) {
            this.closeSession();
        }
        window.removeEventListener("resize", this.updateTerminalSize);
        this.terminalResizeObserver?.disconnect();
        if (this.terminalResizeFrame) {
            window.cancelAnimationFrame(this.terminalResizeFrame);
        }
        this.$root.unbindTerminal(this.name);
        this.terminalScrollDisposable?.dispose();
        this.terminal.dispose();
    },

    methods: {
        closeSession() {
            this.$root.emitAgent(this.endpoint, "containerManager", "close", this.containerId, { name: this.name }, () => {});
        },
        observeTerminalSize() {
            const element = this.$refs.terminal;
            if (!element || typeof ResizeObserver === "undefined") {
                return;
            }

            this.terminalResizeObserver = new ResizeObserver(() => {
                if (this.terminalResizeFrame) {
                    window.cancelAnimationFrame(this.terminalResizeFrame);
                }

                this.terminalResizeFrame = window.requestAnimationFrame(() => {
                    this.terminalResizeFrame = null;
                    if (element.clientWidth <= 0 || element.clientHeight <= 0) {
                        return;
                    }
                    this.updateTerminalSize();
                });
            });

            this.terminalResizeObserver.observe(element);
        },

        bind(endpoint, name) {
            // Workaround: normally this.name should be set, but it is not sometimes, so we use the parameter, but eventually this.name and name must be the same name
            if (name) {
                this.$root.unbindTerminal(name);
                this.resetSearchBuffer();
                this.$root.bindTerminal(endpoint, name, this.terminalWriteProxy());
                console.debug("Terminal bound via parameter: " + name);
            } else if (this.name) {
                this.$root.unbindTerminal(this.name);
                this.resetSearchBuffer();
                this.$root.bindTerminal(this.endpoint, this.name, this.terminalWriteProxy());
                console.debug("Terminal bound: " + this.name);
            } else {
                console.debug("Terminal name not set");
            }
        },

        bindSession() {
            const resize = () => this.$root.emitAgent(this.endpoint, "terminalResize", this.name, this.terminal.rows, this.terminal.cols);
            this.terminal.onResize(resize);
            resize();
            this.bind();
        },

        /**
         * Update the terminal size to fit the container size.
         *
         * If the terminalFitAddOn is not created, creates it, loads it and then fits the terminal to the appropriate size.
         * It then adds an event listener to the window object to listen for resize events and calls the fit method of the terminalFitAddOn.
         */
        updateTerminalSize() {
            const host = this.$refs.terminal;
            if (this.terminalDisposed || !host || host.clientWidth <= 0 || host.clientHeight <= 0) {
                return;
            }

            if (!Object.hasOwn(this, "terminalFitAddOn")) {
                this.terminalFitAddOn = new FitAddon();
                this.terminal.loadAddon(this.terminalFitAddOn);
                window.addEventListener("resize", this.updateTerminalSize);
            }
            const xtermElement = this.$refs.terminal?.querySelector(".xterm");
            if (xtermElement) {
                xtermElement.style.width = "";
            }

            if (this.wrapLines || this.mode !== "displayOnly") {
                this.terminalFitAddOn.fit();
                return;
            }

            const dimensions = this.terminalFitAddOn.proposeDimensions();
            const columns = Math.min(2000, Math.max(dimensions?.cols ?? this.cols, this.longestOutputLine + 1));
            const rows = dimensions?.rows ?? this.rows;
            this.terminal.resize(columns, rows);

            if (xtermElement) {
                // Keep the xterm viewport at the visible terminal width. The rendered
                // screen can still overflow horizontally, but the vertical scrollbar
                // remains reachable at the right edge of the Logs panel.
                xtermElement.style.width = "100%";
            }
        },

        terminalWriteProxy() {
            return {
                write: (data) => this.writeTerminalData(data),
            };
        },

        writeTerminalData(data) {
            this.appendSearchData(data);
            if (this.mode === "displayOnly") {
                const longestIncomingLine = this.stripAnsi(String(data ?? ""))
                    .split(/\r?\n/)
                    .reduce((longest, line) => Math.max(longest, line.length), 0);
                const longestLine = Math.max(longestIncomingLine, this.partialSearchLine.length);
                if (longestLine > this.longestOutputLine) {
                    this.longestOutputLine = longestLine;
                    if (!this.wrapLines) {
                        this.updateTerminalSize();
                    }
                }
            }
            const pausedViewportY = this.mode === "displayOnly" && !this.followOutput
                ? (this.pausedViewportY ?? this.terminal.buffer.active.viewportY)
                : null;

            this.terminal.write(data, () => {
                if (this.mode !== "displayOnly") {
                    return;
                }

                if (this.followOutput) {
                    this.terminal.scrollToBottom();
                    return;
                }

                if (pausedViewportY !== null) {
                    const maxViewportY = Math.max(0, this.terminal.buffer.active.length - this.terminal.rows);
                    this.pausedViewportY = Math.min(pausedViewportY, maxViewportY);
                    this.terminal.scrollToLine(this.pausedViewportY);
                }
            });
        },

        clearLogDisplay() {
            if (this.mode !== "displayOnly" || !this.terminal) {
                return;
            }
            this.search("");
            this.resetSearchBuffer();
            this.pausedViewportY = this.followOutput ? null : 0;
            // Queue the erase after pending writes. xterm.clear() retains the cursor line.
            this.terminal.write("\x1b[2J\x1b[3J\x1b[H", () => {
                if (!this.followOutput) {
                    this.pausedViewportY = 0;
                    this.terminal.scrollToLine(0);
                }
            });
        },

        resetSearchBuffer() {
            this.searchLines = [];
            this.partialSearchLine = "";
            this.lastSearchTerm = "";
            this.lastSearchLine = -1;
            this.longestOutputLine = 0;
        },

        appendSearchData(data) {
            const plain = this.stripAnsi(String(data ?? ""))
                .replace(/\r\n/g, "\n")
                .replace(/\r/g, "\n");
            const chunks = plain.split("\n");
            if (chunks.length === 0) {
                return;
            }
            this.partialSearchLine += chunks[0];
            for (let index = 1; index < chunks.length; index++) {
                this.searchLines.push(this.partialSearchLine);
                this.partialSearchLine = chunks[index];
            }
            if (this.searchLines.length > 100000) {
                this.searchLines.splice(0, this.searchLines.length - 100000);
            }
        },

        stripAnsi(value) {
            return value
                .replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, "")
                .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "")
                .replace(/\x1B[@-Z\\-_]/g, "");
        },

        search(term, previous = false) {
            if (!term) {
                try {
                    this.terminalSearchAddOn.clearDecorations();
                } catch (error) {
                    console.debug("xterm search addon cleanup failed", error);
                }
                this.terminal.clearSelection();
                this.lastSearchTerm = "";
                this.lastSearchLine = -1;
                return false;
            }
            const options = {
                caseSensitive: false,
                wholeWord: false,
                regex: false,
            };
            this.suppressSelectionCopy = true;
            let addonFound = false;
            try {
                addonFound = previous
                    ? this.terminalSearchAddOn.findPrevious(term, options)
                    : this.terminalSearchAddOn.findNext(term, options);
            } catch (error) {
                console.debug("xterm search addon failed, using log search fallback", error);
            }
            const match = this.findInBuffer(term, previous);
            if (match) {
                this.revealSearchMatch(match);
                return true;
            }
            const capturedMatch = this.findInCapturedLogs(term, previous);
            if (capturedMatch) {
                const bufferMatch = this.findBufferLineForText(capturedMatch.text, term, previous);
                if (bufferMatch) {
                    this.revealSearchMatch(bufferMatch);
                    return true;
                }
            }
            if (addonFound) {
                const selection = this.terminal.getSelectionPosition();
                if (selection?.start) {
                    this.revealSearchMatch({
                        line: selection.start.y,
                        column: selection.start.x,
                        text: "",
                    });
                }
                return true;
            }
            window.setTimeout(() => {
                this.suppressSelectionCopy = false;
            }, 100);
            return false;
        },

        findInBuffer(term, previous = false) {
            const needle = term.toLowerCase();
            const buffer = this.terminal.buffer.active;
            const total = buffer.length;
            if (!needle || total <= 0) {
                return null;
            }

            let start;
            if (this.lastSearchTerm === needle && this.lastSearchLine >= 0) {
                start = this.lastSearchLine + (previous ? -1 : 1);
            } else {
                start = previous ? total - 1 : 0;
            }

            const step = previous ? -1 : 1;
            for (let offset = 0; offset < total; offset++) {
                const lineIndex = (start + offset * step + total) % total;
                const line = buffer.getLine(lineIndex)?.translateToString(true).toLowerCase() ?? "";
                if (line.includes(needle)) {
                    this.lastSearchTerm = needle;
                    this.lastSearchLine = lineIndex;
                    return {
                        line: lineIndex,
                        column: line.indexOf(needle),
                        text: line,
                    };
                }
            }
            return null;
        },

        findInCapturedLogs(term, previous = false) {
            const needle = term.toLowerCase();
            const lines = this.partialSearchLine
                ? [ ...this.searchLines, this.partialSearchLine ]
                : this.searchLines;
            const total = lines.length;
            if (!needle || total <= 0) {
                return null;
            }

            const start = previous ? total - 1 : 0;
            const step = previous ? -1 : 1;
            for (let offset = 0; offset < total; offset++) {
                const index = (start + offset * step + total) % total;
                const text = lines[index] ?? "";
                if (text.toLowerCase().includes(needle)) {
                    return { text,
                        column: text.toLowerCase().indexOf(needle) };
                }
            }
            return null;
        },

        findBufferLineForText(text, term, previous = false) {
            const buffer = this.terminal.buffer.active;
            const total = buffer.length;
            const plainText = this.normalizeSearchText(text);
            const needle = term.toLowerCase();
            const start = previous ? total - 1 : 0;
            const step = previous ? -1 : 1;
            for (let offset = 0; offset < total; offset++) {
                const lineIndex = (start + offset * step + total) % total;
                const line = buffer.getLine(lineIndex)?.translateToString(true) ?? "";
                const normalized = this.normalizeSearchText(line);
                if (normalized.includes(plainText) || normalized.includes(needle)) {
                    return {
                        line: lineIndex,
                        column: Math.max(0, normalized.indexOf(needle)),
                        text: normalized,
                    };
                }
            }
            return null;
        },

        getCapturedLogLines(limit = null) {
            const lines = [ ...this.searchLines ];
            if (this.partialSearchLine) {
                lines.push(this.partialSearchLine);
            }
            while (lines.length > 0 && lines[lines.length - 1] === "") {
                lines.pop();
            }
            if (Number.isInteger(limit) && limit > 0) {
                return lines.slice(-limit);
            }
            return lines;
        },

        normalizeSearchText(value) {
            return this.stripAnsi(String(value ?? ""))
                .replace(/\s+/g, " ")
                .trim()
                .toLowerCase();
        },

        revealSearchMatch(match) {
            const targetLine = Math.max(0, match.line - Math.floor(this.terminal.rows / 2));
            this.terminal.scrollToLine(targetLine);
            window.requestAnimationFrame(() => {
                this.suppressSelectionCopy = true;
                this.terminal.selectLines(match.line, match.line);
                // Keep focus in the search field, not xterm's hidden keyboard input.
                window.setTimeout(() => {
                    this.suppressSelectionCopy = false;
                }, 100);
            });
        },
        touchStart(event) {
            this.touch = null;
            // Keep xterm's native mouse reporting and full-screen controls.
            if (this.terminal.buffer.active.type !== "normal" || this.terminal.modes.mouseTrackingMode !== "none") {
                return;
            }
            // xterm otherwise cancels the gesture on document, even at the
            // scrollback limits, preventing taps and native page scrolling.
            event.stopPropagation();
            if (event.touches.length === 1) {
                const { clientX, clientY } = event.touches[0];
                this.touch = {
                    x: clientX,
                    y: clientY,
                    start: event.timeStamp,
                    moved: false,
                };
            }
        },

        touchMove(event) {
            if (!this.touch || event.touches.length !== 1) {
                this.touch = null;
                return;
            }
            event.stopPropagation();
            const { clientX, clientY } = event.touches[0];
            const delta = this.touch.y - clientY;
            if (!this.touch.moved && Math.max(Math.abs(delta), Math.abs(clientX - this.touch.x)) < 6) {
                return;
            }
            this.touch.moved = true;
            const buffer = this.terminal.buffer.active;
            if (Math.abs(clientX - this.touch.x) > Math.abs(delta) ||
                (delta < 0 && buffer.viewportY === 0) || (delta > 0 && buffer.viewportY === buffer.baseY)) {
                return;
            }
            if (event.cancelable) {
                event.preventDefault();
                const height = this.$refs.terminal.querySelector(".xterm-screen").clientHeight / this.terminal.rows;
                const lines = Math.trunc(delta / (height || 1));
                if (lines) {
                    this.terminal.scrollLines(lines);
                    this.touch.y -= lines * height;
                    this.touch.x = clientX;
                }
            }
        },

        touchEnd(event) {
            if (!this.touch) {
                return;
            }
            event.stopPropagation();
            if (!this.touch.moved && event.timeStamp - this.touch.start < 500 && this.mode !== "displayOnly") {
                this.terminal.focus();
            }
            this.touch = null;
        },

        handleBrowserPaste(event) {
            if (this.mode === "displayOnly") {
                return;
            }
            const text = event.clipboardData?.getData("text/plain");
            if (!text) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            this.pasteText(text);
        },

        /**
         * Handle text selection in terminal - copy to clipboard
         */
        handleSelection() {
            if (this.suppressSelectionCopy) {
                return;
            }
            const selectedText = this.terminal.getSelection();
            if (selectedText && selectedText.length > 0) {
                this.copyToClipboard(selectedText);
            }
        },

        /**
         * Copy text to clipboard
         */
        async copyToClipboard(text) {
            if (!navigator.clipboard?.writeText) {
                return;
            }
            try {
                await navigator.clipboard.writeText(text);
                console.debug("Text copied to clipboard:", text);
            } catch (error) {
                console.error("Failed to copy to clipboard:", error);
            }
        },
    }
};
</script>

<style scoped lang="scss">
.terminal-wrapper {
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
}

.main-terminal {
    height: 100%;
}

.terminal-no-wrap {
    overflow-x: auto;
    overflow-y: hidden;
}
</style>

<style lang="scss">
.terminal {
    background-color: black !important;
    height: 100%;
}
</style>
