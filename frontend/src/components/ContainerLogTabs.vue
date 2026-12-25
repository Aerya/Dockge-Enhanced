<template>
    <section class="container-log-tabs mb-2">
        <div v-if="!inventory" class="log-tabs" role="tablist" :aria-label="$t('logTabs.heading')">
            <button type="button" role="tab" :aria-selected="!selected" :class="{ active: !selected }" @click="select('')">{{ $t("logServiceAll") }}</button>
            <button v-for="container in containers" :key="container.id" type="button" role="tab" :aria-selected="selected === container.id" :class="{ active: selected === container.id }" :title="container.id" @click="select(container.id)">
                {{ container.name || container.service }} <small>{{ container.id.slice(0, 8) }}</small>
            </button>
        </div>
        <div v-if="selected && view" role="tabpanel" :aria-label="selected" class="mt-2">
            <div class="d-flex flex-wrap gap-2 mb-2">
                <input v-model="view.search" type="search" class="form-control form-control-sm log-search" :placeholder="$t('logSearchPlaceholder')" :aria-label="$t('logSearchPlaceholder')">
                <button type="button" class="btn btn-sm btn-normal" @click="togglePause">{{ $t(view.paused ? 'logTabs.resume' : 'logTabs.pause') }}</button>
                <button type="button" class="btn btn-sm btn-normal" :title="$t('logClearPauseHint')" @click="clearDisplay">{{ $t("logClearDisplay") }}</button>
                <button type="button" class="btn btn-sm btn-normal" :disabled="loading" @click="refresh">{{ $t("Refresh") }}</button>
            </div>
            <div v-if="error" class="alert alert-warning" role="alert">{{ error }}</div>
            <div v-if="view.cleared" role="status" class="small mb-1">{{ $t("logClearPauseHint") }}</div>
            <pre ref="output" class="log-output" @scroll="rememberScroll">{{ filteredLogs || $t("containerInstance.noLogs") }}</pre>
            <div class="form-text">{{ inventory ? $t("inventory.live") : $t("containerInstance.logsHint") + " " + $t("logTabs.retention") }}</div>
        </div>
    </section>
</template>

<script>
export default {
    props: {
        inventory: Boolean,
        containers: { type: Array,
            default: () => [] },
        stackName: { type: String,
            required: true },
        endpoint: { type: String,
            default: "" },
        enabled: { type: Boolean,
            default: true },
    },
    emits: [ "selection" ],
    data: () => ({ selected: "",
        views: {},
        stream: "",
        needsSnapshot: true,
        error: "",
        loading: false,
        request: 0,
        timer: null,
        timeout: null,
        disposed: false }),
    computed: {
        view() {
            return this.views[this.selected];
        },
        filteredLogs() {
            const view = this.view;
            if (!view) {
                return "";
            }
            const query = view.search.toLocaleLowerCase();
            const lines = view.logs.split("\n").filter(line => !query || line.toLocaleLowerCase().includes(query));
            const start = Date.parse(view.startedAt ?? this.containers?.find(item => item.id === this.selected)?.startedAt ?? "");
            if (Number.isFinite(start)) {
                // Docker returns stdout and stderr separately. Each stream may cross the boundary.
                let current = false;
                const marked = [];
                for (const line of lines) {
                    const stamp = line.match(/^(\d{4}-\d{2}-\d{2}T\S+) /);
                    const time = Date.parse(stamp?.[1] ?? "");
                    if (Number.isFinite(time)) {
                        if (!current && time >= start) {
                            marked.push("--- " + this.$t("logStartMarker", { time: new Date(start).toLocaleString() }) + " ---");
                        }
                        current = time >= start;
                    }
                    marked.push(line);
                }
                return marked.join("\n");
            }
            return lines.join("\n");
        },
    },
    watch: {
        containers() {
            const ids = new Set(this.containers.map(c => c.id));
            for (const id of Object.keys(this.views)) {
                if (!ids.has(id)) {
                    delete this.views[id];
                }
            }
            if (this.selected && !ids.has(this.selected)) {
                this.select("");
            }
        },
        enabled(value) {
            if (!value) {
                this.cancel();
            } else if (!this.view?.paused) {
                this.refresh();
            }
        },
        stackName() {
            this.reset();
        },
        endpoint() {
            this.reset();
        },
    },
    mounted() {
        if (this.inventory) {
            this.stream = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
            this.select(this.containers[0].id);
        } else {
            this.$emit("selection", false);
        }
        this.timer = setInterval(() => {
            if (!document.hidden && !this.view?.paused) {
                this.refresh();
            }
        }, this.inventory ? 1000 : 10000);
    },
    beforeUnmount() {
        this.disposed = true;
        if (this.inventory) {
            this.$root.emitAgent(this.endpoint, "containerManager", "leaveLogs", this.selected, this.stream, () => {});
        }
        clearInterval(this.timer);
        this.cancel();
    },
    methods: {
        togglePause() {
            this.view.paused = !this.view.paused;
            if (this.view.paused) {
                this.cancel();
            }
            if (!this.view.paused) {
                this.view.cleared = false;
                this.refresh();
            }
        },
        clearDisplay() {
            this.cancel();
            this.view.logs = "";
            this.view.search = "";
            this.view.scroll = 0;
            this.view.paused = true;
            this.view.cleared = true;
        },
        cancel() {
            this.needsSnapshot = true;
            this.request++;
            clearTimeout(this.timeout);
            this.loading = false;
        },
        reset() {
            this.select("");
            this.views = {};
        },
        rememberScroll() {
            if (this.view && this.$refs.output) {
                this.view.scroll = this.$refs.output.scrollTop;
            }
        },
        select(id) {
            this.rememberScroll();
            this.cancel();
            this.error = "";
            this.selected = id;
            if (id && !this.views[id]) {
                // Bound cached snapshots; only the selected container is polled.
                const keys = Object.keys(this.views);
                if (keys.length >= 20) {
                    delete this.views[keys[0]];
                }
                this.views[id] = { logs: "",
                    search: "",
                    paused: false,
                    scroll: 0 };
            }
            this.$emit("selection", Boolean(id));
            this.$nextTick(() => {
                if (this.$refs.output) {
                    this.$refs.output.scrollTop = this.view?.scroll || 0;
                }
            });
            if (!this.view?.paused) {
                this.refresh();
            }
        },
        refresh() {
            if (!this.enabled || !this.selected || this.loading || this.disposed) {
                return;
            }
            const id = this.selected;
            const request = ++this.request;
            this.loading = true;
            this.timeout = setTimeout(() => {
                if (this.request === request) {
                    this.cancel();
                    this.error = this.$t("logTabs.timeout");
                }
            }, 10000);
            const operation = this.needsSnapshot || this.error ? "snapshot" : "logs";
            const args = this.inventory ? [ "containerManager", operation, id, this.stream ] : [ "containerInstanceLogs", this.stackName, id ];
            this.$root.emitAgent(this.endpoint, ...args, res => {
                if (this.disposed || request !== this.request || id !== this.selected) {
                    return;
                }
                clearTimeout(this.timeout);
                this.loading = false;
                if (!res.ok) {
                    this.view.logs = "";
                    this.error = this.$t("logTabs.unavailable");
                    return;
                }
                this.needsSnapshot = false;
                if (res.unchanged) {
                    return;
                }
                const output = this.$refs.output;
                const follow = this.inventory && output && output.scrollHeight - output.scrollTop - output.clientHeight < 12;
                this.rememberScroll();
                this.view.cleared = false;
                this.view.startedAt = res.startedAt;
                this.view.logs = String(res.logs || "");
                this.error = "";
                this.$nextTick(() => {
                    if (this.$refs.output) {
                        this.$refs.output.scrollTop = follow ? this.$refs.output.scrollHeight : this.view?.scroll || 0;
                    }
                });
            });
        },
    },
};
</script>

<style scoped>
.log-tabs { display: flex; gap: .3rem; overflow-x: auto; max-width: 100%; padding-bottom: .3rem; }
.log-tabs button { flex: 0 0 auto; border: 1px solid var(--bs-border-color, #555); border-radius: .4rem; background: transparent; color: inherit; padding: .3rem .6rem; }
.log-tabs button.active { background: var(--bs-primary, #608bc6); color: #fff; }
.log-tabs small { opacity: .7; }
.log-search { max-width: 24rem; }
.log-output { height: 320px; max-height: 45vh; overflow: auto; white-space: pre; background: #111; color: #ddd; padding: .6rem; border-radius: .3rem; font-size: .8rem; }
</style>
