<template>
    <section class="shadow-box p-3 mb-3 topology-instance">
        <h3 class="h5">{{ label }}</h3>
        <p class="small text-secondary">{{ $t('topology.snapshot') }} {{ snapshot.capturedAt }} · {{ snapshot.containers.length }} {{ $t('topology.containers') }}</p>
        <NetworkConnections v-if="connectionsEnabled" :endpoint="endpoint" :instance-label="label" :containers="containers" :filter-active="filterActive" :show-results="!unifiedMap" @snapshots="$emit('snapshots', $event)" />
        <details class="inventory">
            <summary>{{ $t("networkMap.inventory") }} · {{ containers.length }} {{ $t("topology.containers") }}</summary>
            <p v-if="networkEnabled && !observation" class="text-warning">{{ $t("networkObservation.unavailable") }}</p>
            <TopologyObservation v-if="networkEnabled && observation" :observation="observation" :containers="containers" />
            <p v-if="snapshot.unavailable" class="text-warning">{{ $t('topology.partial', { count: snapshot.unavailable }) }}</p>
            <div v-if="snapshot.webLinks?.length" class="small mb-3"><strong>{{ $t('topology.configuredLinks') }}</strong><a v-for="(link, i) in snapshot.webLinks" :key="i" class="ms-3" :href="safeRoute(link.url)" target="_blank" rel="noopener noreferrer">{{ link.name }} ↗</a></div>
            <p v-if="!containers.length">{{ $t('topology.empty') }}</p>
            <div v-else-if="view === 'ports'" class="table-responsive">
                <table class="table table-sm">
                    <thead><tr><th>{{ $t('topology.address') }}</th><th :aria-sort="descending ? 'descending' : 'ascending'"><button class="btn btn-link p-0" @click="descending = !descending">{{ $t('topology.port') }} {{ descending ? '↓' : '↑' }}</button></th><th>{{ $t('topology.target') }}</th><th>{{ $t('topology.protocol') }}</th><th>Stack / {{ $t('topology.service') }}</th><th>{{ $t('topology.containers') }}</th></tr></thead>
                    <tbody>
                        <tr v-for="row in portRows" :key="row.key">
                            <td>{{ row.port.address }}</td><td><a v-if="portUrl(row.port)" :href="portUrl(row.port)" target="_blank" rel="noopener noreferrer" :title="$t('topology.webHint')">{{ row.port.published }} ↗</a><span v-else>{{ row.port.published }}</span></td>
                            <td>{{ row.port.target }}</td><td>{{ row.port.protocol.toUpperCase() }}</td><td><router-link v-if="route(row.container)" :to="route(row.container)">{{ row.container.stack }}</router-link><span v-else>{{ $t('topology.unmanaged') }}</span><small class="d-block">{{ row.container.service }}</small></td>
                            <td><router-link v-if="route(row.container, true)" :to="route(row.container, true)">{{ row.container.name }}</router-link><span v-else>{{ row.container.name }}</span><small v-if="row.container.external" class="d-block">{{ $t('topology.externalBadge') }}</small></td>
                        </tr>
                    </tbody>
                </table>
                <p v-if="!portRows.length" class="small">{{ $t('topology.noPorts') }}</p>
            </div>
            <div v-else class="stack-inventory">
                <details v-for="entry in inventoryGroups" :key="entry.name">
                    <summary><strong>{{ entry.name }}</strong> · {{ entry.containers.length }} {{ $t('topology.containers') }}</summary>
                    <div class="topology-graph">
                        <div><h4>{{ $t('topology.networks') }}</h4><div v-for="name in entry.networks" :key="name" class="topology-node">{{ name }}</div></div>
                        <div>
                            <h4>{{ $t('topology.containers') }}</h4>
                            <div v-for="c in entry.containers" :key="c.id" class="topology-node">
                                <button class="btn btn-link p-0 text-start" @click="selectContainer(c)">{{ c.name }}</button>
                                <small>{{ c.service }} · {{ c.state }}</small>
                                <small v-for="net in c.networks" :key="net.name">{{ networkLabel(net) }}</small>
                                <router-link v-if="route(c)" :to="route(c)" class="small">Stack ↗</router-link>
                            </div>
                        </div>
                        <div><h4>{{ $t('topology.ports') }}</h4><div v-for="c in entry.containers.filter(c => c.ports.length)" :key="c.id" class="topology-node"><strong>{{ c.name }}</strong><div v-for="(port, i) in c.ports" :key="i" class="small"><a v-if="portUrl(port)" :href="portUrl(port)" target="_blank" rel="noopener noreferrer">{{ port.address }}:{{ port.published }}</a><span v-else>{{ port.address }}:{{ port.published }}</span> → {{ port.target }}/{{ port.protocol }}</div></div></div>
                    </div>
                </details>
            </div>
            <div v-if="selected" class="small mt-3 topology-detail text-break" aria-live="polite">{{ selected }}</div>
            <div v-if="containers.some(c => c.routes?.length)" class="small mt-3">
                <h4 class="h6">{{ $t('topology.routes') }}</h4>
                <p class="text-secondary">{{ $t('topology.routesHint') }}</p>
                <div v-for="c in containers.filter(c => c.routes?.length)" :key="c.id">
                    <strong>{{ c.name }}</strong>
                    <div v-for="(webRoute, i) in c.routes" :key="i"><a :href="safeRoute(webRoute.url)" target="_blank" rel="noopener noreferrer">{{ webRoute.url }}</a> · {{ webRoute.source }}<span v-if="webRoute.targetPort"> → {{ webRoute.targetPort }}</span></div>
                </div>
            </div>
            <p v-for="c in containers.filter(c => c.hostPorts)" :key="c.id" class="small mt-2">{{ c.name }} — {{ $t(c.hostPorts === 'attributed' ? 'topology.hostAttributed' : 'topology.hostUnavailable') }}</p>
            <p v-if="containers.some(c => c.mode === 'host')" class="small text-warning mt-2">{{ $t('topology.hostNotice') }}</p>
        </details>
    </section>
</template>
<script>
import NetworkConnections from "./NetworkConnections.vue";
import TopologyObservation from "./TopologyObservation.vue";
import { topologyOwner } from "../../../common/docker-topology";
import { safeServiceUrl } from "../../../common/service-links";
import { networkLabel, topologyPortUrl, topologyRoute } from "../topology";
export default {
    components: { NetworkConnections,
        TopologyObservation },
    props: { unifiedMap: Boolean,
        filterActive: Boolean,
        connectionsEnabled: Boolean,
        networkEnabled: { type: Boolean,
            default: false },
        observation: { type: Object,
            default: null },
        snapshot: { type: Object,
            required: true },
        containers: { type: Array,
            required: true },
        contextIds: { type: Array,
            default: () => [] },
        endpoint: { type: String,
            default: "" },
        label: { type: String,
            required: true },
        view: { type: String,
            default: "map" } },
    emits: [ "snapshots" ],
    data: () => ({ paths: [],
        descending: false,
        selected: "",
        observer: null }),
    computed: {
        inventoryGroups() {
            const stacks = new Map();
            for (const c of this.containers) {
                const name = c.stack || this.$t("topology.unmanaged");
                const entry = stacks.get(name) || { name,
                    containers: [],
                    networks: new Set() };
                entry.containers.push(c);
                for (const n of c.networks) {
                    entry.networks.add(n.name);
                }
                const owner = topologyOwner(c, this.snapshot.containers);
                if (owner) {
                    entry.networks.add(owner.name + " · " + this.$t("topology.shared"));
                }
                stacks.set(name, entry);
            }
            return [ ...stacks.values() ].sort((a, b) => a.name.localeCompare(b.name));
        },
        publishing() {
            return this.containers.filter(c => c.ports.length);
        },
        portRows() {
            return this.containers.flatMap(c => c.ports.map((port, i) => ({ key: c.id + ":" + i,
                container: c,
                port }))).sort((a, b) => (this.descending ? -1 : 1) * (a.port.published - b.port.published || a.port.protocol.localeCompare(b.port.protocol)));
        },
        networkNodes() {
            const nodes = new Map();
            for (const c of this.containers) {
                if (c.mode.startsWith("container:")) {
                    const owner = topologyOwner(c, this.snapshot.containers);
                    const name = owner?.name || this.$t("topology.missingOwner");
                    nodes.set(c.mode, { key: c.mode,
                        name,
                        caption: this.$t("topology.shared"),
                        info: name + " · " + this.$t("topology.sharedHint") });
                } else {
                    for (const n of c.networks) {
                        const meta = this.snapshot.networks.find(net => net.name === n.name);
                        nodes.set("n-" + n.name, { key: "n-" + n.name,
                            name: n.name,
                            caption: meta?.driver || "",
                            info: [ n.name, meta?.driver, ...(meta?.subnets || []), ...this.snapshot.containers.filter(item => item.networks.some(net => net.name === n.name)).map(item => item.name) ].filter(Boolean).join(" · ") });
                    }
                }
            }
            return [ ...nodes.values() ];
        },
    },
    watch: { containers() {
        this.selected = "";
        this.$nextTick(this.draw);
    },
    view() {
        this.$nextTick(this.observe);
    } },
    mounted() {
        this.observe();
    },
    beforeUnmount() {
        this.observer?.disconnect();
    },
    methods: {
        networkLabel,
        safeRoute(value) {
            return safeServiceUrl(value) || undefined;
        },
        route(container, details) {
            return topologyRoute(container, this.endpoint, details);
        },
        portUrl(port) {
            return topologyPortUrl(port, this.snapshot, this.endpoint, this.$root.agentList[this.endpoint]?.url, location.hostname, location.protocol);
        },
        selectContainer(c) {
            const owner = topologyOwner(c, this.snapshot.containers);
            this.selected = [ c.name, c.stack || this.$t("topology.unmanaged"), owner ? this.$t("topology.shared") + ": " + owner.name : c.mode, ...c.networks.map(networkLabel) ].join(" · ");
        },
        observe() {
            this.observer?.disconnect();
            if (this.$refs.graph) {
                this.observer = new ResizeObserver(this.draw);
                this.observer.observe(this.$refs.graph);
                this.draw();
            }
        },
        draw() {
            if (!this.$refs.graph) {
                this.paths = [];
                return;
            }
            const box = this.$refs.graph.getBoundingClientRect();
            const elements = new Map([ ...this.$refs.graph.querySelectorAll("[data-node]") ].map(n => [ n.dataset.node, n.getBoundingClientRect() ]));
            const paths = [];
            const add = (a, b, shared = false) => {
                const x = elements.get(a);
                const y = elements.get(b);
                if (!x || !y) {
                    return;
                }
                const x1 = x.right - box.left;
                const x2 = y.left - box.left;
                const y1 = x.top + x.height / 2 - box.top;
                const y2 = y.top + y.height / 2 - box.top;
                paths.push({ d: "M" + x1 + " " + y1 + " C" + (x1 + x2) / 2 + " " + y1 + "," + (x1 + x2) / 2 + " " + y2 + "," + x2 + " " + y2,
                    shared });
            };
            for (const c of this.containers) {
                if (c.mode.startsWith("container:")) {
                    add(c.mode, "c-" + c.id, true);
                } else {
                    for (const n of c.networks) {
                        add("n-" + n.name, "c-" + c.id);
                    }
                }
                if (c.ports.length) {
                    add("c-" + c.id, "p-" + c.id);
                }
            }
            this.paths = paths;
        },
    },
};
</script>
<style scoped lang="scss">
.inventory .table { --bs-table-bg: var(--bg-surface); --bs-table-color: var(--text-color); --bs-table-border-color: var(--border-color); }
.inventory > summary, .stack-inventory summary { cursor: pointer; padding: .8rem; background: var(--bg-raised); border: 1px solid var(--border-color); border-radius: 8px; margin: .4rem 0; }
.topology-graph { position: relative; display: grid; grid-template-columns: 1fr 1.1fr 1.2fr; gap: 24px; > div { z-index: 1; min-width: 0; } h4 { font-size: 0.8rem; margin: 1rem 0; } }
.topology-node { display: block; width: 100%; text-align: left; padding: 12px; margin-bottom: 12px; border: 1px solid var(--border-strong); border-radius: 8px; background: var(--bg-surface); overflow-wrap: anywhere; strong, small { display: block; } small { opacity: .8; } }
.topology-lines { position: absolute; width: 100%; height: 100%; pointer-events: none; path { stroke: var(--border-strong); stroke-width: 1.5; fill: none; } .shared { stroke-dasharray: 4 4; } }
.topology-detail { border-top: 1px solid var(--border-strong); padding-top: 12px; overflow-wrap: anywhere; }
@media(max-width: 800px) { .topology-graph { grid-template-columns: 1fr; } .topology-lines { display: none; } }
</style>
