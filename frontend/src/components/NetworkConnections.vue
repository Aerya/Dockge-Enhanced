<template>
    <section class="network-map mt-3 mb-4">
        <header class="d-flex flex-wrap gap-3 align-items-center mb-3">
            <h4 class="h5 me-auto">{{ $t('networkMap.title') }}</h4>
            <label><input v-model="includeGluetun" type="checkbox" @change="load" /> {{ $t('networkMap.gluetun') }}</label>
            <label><input v-model="automatic" type="checkbox" /> {{ $t('networkMap.automatic') }}</label>
            <button class="btn btn-sm btn-normal" :disabled="busy" @click="load">{{ $t('refresh') }}</button>
        </header>
        <p class="small text-secondary">{{ $t('networkMap.hint') }}</p>
        <p v-if="error" class="alert alert-warning" role="alert">{{ $t('networkMap.unavailable') }}</p>
        <p v-else-if="enabled === false" class="alert alert-info">{{ $t('networkMap.disabled') }}</p>
        <template v-if="snapshot">
            <div class="d-flex flex-wrap gap-3 mb-3 align-items-center">
                <span class="badge bg-secondary">{{ groups.length }} {{ $t('networkMap.namespaces') }}</span>
                <span class="badge bg-secondary">{{ rows.length }} {{ $t('networkMap.connections') }}</span>
                <span class="badge bg-secondary">{{ countries }} {{ $t('networkMap.countries') }}</span>
                <small class="text-secondary">{{ $t('networkMap.observedAt') }} {{ timestamp(snapshot.capturedAt) }}</small>
            </div>
            <p v-if="snapshot.unavailable.length || groups.some(g => g.partial || g.status === 'unavailable')" class="text-warning">{{ $t('networkMap.partial') }}</p>
            <p v-if="!snapshot.geoAvailable" class="text-warning">{{ $t('networkMap.noGeo') }}</p>
            <div v-if="points.length" class="world-map">
                <svg viewBox="0 0 360 180" role="img" :aria-label="$t('networkMap.title')">
                    <image href="/world-land.svg" width="360" height="180" />
                    <path v-for="lat in [30, 60, 90, 120, 150]" :key="'lat'+lat" :d="`M0 ${lat}H360`" class="graticule" />
                    <circle v-for="p in points" :key="p.key" :cx="p.x" :cy="p.y" :r="1 + Math.min(3, Math.log2(p.count + 1) / 2)" tabindex="0">
                        <title>{{ p.label }} · {{ p.count }} {{ $t('networkMap.connections') }}</title>
                    </circle>
                </svg>
                <small class="text-secondary">{{ $t('networkMap.geoHint') }} · <a href="https://db-ip.com/db/lite.php" target="_blank" rel="noopener noreferrer">IP Geolocation by DB-IP</a> · Natural Earth</small>
            </div>
            <div class="d-flex flex-wrap gap-3 my-3">
                <input v-model="search" class="form-control search" :placeholder="$t('networkMap.search')" :aria-label="$t('networkMap.search')" />
                <select v-model="scope" class="form-select scope" :aria-label="$t('networkMap.scope')">
                    <option value="">{{ $t('networkMap.allScopes') }}</option><option value="public">Internet</option><option value="lan">LAN</option><option value="local">Local</option>
                </select>
            </div>
            <p v-for="g in groups.filter(g => g.gluetun)" :key="g.key" class="small" :class="g.status === 'excluded' ? 'text-secondary' : 'text-info'">
                Gluetun · {{ g.containers.map(c => c.name).join(', ') }} · {{ $t(g.status === 'excluded' ? 'networkMap.excluded' : 'networkMap.shared') }}
            </p>
            <div class="table-responsive">
                <table class="table table-sm align-middle">
                    <thead><tr><th>Stack / {{ $t('networkMap.container') }}</th><th>{{ $t('networkMap.destination') }}</th><th>{{ $t('networkMap.country') }}</th><th>{{ $t('networkMap.protocol') }}</th><th>{{ $t('networkMap.state') }}</th><th>{{ $t('networkMap.firstSeen') }}</th></tr></thead>
                    <tbody>
                        <tr v-for="r in pageRows" :key="r.key">
                            <td><strong>{{ r.group.containers.map(c => c.stack).filter((s, i, a) => a.indexOf(s) === i).join(', ') }}</strong><small class="d-block text-secondary">{{ r.group.containers.map(c => c.name).join(', ') }}</small><small v-if="r.group.containers.length > 1" class="text-info">{{ $t('networkMap.shared') }}</small></td>
                            <td><code>{{ endpointAddress(r.remoteAddress, r.remotePort) }}</code><small class="d-block text-secondary">{{ endpointAddress(r.localAddress, r.localPort) }} → {{ r.scope }}</small></td>
                            <td>{{ r.geo?.country || '—' }}<small class="d-block text-secondary">{{ r.geo?.city }}</small></td>
                            <td>{{ r.protocol.toUpperCase() }} · IPv{{ r.family }}</td><td>{{ r.state }}</td><td>{{ timestamp(r.firstSeen) }}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <p v-if="!rows.length" class="text-secondary">{{ $t('networkMap.empty') }}</p>
            <div class="d-flex gap-3 align-items-center"><button class="btn btn-sm btn-normal" :disabled="page <= 1" @click="page--">←</button><span>{{ page }} / {{ pages }} · {{ filtered.length }}</span><button class="btn btn-sm btn-normal" :disabled="page >= pages" @click="page++">→</button></div>
        </template>
    </section>
</template>
<script>
export default {
    props: { endpoint: { type: String,
        default: "" },
    containers: { type: Array,
        required: true } },
    data: () => ({ snapshot: null,
        enabled: null,
        error: false,
        busy: false,
        includeGluetun: false,
        automatic: true,
        timer: null,
        generation: 0,
        search: "",
        scope: "",
        page: 1 }),
    computed: {
        groups() {
            const ids = new Set(this.containers.map(c => c.id));
            return (this.snapshot?.groups || []).filter(g => g.containers.some(c => ids.has(c.id)));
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
        pageRows() {
            return this.filtered.slice((this.page - 1) * 50, this.page * 50);
        },
        pages() {
            return Math.max(1, Math.ceil(this.filtered.length / 50));
        },
        countries() {
            return new Set(this.rows.map(r => r.geo?.country).filter(Boolean)).size;
        },
        points() {
            const points = new Map();
            for (const r of this.filtered) {
                const g = r.geo;
                if (!g || !Number.isFinite(g.latitude) || !Number.isFinite(g.longitude)) {
                    continue;
                }
                const key = `${g.longitude.toFixed(1)}|${g.latitude.toFixed(1)}`;
                const p = points.get(key) || { key,
                    x: g.longitude + 180,
                    y: 90 - g.latitude,
                    count: 0,
                    label: `${g.country} ${g.city}` };
                p.count++;
                points.set(key, p);
            }
            return [ ...points.values() ];
        },
    },
    watch: {
        search() {
            this.page = 1;
        },
        scope() {
            this.page = 1;
        },
        pages() {
            this.page = Math.min(this.page, this.pages);
        },
        endpoint() {
            this.snapshot = null;
            this.load();
        },
        "$root.username"() {
            this.generation++;
            this.snapshot = null;
        },
    },
    mounted() {
        this.load();
        this.timer = setInterval(() => {
            if (this.automatic && !document.hidden && !this.busy && this.enabled !== false) {
                this.load();
            }
        }, 15000);
    },
    beforeUnmount() {
        clearInterval(this.timer);
        this.generation++;
    },
    methods: {
        endpointAddress(address, port) {
            return (address.includes(":") ? `[${address}]` : address) + ":" + port;
        },
        timestamp(value) {
            return new Date(value * 1000).toLocaleTimeString();
        },
        async load() {
            const generation = ++this.generation;
            this.busy = true;
            try {
                const result = await new Promise(resolve => {
                    const timeout = setTimeout(() => resolve({ ok: false }), 35000);
                    this.$root.emitAgent(this.endpoint, "topology:connections", { includeGluetun: this.includeGluetun }, result => {
                        clearTimeout(timeout);
                        resolve(result || { ok: false });
                    });
                });
                if (generation !== this.generation) {
                    return;
                }
                this.error = !result.ok;
                this.enabled = result.ok ? result.enabled : null;
                this.snapshot = result.ok && result.enabled ? result.snapshot : null;
            } catch {
                if (generation === this.generation) {
                    this.error = true;
                    this.snapshot = null;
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
.network-map { border: 1px solid #53627a; border-radius: 12px; padding: 1rem; }
.world-map { background: #101e30; border: 1px solid #34445a; border-radius: 10px; padding: .8rem; }
.world-map svg { width: 100%; max-height: 420px; }
.graticule { stroke: #33475e; stroke-width: .2; fill: none; }
circle { fill: #57d8b5; stroke: #0e2330; stroke-width: .3; opacity: .85; }
.search { max-width: 32rem; } .scope { max-width: 12rem; }
td { max-width: 28rem; overflow-wrap: anywhere; } small { font-size: .75rem; }
</style>
