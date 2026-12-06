<template>
    <section class="network-map mt-3 mb-4">
        <header class="d-flex flex-wrap gap-3 align-items-center mb-3">
            <h4 class="h5 me-auto">{{ $t('networkMap.title') }}</h4>
            <label><input v-model="collectionEnabled" type="checkbox" :disabled="!canConfigure" :title="controlsHint" @change="saveSettings" /> {{ $t('networkMap.collect') }}</label>
            <label><input v-model="includeGluetun" type="checkbox" :disabled="!canConfigure" :title="controlsHint" @change="saveSettings" /> {{ $t('networkMap.gluetun') }}</label>
            <button class="btn btn-sm btn-normal" :disabled="busy || saving || !transportOnline" @click="load">{{ $t('refresh') }}</button>
        </header>
        <p class="small text-secondary">{{ $t('networkMap.hint') }}</p>
        <p v-if="!transportOnline" class="alert alert-warning" role="status">{{ $t('networkMap.offline') }}</p>
        <p v-else-if="error" class="alert alert-warning" role="alert">{{ $t('networkMap.unavailable') }}</p>
        <p v-if="transportOnline && stateAvailable && enabled === false" class="alert alert-info">{{ $t(installation ? 'networkMap.disabled' : 'networkMap.installUpgrade') }}</p>
        <p v-else-if="transportOnline && stateAvailable && enabled === true" class="small" :class="collectionEnabled ? 'text-success' : 'text-secondary'">{{ $t(collectionEnabled ? 'networkMap.running' : 'networkMap.stopped') }}<span v-if="collecting"> · {{ $t('networkMap.sampling') }}</span></p>
        <p v-else-if="transportOnline && !error" class="small text-secondary" role="status">{{ $t('networkMap.checking') }}</p>
        <div v-if="transportOnline && stateAvailable && enabled === false && installation" class="mb-3">
            <p v-if="installing" role="status">{{ $t('networkMap.installProgress') }} · {{ $t('networkMap.phase.' + installation.phase) }}</p>
            <p v-if="installation.phase === 'failed'" class="alert alert-warning" role="alert">{{ $t('networkMap.' + installation.reason) }}</p>
            <button v-if="!installConfirm && !installing" class="btn btn-primary" :disabled="!canInstall" @click="installConfirm = true">{{ $t('networkMap.install') }}</button>
            <div v-if="installConfirm && !installing" class="border rounded p-3 mt-2">
                <p>{{ $t('networkMap.installExplanation') }}</p>
                <label class="d-block mb-3"><input v-model="installAccepted" type="checkbox" /> {{ $t('networkMap.installConsent') }}</label>
                <div class="d-flex flex-wrap gap-2">
                    <button class="btn btn-primary" :disabled="!canInstall || !installAccepted" @click="installCollector">{{ $t('networkMap.installConfirm') }}</button>
                    <button class="btn btn-normal" @click="installConfirm = false; installAccepted = false">{{ $t('cancel') }}</button>
                </div>
            </div>
        </div>
        <p v-if="installation?.phase === 'ready' && installation.geoUnavailable" class="text-warning">{{ $t('networkMap.noGeo') }}</p>
        <div v-if="snapshot" class="connection-filters my-3">
            <label>{{ $t('networkMap.period') }}<select v-model="period" class="form-select"><option value="live">{{ $t('networkMap.live') }}</option><option value="history">{{ $t('networkMap.history') }}</option></select></label>
            <label>{{ $t('networkMap.searchLabel') }}<input v-model="search" class="form-control" :placeholder="$t('networkMap.search')" /></label>
            <label>{{ $t('networkMap.scope') }}<select v-model="scope" class="form-select"><option value="">{{ $t('networkMap.allScopes') }}</option><option value="public">Internet</option><option value="lan">LAN</option><option value="local">Local</option></select></label>
        </div>
        <template v-if="snapshot">
            <div class="d-flex flex-wrap gap-3 mb-3 align-items-center">
                <span class="badge bg-secondary">{{ groups.length }} {{ $t('networkMap.namespaces') }}</span><span class="badge bg-secondary">{{ filtered.length }} {{ $t('networkMap.connections') }}</span><span class="badge bg-secondary">{{ countries }} {{ $t('networkMap.countries') }}</span>
                <small class="text-secondary">{{ $t('networkMap.observedAt') }} {{ timestamp(snapshot.capturedAt) }}</small>
            </div>
            <p v-if="snapshot.unavailable.length || groups.some(g => g.partial || g.status === 'unavailable')" class="text-warning small">{{ $t('networkMap.partial') }}</p>
            <p v-if="!snapshot.geoAvailable" class="text-warning">{{ $t('networkMap.noGeo') }}</p>
            <div class="world-map">
                <div class="map-tools d-flex flex-wrap gap-2 align-items-center mb-2">
                    <button class="btn btn-sm btn-normal" :aria-label="$t('networkMap.zoomIn')" @click="changeZoom(1.5)">+</button><button class="btn btn-sm btn-normal" :aria-label="$t('networkMap.zoomOut')" @click="changeZoom(1 / 1.5)">−</button><button class="btn btn-sm btn-normal" @click="resetMap">{{ $t('networkMap.reset') }}</button><small>{{ $t('networkMap.mapHelp') }} · ×{{ map.zoom.toFixed(1) }}</small>
                </div>
                <div class="heat-legend mb-2" :aria-label="$t('networkMap.heatLegend')"><small>{{ $t('networkMap.heatLegend') }}</small><span v-for="band in heatBands" :key="band.min"><i :style="{ backgroundColor: band.color }" aria-hidden="true"></i>{{ band.label }}</span></div>
                <svg ref="mapSvg" :viewBox="`${map.x} ${map.y} ${360 / map.zoom} ${180 / map.zoom}`" role="img" :aria-label="$t('networkMap.title')" @wheel.prevent="wheel" @pointerdown="panStart" @pointermove="panMove" @pointerup="panEnd" @pointercancel="panEnd">
                    <image href="/world-land.svg" width="360" height="180" />
                    <path v-for="lat in [30, 60, 90, 120, 150]" :key="'lat'+lat" :d="`M0 ${lat}H360`" class="graticule" />
                    <g v-for="p in points" :key="p.key" class="map-point" tabindex="0" role="button" :aria-label="pointTitle(p)" @pointerdown.stop @click.stop="selectedKey = p.key" @keydown.enter="selectedKey = p.key" @keydown.space.prevent="selectedKey = p.key">
                        <title>{{ pointTitle(p) }}</title><circle :fill="pointColor(p.count)" :cx="p.x" :cy="p.y" :r="3.2 / map.zoom" /><text :x="p.x" :y="p.y" :font-size="2.5 / map.zoom" text-anchor="middle" dominant-baseline="central">{{ p.count }}</text><text v-if="map.zoom >= 3" class="city-label" :x="p.x + 4 / map.zoom" :y="p.y" :font-size="2.6 / map.zoom">{{ p.city || countryName(p.country) }}</text>
                    </g>
                </svg>
                <div v-if="selectedPoint" class="map-tooltip mt-2" role="status">
                    <button class="btn btn-sm btn-normal float-end" :aria-label="$t('close')" @click="selectedKey = ''">×</button><strong>{{ selectedPoint.city || countryName(selectedPoint.country) }} · {{ selectedPoint.count }} {{ $t('networkMap.connections') }}</strong>
                    <ul><li v-for="[name, count] in selectedPoint.stacks" :key="name">{{ name }} · {{ count }}</li></ul>
                </div>
                <small class="text-secondary">{{ $t('networkMap.geoHint') }} · <a href="https://db-ip.com/db/lite.php" target="_blank" rel="noopener noreferrer">IP Geolocation by DB-IP</a> · Natural Earth</small>
            </div>
            <p v-for="g in groups.filter(g => g.gluetun)" :key="g.key" class="small mt-3" :class="g.status === 'excluded' ? 'text-secondary' : 'text-info'">Gluetun · {{ g.containers.map(c => c.name).join(', ') }} · {{ $t(g.status === 'excluded' ? 'networkMap.excluded' : 'networkMap.shared') }}</p>
            <label class="my-3"><input v-model="grouped" type="checkbox" /> {{ $t('networkMap.groupByStack') }}</label>
            <div v-if="grouped" class="stack-groups">
                <details v-for="bucket in buckets" :key="bucket.key" :open="!!expanded[bucket.key]" @toggle="expanded[bucket.key] = $event.target.open">
                    <summary><strong>{{ bucket.key }}</strong><span>{{ bucket.rows.length }} {{ $t('networkMap.connections') }} · {{ bucket.countries.size }} {{ $t('networkMap.countries') }}</span></summary>
                    <ConnectionTable v-if="expanded[bucket.key]" :rows="bucket.rows" />
                </details>
            </div>
            <ConnectionTable v-else :rows="filtered" />
            <p v-if="!filtered.length" class="text-secondary">{{ $t('networkMap.empty') }}</p>
        </template>
    </section>
</template>
<script>
import ConnectionTable from "./ConnectionTable.vue";
import { connectionPoints, groupConnections, zoomMap } from "../network-map";
export default {
    components: { ConnectionTable },
    props: { endpoint: { type: String,
        default: "" },
    containers: { type: Array,
        required: true },
    filterActive: Boolean },
    data: () => ({ heatBands: [{ min: 1,
        label: "1–9",
        color: "#60a5fa" }, { min: 10,
        label: "10–49",
        color: "#22d3ee" }, { min: 50,
        label: "50–99",
        color: "#fde047" }, { min: 100,
        label: "100–499",
        color: "#fb923c" }, { min: 500,
        label: "500+",
        color: "#f87171" }],
    current: null,
    historySnapshot: null,
    enabled: null,
    installation: null,
    installConfirm: false,
    installAccepted: false,
    stateAvailable: false,
    lastSettings: { enabled: false,
        includeGluetun: false },
    error: false,
    busy: false,
    saving: false,
    collectionEnabled: false,
    includeGluetun: false,
    collecting: false,
    timer: null,
    generation: 0,
    search: "",
    scope: "",
    grouped: true,
    expanded: {},
    period: "live",
    map: { x: 0,
        y: 0,
        zoom: 1 },
    pan: null,
    selectedKey: "" }),
    computed: {
        transportOnline() {
            return this.$root.agentStatusList?.[""] === "online" && this.$root.agentStatusList?.[this.endpoint] === "online";
        },
        installing() {
            return this.installation && ![ "idle", "ready", "failed" ].includes(this.installation.phase);
        },
        canInstall() {
            return this.transportOnline && this.stateAvailable && this.enabled === false && !!this.installation && !this.installing && !this.saving && this.$root.userAccess?.role === "admin";
        },
        canConfigure() {
            return this.transportOnline && this.stateAvailable && this.enabled === true && !this.busy && !this.saving && this.$root.userAccess?.role === "admin";
        },
        controlsHint() {
            if (!this.transportOnline) {
                return this.$t("networkMap.offline");
            }
            if (this.busy || (!this.stateAvailable && !this.error)) {
                return this.$t("networkMap.checking");
            }
            if (!this.stateAvailable) {
                return this.$t("networkMap.unavailable");
            }
            return this.enabled === false ? this.$t("networkMap.disabled") : "";
        },
        snapshot() {
            return this.period === "history" ? this.historySnapshot : this.current;
        },
        groups() {
            const stacks = new Set(this.containers.map(c => c.stack));
            return (this.snapshot?.groups || []).filter(g => !this.filterActive || g.containers.some(c => stacks.has(c.stack)));
        },
        rows() {
            return this.groups.flatMap(g => g.connections.map(r => ({ ...r,
                group: g,
                key: [ g.key, r.protocol, r.localAddress, r.localPort, r.remoteAddress, r.remotePort ].join("|") })));
        },
        filtered() {
            const q = this.search.toLowerCase();
            return this.rows.filter(r => (!this.scope || r.scope === this.scope) && (!q || [ r.remoteAddress, r.remotePort, r.geo?.country, r.geo?.city, ...r.group.containers.flatMap(c => [ c.stack, c.name ]) ].join(" ").toLowerCase().includes(q))).sort((a, b) => a.group.containers[0].stack.localeCompare(b.group.containers[0].stack) || a.remoteAddress.localeCompare(b.remoteAddress) || a.remotePort - b.remotePort);
        },
        buckets() {
            return groupConnections(this.filtered);
        },
        countries() {
            return new Set(this.filtered.map(r => r.geo?.country).filter(Boolean)).size;
        },
        points() {
            return connectionPoints(this.filtered, this.map.zoom < 2.5);
        },
        selectedPoint() {
            return this.points.find(p => p.key === this.selectedKey);
        },
    },
    watch: {
        transportOnline(online) {
            this.invalidateAvailability();
            if (online) {
                this.load();
            }
        },
        endpoint() {
            this.invalidateAvailability();
            this.current = null;
            this.historySnapshot = null;
            this.load();
        },
        "$root.username"() {
            this.invalidateAvailability();
            this.current = null;
            this.historySnapshot = null;
        },
    },
    mounted() {
        this.load();
        this.timer = setInterval(() => {
            if (!document.hidden && !this.busy && !this.saving) {
                this.load();
            }
        }, 10000);
    },
    beforeUnmount() {
        clearInterval(this.timer);
        this.generation++;
    },
    methods: {
        invalidateAvailability() {
            this.generation++;
            this.stateAvailable = false;
            this.enabled = null;
            this.installation = null;
            this.installConfirm = false;
            this.installAccepted = false;
            this.busy = false;
            this.saving = false;
        },
        pointColor(count) {
            return this.heatBands.findLast(band => count >= band.min)?.color || this.heatBands[0].color;
        },
        timestamp(value) {
            return new Date(value * 1000).toLocaleString();
        },
        countryName(code) {
            try {
                return new Intl.DisplayNames([ this.$i18n.locale ], { type: "region" }).of(code);
            } catch {
                return code;
            }
        },
        pointTitle(p) {
            return `${p.city || this.countryName(p.country)} · ${p.count} ${this.$t("networkMap.connections")}\n` + p.stacks.map(([ name, count ]) => `${name}: ${count}`).join("\n");
        },
        resetMap() {
            this.map = { x: 0,
                y: 0,
                zoom: 1 };
            this.selectedKey = "";
        },
        changeZoom(factor, anchor) {
            this.map = zoomMap(this.map, factor, anchor);
        },
        eventPoint(event) {
            const matrix = this.$refs.mapSvg.getScreenCTM();
            return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
        },
        wheel(event) {
            const point = this.eventPoint(event);
            this.changeZoom(event.deltaY < 0 ? 1.3 : 1 / 1.3, { x: (point.x - this.map.x) / (360 / this.map.zoom),
                y: (point.y - this.map.y) / (180 / this.map.zoom) });
        },
        panStart(event) {
            if (event.button !== 0) {
                return;
            }
            const point = this.eventPoint(event);
            this.pan = { point,
                x: this.map.x,
                y: this.map.y,
                matrix: this.$refs.mapSvg.getScreenCTM().inverse() };
            event.currentTarget.setPointerCapture(event.pointerId);
        },
        panMove(event) {
            if (!this.pan) {
                return;
            }
            const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(this.pan.matrix);
            this.map = { ...this.map,
                x: Math.max(0, Math.min(360 - 360 / this.map.zoom, this.pan.x - point.x + this.pan.point.x)),
                y: Math.max(0, Math.min(180 - 180 / this.map.zoom, this.pan.y - point.y + this.pan.point.y)) };
        },
        panEnd() {
            this.pan = null;
        },
        request(event, options = {}) {
            return new Promise(resolve => {
                const timeout = setTimeout(() => resolve({ ok: false }), 35000);
                this.$root.emitAgent(this.endpoint, event, options, result => {
                    clearTimeout(timeout);
                    resolve(result || { ok: false });
                });
            });
        },
        apply(result) {
            this.stateAvailable = result.ok === true;
            this.error = !result.ok || !!result.lastError;
            if (!result.ok) {
                return;
            }
            this.installation = result.installation || null;
            this.lastSettings = { ...result.settings };
            this.enabled = result.enabled;
            this.collectionEnabled = result.settings.enabled;
            this.includeGluetun = result.settings.includeGluetun;
            this.collecting = result.collecting;
            if (result.snapshot) {
                this.current = result.snapshot;
            }
            if (result.historySnapshot) {
                this.historySnapshot = result.historySnapshot;
            }
        },
        async installCollector() {
            if (!this.canInstall || !this.installAccepted) {
                return;
            }
            this.saving = true;
            const generation = ++this.generation;
            try {
                const result = await this.request("topology:connections:install", { confirmed: true });
                if (generation === this.generation) {
                    this.installation = result.ok ? result.installation : { phase: "failed",
                        reason: "installFailed" };
                    this.installConfirm = false;
                    this.installAccepted = false;
                }
            } catch {
                if (generation === this.generation) {
                    this.installation = { phase: "failed",
                        reason: "installFailed" };
                }
            } finally {
                if (generation === this.generation) {
                    this.saving = false;
                    this.busy = false;
                }
            }
        },
        async saveSettings() {
            if (!this.canConfigure) {
                this.collectionEnabled = this.lastSettings.enabled;
                this.includeGluetun = this.lastSettings.includeGluetun;
                return;
            }
            this.saving = true;
            const generation = ++this.generation;
            try {
                const result = await this.request("topology:connections:settings", { enabled: this.collectionEnabled,
                    includeGluetun: this.includeGluetun });
                if (generation === this.generation) {
                    this.apply(result);
                    if (!result.ok) {
                        this.collectionEnabled = this.lastSettings.enabled;
                        this.includeGluetun = this.lastSettings.includeGluetun;
                    }
                }
            } catch {
                if (generation === this.generation) {
                    this.stateAvailable = false;
                    this.error = true;
                    this.collectionEnabled = this.lastSettings.enabled;
                    this.includeGluetun = this.lastSettings.includeGluetun;
                }
            } finally {
                if (generation === this.generation) {
                    this.saving = false;
                    this.busy = false;
                }
            }
        },
        async load() {
            if (!this.transportOnline || this.$root.userAccess?.role !== "admin") {
                this.invalidateAvailability();
                return;
            }
            const generation = ++this.generation;
            this.busy = true;
            try {
                const result = await this.request("topology:connections");
                if (generation === this.generation) {
                    this.apply(result);
                }
            } catch {
                if (generation === this.generation) {
                    this.stateAvailable = false;
                    this.error = true;
                }
            } finally {
                if (generation === this.generation) {
                    this.busy = false;
                }
            }
        },
    },
};
</script>
<style scoped>
.network-map { border: 1px solid var(--border-strong); border-radius: 12px; padding: 1rem; color: var(--text-color); }
.world-map { background: var(--bg-raised); border: 1px solid var(--border-strong); border-radius: 10px; padding: .8rem; }
.world-map svg { width: 100%; height: auto; aspect-ratio: 2; max-height: 540px; background: #101e30; border-radius: 8px; touch-action: none; cursor: grab; }
.world-map svg:active { cursor: grabbing; }.graticule { stroke: #33475e; stroke-width: .2; fill: none; }
.map-point { cursor: pointer; } circle { stroke: #0e2330; stroke-width: .15; opacity: .9; } .map-point text { fill: #0b2532; font-weight: bold; pointer-events: none; } .map-point .city-label { fill: white; stroke: #101e30; stroke-width: .12; paint-order: stroke; }
.map-tooltip { background: var(--bg-surface); border: 1px solid var(--border-strong); padding: .8rem; border-radius: 8px; max-height: 14rem; overflow: auto; }
.connection-filters { display: grid; grid-template-columns: minmax(0, 12rem) minmax(0, 28rem) minmax(0, 12rem); gap: 1rem; align-items: end; }
.connection-filters label { display: flex; flex-direction: column; gap: .35rem; min-width: 0; margin: 0; }
.connection-filters input, .connection-filters select { width: 100%; height: 2.5rem; }
.heat-legend { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; color: var(--text-muted); font-size: .78rem; }
.heat-legend span { display: inline-flex; align-items: center; gap: .35rem; white-space: nowrap; }
.heat-legend i { width: .8rem; height: .8rem; border-radius: 50%; display: inline-block; }
.map-tools button { flex-shrink: 0; }
@media (max-width: 800px) { .connection-filters { grid-template-columns: 1fr; } }
.stack-groups details { border: 1px solid var(--border-color); border-radius: 8px; margin: .4rem 0; background: var(--bg-surface); }
.stack-groups summary { cursor: pointer; padding: .7rem; display: flex; gap: .8rem; align-items: center; flex-wrap: wrap; }.stack-groups summary::before { content: '▸'; } .stack-groups details[open] > summary::before { content: '▾'; }.stack-groups summary span { color: var(--text-muted); margin-left: auto; font-size: .85rem; }
small { font-size: .78rem; }
</style>
