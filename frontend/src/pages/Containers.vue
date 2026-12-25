<template>
    <div v-if="admin" class="inventory">
        <div class="d-flex flex-wrap gap-2 align-items-center mb-3">
            <h1 class="mb-0 me-auto">{{ $t("topology.containers") }} <small>{{ visible.length }} / {{ rows.length }}</small></h1>
            <button class="btn btn-normal" :disabled="loading" @click="refresh">
                <span v-if="loading" class="spinner-border spinner-border-sm" /> {{ $t("refresh") }}
            </button>
        </div>
        <div class="filters mb-3">
            <label>{{ $t("watcher.audit.search") }}<input v-model.trim="query" type="search" class="form-control"></label>
            <label>{{ $t("inventory.origin") }}
                <select v-model="origin" class="form-select">
                    <option value="">{{ $t("topology.all") }}</option>
                    <option value="managed">Dockge</option>
                    <option value="external">{{ $t("dockerResources.tab.containers") }}</option>
                </select>
            </label>
            <label>{{ $t("containerInstance.state") }}
                <select v-model="state" class="form-select">
                    <option value="">{{ $t("topology.all") }}</option>
                    <option v-for="status in states" :key="status" :value="status">{{ statusLabel(status) }}</option>
                </select>
            </label>
            <label>{{ $t("topology.instance") }}
                <select v-model="instance" class="form-select">
                    <option value="*">{{ $t("topology.all") }}</option>
                    <option v-if="instance !== '*' && !endpoints.includes(instance)" :value="instance" disabled>{{ instance }} · {{ $t("home.scope.unavailable") }}</option>
                    <option v-for="ep in endpoints" :key="ep" :value="ep">{{ label(ep) }}</option>
                </select>
            </label>
        </div>
        <div v-for="ep in failed" :key="ep" class="alert alert-warning">{{ label(ep) }} · {{ $t("containerInstance.unavailable") }}</div>
        <div v-if="error" class="alert alert-danger" role="alert">{{ error }}</div>
        <section v-if="selected" ref="panelElement" class="shadow-box p-3 mb-3">
            <div class="d-flex align-items-center gap-2 mb-2 flex-wrap">
                <h2 class="h5 mb-0">{{ selected.name }} · {{ label(selected.endpoint) }}</h2>
                <select v-if="panel === 'shell'" v-model="shell" class="form-select w-auto" :aria-label="$t('containerShell.choose')" @change="newSession">
                    <option v-for="choice in shells" :key="choice">{{ choice }}</option>
                </select>
                <button class="btn btn-sm btn-normal ms-auto" @click="selected = null">{{ $t("close") }}</button>
            </div>
            <ContainerLogTabs v-if="panel === 'logs'" :key="selected.key + selected.state" inventory stack-name="" :endpoint="selected.endpoint" :containers="[selected]" />
            <Terminal v-else-if="panel === 'shell'" :key="session" mode="interactive" :container-id="selected.id" :name="session" :endpoint="selected.endpoint" :shell="shell" :rows="16" />
            <pre v-else>{{ details ? JSON.stringify(details, null, 2) : $t("containerInstance.loading") }}</pre>
        </section>
        <div class="shadow-box table-responsive">
            <table class="table align-middle mb-0">
                <thead>
                    <tr>
                        <th v-for="(title, column) in columns" :key="column" :aria-sort="sort === column ? (ascending ? 'ascending' : 'descending') : 'none'">
                            <button class="sort" @click="order(column)">{{ title }} {{ sort === column ? (ascending ? "↑" : "↓") : "" }}</button>
                        </th>
                        <th>{{ $t("actions") }}</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="row in visible" :key="row.key">
                        <td><strong>{{ row.name }}</strong><small class="d-block">{{ row.id.slice(0, 12) }}</small></td>
                        <td>{{ row.image }}</td>
                        <td><span class="badge" :class="row.state === 'running' ? 'bg-success' : 'bg-secondary'">{{ statusLabel(row.state) }}</span></td>
                        <td>{{ row.cpu || "-" }}</td><td>{{ row.ram?.split(" / ")[0] || "-" }}</td>
                        <td>{{ row.ports || "-" }}</td>
                        <td>
                            {{ source(row) }}
                            <router-link v-if="row.stack" class="d-block" :to="stackPath(row)">{{ row.stack }}</router-link>
                            <small v-else class="d-block">{{ row.project }}</small>
                        </td>
                        <td>{{ label(row.endpoint) }}</td>
                        <td>
                            <div class="d-flex flex-wrap gap-1">
                                <button
                                    v-for="action in actions(row)" :key="action" class="btn btn-sm" :class="action === 'rm' ? 'btn-outline-danger' : 'btn-normal'"
                                    :disabled="!!busy" @click="run(row, action)"
                                >
                                    {{ $t(names[action]) }}
                                </button>
                            </div>
                            <small v-if="row.protected">{{ $t("inventory.protected") }}</small>
                        </td>
                    </tr>
                </tbody>
            </table>
            <p v-if="!visible.length" class="p-3" role="status">{{ $t(loading ? "containerInstance.loading" : "dockerResources.containers.noContainers") }}</p>
        </div>
    </div>
    <p v-else>{{ $t("access.denied") }}</p>
</template>

<script>
import ContainerLogTabs from "../components/ContainerLogTabs.vue";
import { CONTAINER_SHELLS } from "../../../common/container-shell";

function memory(value) {
    const match = value?.match(/^([\d.]+)\s*([KMGT]?)(i?)B/i);
    return match ? Number(match[1]) * (match[3] ? 1024 : 1000) ** (" KMGT".indexOf(match[2].toUpperCase() || " ")) : -1;
}

export default {
    components: { ContainerLogTabs },
    data() {
        return {
            rows: [],
            failed: [],
            loading: false,
            generation: 0,
            timer: null,
            busy: "",
            error: "",
            query: typeof this.$route.query.id === "string" ? this.$route.query.id : "",
            instance: typeof this.$route.query.endpoint === "string" ? this.$route.query.endpoint : "*",
            origin: this.$route.query.origin === "external" ? "external" : "",
            state: "",
            sort: "name",
            ascending: true,
            selected: null,
            panel: "",
            details: null,
            session: "",
            shell: "sh",
            shells: CONTAINER_SHELLS,
            names: { logs: "stackLogs",
                shell: "terminal",
                inspect: "inventory.inspect",
                start: "startStack",
                restart: "restartStack",
                stop: "stopStack",
                rm: "deleteContainer" },
        };
    },
    computed: {
        admin() {
            return this.$root.userAccess?.role === "admin";
        },
        endpoints() {
            return [ ...new Set([ "", ...Object.keys(this.$root.agentList || {}) ]) ].filter(ep => ep || !this.$root.info?.hubOnly);
        },
        columns() {
            return { name: this.$t("dockerResources.containers.cols.name"),
                image: this.$t("dockerImage"),
                state: this.$t("containerInstance.state"),
                cpu: "CPU",
                ram: "RAM",
                ports: this.$t("port", 2),
                origin: this.$t("inventory.origin"),
                endpoint: this.$t("topology.instance") };
        },
        states() {
            return [ ...new Set([ ...this.rows.map(row => row.state), this.state ].filter(Boolean)) ].sort();
        },
        visible() {
            const query = this.query.toLowerCase();
            const value = row => {
                if (this.sort === "endpoint") {
                    return this.label(row.endpoint);
                }
                if (this.sort === "origin") {
                    return this.source(row);
                }
                if (this.sort === "ram") {
                    return memory(row.ram);
                }
                if (this.sort === "cpu") {
                    return parseFloat(row.cpu || "-1");
                }
                return row[this.sort];
            };
            return this.rows.filter(row => (!this.origin || (this.origin === "managed") === (row.origin === "managed"))
                && (!this.state || this.state === row.state) && (this.instance === "*" || this.instance === row.endpoint)
                && [ row.name, row.image, row.id, row.project, row.stack, row.ports, this.label(row.endpoint) ].join(" ").toLowerCase().includes(query))
                .sort((a, b) => {
                    const x = value(a);
                    const y = value(b);
                    return (this.ascending ? 1 : -1) * (typeof x === "number" ? x - y : x.localeCompare(y, undefined, { numeric: true }));
                });
        },
    },
    watch: {
        endpoints() {
            this.refresh();
        },
        admin() {
            this.selected = null;
            this.refresh();
        },
    },
    mounted() {
        this.refresh();
        this.timer = setInterval(() => {
            if (!document.hidden && !this.loading && !this.busy) {
                this.refresh();
            }
        }, 15000);
    },
    beforeUnmount() {
        this.generation++;
        clearInterval(this.timer);
    },
    methods: {
        label(ep) {
            return this.$root.endpointDisplayFunction(ep) || this.$t("localInstance");
        },
        statusLabel(state) {
            return this.$t("dockerResources.containers.state." + state);
        },
        source(row) {
            if (row.origin === "managed") {
                return "Dockge";
            }
            return this.$t(row.origin === "external" ? "inventory.compose" : "access.standaloneContainer");
        },
        stackPath(row) {
            return "/compose/" + encodeURIComponent(row.stack) + (row.endpoint ? "/" + encodeURIComponent(row.endpoint) : "");
        },
        order(column) {
            this.ascending = this.sort !== column || !this.ascending;
            this.sort = column;
        },
        actions(row) {
            const list = [ "inspect", "logs" ];
            if (!row.protected) {
                if (row.state === "running") {
                    list.push("shell", "restart", "stop");
                }
                if ([ "exited", "created" ].includes(row.state)) {
                    list.push("start");
                }
                if ([ "exited", "created", "dead" ].includes(row.state)) {
                    list.push("rm");
                }
            }
            return list;
        },
        request(endpoint, action, id = "") {
            return new Promise(resolve => {
                const timer = setTimeout(() => resolve({ ok: false }), this.busy && action !== "list" ? 125000 : 20000);
                this.$root.emitAgent(endpoint, "containerManager", action, id, null, result => {
                    clearTimeout(timer);
                    resolve(result);
                });
            });
        },
        async refresh() {
            const generation = ++this.generation;
            if (this.instance !== "*" && this.instance !== this.$route.query.endpoint && !this.endpoints.includes(this.instance)) {
                this.instance = "*";
            }
            if (!this.admin) {
                this.rows = [];
                return;
            }
            this.rows = this.rows.filter(row => this.endpoints.includes(row.endpoint));
            this.failed = [];
            this.loading = true;
            const snapshots = new Map();
            await Promise.all(this.endpoints.map(async endpoint => {
                const result = await this.request(endpoint, "list");
                if (generation !== this.generation) {
                    return;
                }
                snapshots.set(endpoint, result.ok ? result.rows.map(row => ({ ...row,
                    endpoint,
                    key: endpoint + "/" + row.id })) : null);
                this.failed = [ ...snapshots.keys() ].filter(ep => !snapshots.get(ep));
                this.rows = this.endpoints.flatMap(ep => snapshots.has(ep) ? snapshots.get(ep) || [] : this.rows.filter(r => r.endpoint === ep));
            }));
            if (generation !== this.generation) {
                return;
            }
            this.loading = false;
            const row = this.rows.find(item => item.key === this.selected?.key);
            if (!row || !this.actions(row).includes(this.panel)) {
                this.selected = null;
            } else {
                this.selected = row;
            }
        },
        newSession() {
            this.session = "container-exec-" + this.selected.endpoint + "-inventory-" + Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
        },
        async run(row, action) {
            const target = this.label(row.endpoint) + " / " + row.name + " (" + row.id.slice(0, 12) + ")";
            this.error = "";
            if ([ "inspect", "logs", "shell" ].includes(action)) {
                this.selected = row;
                this.panel = action;
                this.$nextTick(() => this.$refs.panelElement?.scrollIntoView({ block: "nearest" }));
                this.details = null;
                if (action === "shell") {
                    this.newSession();
                }
                if (action !== "inspect") {
                    return;
                }
            } else {
                if (!window.confirm(this.$t(this.names[action]) + " · " + target + "?")) {
                    return;
                }
                if (action === "rm" && !window.confirm(target + "\n" + this.$t("dockerResources.containers.confirm1Warning") + "\n" + this.$t("dockerResources.containers.confirm2Body"))) {
                    return;
                }
            }
            this.busy = row.key;
            const result = await this.request(row.endpoint, action, row.id);
            this.busy = "";
            if (!result.ok) {
                this.error = target + " · " + this.$t("containerInstance.unavailable");
                if (action === "inspect") {
                    this.selected = null;
                }
            }
            if (action === "inspect") {
                this.details = result.details;
            } else {
                await this.refresh();
            }
        },
    },
};
</script>

<style scoped>
.inventory { min-width: 0; }
.filters { display: grid; gap: .75rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); }
.sort { color: inherit; background: none; border: 0; padding: 0; white-space: nowrap; }
td { overflow-wrap: anywhere; min-width: 6rem; font-size: .9rem; }
td:first-child, td:nth-child(2) { min-width: 9rem; }
td:last-child { min-width: 14rem; }
pre { max-height: 45vh; overflow: auto; }
small { opacity: .8; font-size: .8rem; }
</style>
