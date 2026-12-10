<template>
    <div>
        <div class="table-responsive connection-table">
            <table class="table table-sm align-middle">
                <thead><tr><th>Stack / {{ $t('networkMap.container') }}</th><th>{{ $t('networkMap.destination') }}</th><th>{{ $t('networkMap.country') }}</th><th>{{ $t('networkMap.protocol') }}</th><th>{{ $t('networkMap.state') }}</th><th>{{ $t('networkMap.firstSeen') }}</th><th>{{ $t('networkMap.lastSeen') }}</th></tr></thead>
                <tbody>
                    <tr v-for="r in pageRows" :key="r.key">
                        <td><small v-if="r.instanceLabel" class="d-block text-secondary">{{ r.instanceLabel }}</small><strong>{{ stackLabel(r.group) }}</strong><small class="d-block text-secondary">{{ r.group.containers.map(c => c.name).join(', ') }}</small><small v-if="r.group.containers.length > 1" class="text-info">{{ $t('networkMap.shared') }}</small></td>
                        <td><code>{{ address(r.remoteAddress, r.remotePort) }}</code><small class="d-block text-secondary">{{ address(r.localAddress, r.localPort) }} → {{ r.scope }}</small></td>
                        <td>{{ r.geo?.country || '—' }}<small class="d-block text-secondary">{{ r.geo?.city }}</small></td><td>{{ r.protocol.toUpperCase() }} · IPv{{ r.family }}</td><td>{{ r.state }}</td><td>{{ timestamp(r.firstSeen) }}</td><td>{{ timestamp(r.lastSeen) }}</td>
                    </tr>
                </tbody>
            </table>
        </div>
        <div v-if="pages > 1" class="d-flex gap-3 align-items-center mt-2"><button class="btn btn-sm btn-normal" :disabled="page <= 1" @click="page--">←</button><span>{{ page }} / {{ pages }} · {{ rows.length }}</span><button class="btn btn-sm btn-normal" :disabled="page >= pages" @click="page++">→</button></div>
    </div>
</template>
<script>
import { stackLabel } from "../network-map";
export default {
    props: { rows: { type: Array,
        required: true } },
    data: () => ({ page: 1 }),
    computed: {
        pages() {
            return Math.max(1, Math.ceil(this.rows.length / 30));
        },
        pageRows() {
            return this.rows.slice((this.page - 1) * 30, this.page * 30);
        },
    },
    watch: { pages() {
        this.page = Math.min(this.page, this.pages);
    } },
    methods: {
        stackLabel,
        address(ip, port) {
            return (ip.includes(":") ? `[${ip}]` : ip) + ":" + port;
        },
        timestamp(value) {
            return new Date(value * 1000).toLocaleString();
        },
    },
};
</script>
<style scoped>
.connection-table { max-height: 28rem; overflow: auto; }
.table { --bs-table-bg: var(--bg-surface); --bs-table-color: var(--text-color); --bs-table-border-color: var(--border-color); --bs-table-hover-bg: var(--bg-raised); color: var(--text-color); background: var(--bg-surface); margin-bottom: 0; }
.table > :not(caption) > * > * { background: var(--bg-surface); color: var(--text-color); border-color: var(--border-color); box-shadow: none; }
thead th { position: sticky; top: 0; z-index: 1; background: var(--bg-raised) !important; }
td { max-width: 22rem; overflow-wrap: anywhere; } small { font-size: .75rem; } code { color: var(--text-color); }
</style>
