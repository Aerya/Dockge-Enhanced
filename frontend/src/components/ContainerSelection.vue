<template>
    <details v-if="instances.length || results.length || busy" class="container-selection shadow-box p-3 mb-3">
        <summary class="fw-semibold">{{ $t("selection.title") }} ({{ selected.length }}/{{ instances.length }})</summary>
        <div class="d-flex flex-wrap align-items-center gap-2 my-2">
            <label class="me-auto">
                <input type="checkbox" class="form-check-input me-1" :checked="!!instances.length && selected.length === instances.length" :disabled="busy || !instances.length" @change="selected = $event.target.checked ? instances.map(item => item.id) : []">
                {{ $t("selection.visible") }}
            </label>
            <button v-for="action in actions" :key="action" type="button" class="btn btn-sm btn-normal" :disabled="busy || !targets(action).length" @click="run(action)">
                {{ $t(action + "Stack") }} ({{ targets(action).length }})
            </button>
        </div>
        <div class="selection-list">
            <label v-for="item in instances" :key="item.id" class="d-flex align-items-center gap-2 py-1">
                <input v-model="selected" type="checkbox" class="form-check-input flex-shrink-0" :value="item.id" :disabled="busy">
                <span class="text-break">{{ item.name }}</span>
                <code class="ms-auto">{{ item.id.slice(0, 12) }}</code>
                <small>{{ item.state }}</small>
            </label>
        </div>
        <div v-if="lastAction" role="status" class="mt-2">
            <strong>{{ $t(lastAction + "Stack") }} · {{ results.length }}/{{ total }}</strong>
            <span v-if="busy" class="spinner-border spinner-border-sm ms-2"></span>
            <div v-if="batchError" class="text-break text-warning">{{ batchError }}</div>
            <div v-for="row in results" :key="row.id" class="text-break" :class="{ 'text-warning': row.status !== 'watcher.audit.success' }">
                {{ row.name }} · {{ $t(row.status) }}<span v-if="row.reason"> · {{ row.reason }}</span>
            </div>
        </div>
    </details>
</template>

<script>
import { localizeServerMessage } from "../server-message";

export default {
    props: {
        instances: { type: Array,
            required: true },
        stackName: { type: String,
            required: true },
        endpoint: { type: String,
            required: true },
    },
    emits: [ "refresh" ],
    data: () => ({
        actions: [ "start", "stop", "restart" ],
        selected: [],
        busy: false,
        disposed: false,
        results: [],
        total: 0,
        lastAction: "",
        batchError: "",
    }),
    watch: {
        instances(items) {
            const visible = new Set(items.map(item => item.id));
            this.selected = this.selected.filter(id => visible.has(id));
        },
    },
    beforeUnmount() {
        this.disposed = true;
    },
    methods: {
        reason(response) {
            const message = response?.msg;
            if (response?.msgi18n && typeof message?.key === "string") {
                return this.$t(message.key, message.values);
            }
            return typeof message === "string" ? localizeServerMessage(message, (key, values) => this.$t(key, values || {})) : "";
        },
        eligible(item, action) {
            return action === "start" ? [ "exited", "created" ].includes(item.state) : item.state === "running";
        },
        targets(action) {
            const ids = new Set(this.selected);
            return this.instances.filter(item => ids.delete(item.id) && this.eligible(item, action));
        },
        async run(action) {
            if (this.busy || !this.actions.includes(action)) {
                return;
            }
            const batch = this.targets(action);
            const stack = this.stackName;
            const endpoint = this.endpoint;
            if (!batch.length || !window.confirm(this.$t("selection.confirm", {
                action: this.$t(action + "Stack"),
                stack,
                instance: endpoint || this.$t("localInstance"),
                names: batch.map(item => item.name).join(", "),
            }))) {
                return;
            }
            this.busy = true;
            this.lastAction = action;
            this.total = batch.length;
            this.results = [];
            this.batchError = "";
            const socket = this.$root.getSocket();
            let pending = "";
            const request = async (event, ...args) => {
                if (!socket.connected) {
                    throw new Error("Disconnected");
                }
                if (event === "containerInstanceAction") {
                    pending = args[0];
                }
                return socket.timeout(90000).emitWithAck("agent", endpoint, event, stack, ...args);
            };
            try {
                for (const { id, name } of batch) {
                    if (this.disposed) {
                        return;
                    }
                    // Earlier commands may take minutes. Recheck each target before dispatch.
                    const inventory = await request("containerInstances");
                    if (this.disposed) {
                        return;
                    }
                    if (!inventory?.ok || !Array.isArray(inventory.instances)) {
                        this.batchError = this.reason(inventory) || this.$t("containerInstance.unavailable");
                        break;
                    }
                    const current = inventory.instances.find(item => item.id === id);
                    if (!current || current.name !== name || !this.eligible(current, action) || !this.selected.includes(id) || !this.instances.some(item => item.id === id)) {
                        this.results.push({ id,
                            name,
                            status: "selection.skipped" });
                        continue;
                    }
                    const result = await request("containerInstanceAction", id, action);
                    pending = "";
                    this.results.push({ id,
                        name,
                        reason: result?.ok ? "" : this.reason(result),
                        status: result?.ok ? "watcher.audit.success" : "deployment.failed" });
                }
            } catch {
                this.batchError = this.$t("containerInstance.unavailable");
                // No retries: a lost acknowledgement may follow a completed action.
            } finally {
                for (const { id, name } of batch.slice(this.results.length)) {
                    this.results.push({ id,
                        name,
                        status: pending === id ? "selection.unknown" : "selection.skipped" });
                }
                this.busy = false;
                this.selected = [];
                if (!this.disposed) {
                    this.$emit("refresh");
                }
            }
        },
    },
};
</script>

<style scoped>
.selection-list {
    max-height: 17rem;
    overflow: auto;
}
</style>
