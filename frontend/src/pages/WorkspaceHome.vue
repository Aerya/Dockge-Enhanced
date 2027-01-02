<template>
    <div class="workspace-home">
        <div class="view-head">
            <h1>{{ $t("views.dashboard") }}<small v-if="localName" class="view-scope">{{ localName }}</small></h1>
            <div v-if="!$root.stackPanelOpen" class="view-actions">
                <router-link to="/compose" class="view-button primary-button">
                    <font-awesome-icon icon="plus" />{{ $t("views.new") }}
                </router-link>
            </div>
        </div>

        <section class="view-panel view-instances" :aria-label="$t('linkedInstances.title')">
            <router-link to="/?view=instances" class="view-heading" :title="$t('linkedInstances.title')">
                <font-awesome-icon icon="server" />{{ $t("views.instances") }}
                <small v-if="instances.length > 1">{{ instances.filter(i => i.online).length }}/{{ instances.length }}</small>
                <font-awesome-icon icon="chevron-right" />
            </router-link>
            <div class="view-hosts">
                <div v-for="instance in instances" :key="instance.endpoint" class="view-host" :class="{ offline: !instance.online }">
                    <div class="view-host-identity">
                        <button
                            type="button" class="view-host-select" :disabled="!instance.online"
                            :title="stackSummary(instance)" :aria-label="$t('views.filter') + ' · ' + instance.name"
                            @click="$emit('select-instance', instance.endpoint)"
                        >
                            <font-awesome-icon icon="circle" />{{ instance.name }}
                        </button>
                        <a
                            v-if="instance.href" class="view-host-link" :href="instance.href" target="_blank" rel="noopener noreferrer"
                            :title="$t('remoteInstances.openOnNamed', { name: instance.name })"
                            :aria-label="$t('remoteInstances.openOnNamed', { name: instance.name })"
                        ><font-awesome-icon icon="external-link-square-alt" /></a>
                    </div>
                    <span class="view-host-state">{{ $t(instance.online ? "agentOnline" : "agentOffline") }}</span>
                    <template v-if="instance.online">
                        <span class="view-host-stacks"><font-awesome-icon icon="layer-group" />{{ instance.counts.total }} {{ $t("linkedInstances.stacks") }}</span>
                        <span class="view-host-pins"><font-awesome-icon icon="thumbtack" /><span class="visually-hidden">{{ $t("views.pinnedStacks") }}</span>{{ instance.pins ?? "-" }}</span>
                        <span class="view-host-cpu">CPU <strong>{{ percent(instance.cpu) }}</strong></span>
                        <span class="view-host-ram">RAM <strong>{{ instance.ram || "-" }}</strong></span>
                        <div class="view-host-disks">
                            <span class="visually-hidden">{{ $t("views.disk") }}</span>
                            <span v-for="disk in instance.disks" :key="disk.mount" class="view-host-disk">
                                <span class="view-host-mount"><font-awesome-icon icon="hard-drive" />{{ disk.mount }}</span>
                                <strong v-if="disk.usage">{{ disk.usage }}</strong>
                                <progress v-if="valid(disk.percent)" :value="disk.percent" max="100" aria-hidden="true"></progress>
                                <span v-if="valid(disk.percent) || !disk.usage" class="view-host-percent">{{ percent(disk.percent) }}</span>
                            </span>
                            <span v-if="!instance.disks.length" class="view-host-mount"><font-awesome-icon icon="hard-drive" />-</span>
                        </div>
                        <a
                            v-if="instance.power?.href" class="view-host-power" :href="instance.power.href" target="_blank" rel="noopener noreferrer"
                            :title="instance.power.title" :aria-label="instance.power.title + ' · ' + instance.name + ' · ' + instance.power.value"
                        ><font-awesome-icon icon="bolt" />{{ instance.power.value }}</a>
                        <span v-else class="view-host-power" :title="instance.power?.title">
                            <font-awesome-icon icon="bolt" /><span class="visually-hidden">PowerWatch</span>{{ instance.power?.value ?? "-" }}
                        </span>
                        <span class="view-host-uptime"><font-awesome-icon icon="clock" /><span class="visually-hidden">{{ $t("watcher.monitoring.hostUptime") }}</span>{{ instance.uptime || "-" }}</span>
                    </template>
                </div>
            </div>
        </section>

        <section class="view-metrics" :aria-label="$t('home.scope.instance')">
            <button v-for="card in summaries" :key="card.label" type="button" class="view-panel metric-panel" @click="inspect(card)">
                <span class="view-heading">
                    <font-awesome-icon v-if="!orbit" :icon="card.icon" />{{ card.label }}
                    <font-awesome-icon icon="chevron-right" class="metric-open" />
                </span>
                <span v-if="!card.known" class="view-empty">{{ $t('home.scope.unavailable') }}</span>
                <div v-else-if="orbit" class="view-ring">
                    <WorkspaceChart kind="ring" :label="card.label" :segments="card.segments" />
                    <dl>
                        <div v-for="s in card.segments" :key="s.label">
                            <dt><font-awesome-icon icon="circle" :style="{ color: 'var(--' + s.color + ')' }" />{{ s.label }}</dt>
                            <dd>{{ s.value }}</dd>
                        </div>
                    </dl>
                </div>
                <template v-else>
                    <div class="metric-line">
                        <strong>{{ card.segments[0].value }} <small>/ {{ card.total }}</small></strong>
                        <span class="metric-good">{{ card.segments[0].label }}</span>
                    </div>
                    <progress :value="card.segments[0].value" :max="card.total || 1"></progress>
                </template>
            </button>
            <div v-if="orbit" class="view-panel view-capacity">
                <div class="view-heading">{{ $t("views.resources") }}</div>
                <div v-for="meter in meters" :key="meter.name" class="capacity-line" :title="meter.detail">
                    <span>{{ meter.name }}</span>
                    <progress v-if="valid(meter.value)" :value="meter.value" max="100" :style="{ '--meter': 'var(--' + meter.color + ')' }"></progress>
                    <span v-else></span>
                    <b>{{ percent(meter.value) }}</b>
                </div>
            </div>
            <template v-else>
                <div v-for="m in meters.slice(0, 2)" :key="m.key" class="view-panel metric-panel">
                    <div class="view-heading"><font-awesome-icon :icon="m.icon" />{{ m.name }}</div>
                    <div class="metric-line">
                        <strong>{{ percent(m.value) }}</strong>
                        <WorkspaceChart v-if="history?.points.length" kind="mini" :label="m.name" :series="[m]" :history="history" :period="period" />
                    </div>
                    <progress v-if="valid(m.value)" :value="m.value" max="100" :style="{ '--meter': 'var(--' + m.color + ')' }"></progress>
                </div>
            </template>
        </section>

        <div class="view-analytics">
            <section class="view-panel view-history">
                <div class="view-toolbar">
                    <h2 class="view-heading">{{ $t("views.history") }}</h2>
                    <div class="view-legend">
                        <button v-for="m in series" :key="m.key" type="button" :aria-pressed="!hidden.includes(m.key)" @click="toggleMetric(m.key)">
                            <font-awesome-icon icon="circle" :style="{ color: 'var(--' + m.color + ')' }" />{{ m.name }}
                        </button>
                    </div>
                    <select v-model="period" class="view-field" :aria-label="$t('watcher.monitoring.historyPeriod')">
                        <option v-for="value in ['24h','7d','1m']" :key="value" :value="value">{{ $t('watcher.monitoring.history' + value) }}</option>
                    </select>
                </div>
                <WorkspaceChart v-if="history?.points.length && visibleSeries.length" :series="visibleSeries" :history="history" :period="period" :label="$t('watcher.monitoring.historyChart')" />
                <div v-else-if="history?.points.length" class="view-empty" role="status">{{ $t('views.chooseMetric') }}</div>
                <div v-else-if="historyDisabled" class="view-empty" role="status">
                    {{ $t('views.historyOff') }}
                    <router-link to="/watcher/monitoring">{{ $t("watcher.tab.monitoring") }}</router-link>
                </div>
                <div v-else class="view-empty" role="status">
                    {{ $t(pending ? 'containerInstance.loading' : failed ? 'home.scope.unavailable' : 'watcher.monitoring.historyEmpty') }}
                    <button v-if="failed" type="button" class="view-button" @click="fetchHistory">{{ $t("retry") }}</button>
                </div>
            </section>
            <section v-if="!orbit" class="view-panel memory-ranking">
                <div class="view-heading">{{ $t("views.top") }}<font-awesome-icon icon="memory" class="ms-auto" /></div>
                <small v-if="localName" class="view-scope">{{ localName }}</small>
                <p v-if="!ranking.length" class="view-empty">{{ $t('home.scope.unavailable') }}</p>
                <router-link v-for="row in ranking" :key="row.name" :to="row.path">
                    <span>{{ row.title }}</span><b>{{ formatMem(row.ram) }}</b>
                    <progress :value="row.ram" :max="ranking[0].ram || 1"></progress>
                </router-link>
            </section>
        </div>

        <WorkspaceStacks v-show="!$root.stackPanelOpen" :rows="rows" :orbit="orbit" :local-name="localName" />
        <slot />
    </div>
</template>

<script>
import { statusNameShort } from "../../../common/util-common";
import { useStackStats, formatMem } from "../composables/useStackStats";
import WorkspaceChart from "../components/WorkspaceChart.vue";
import WorkspaceStacks from "../components/WorkspaceStacks.vue";

export default {
    components: { WorkspaceChart,
        WorkspaceStacks },
    props: {
        instances: { type: Array,
            required: true },
        counts: { type: Object,
            required: true },
        stats: { type: Object,
            default: null },
        containers: { type: Object,
            default: null },
    },
    emits: [ "select-instance" ],
    setup() {
        return useStackStats();
    },
    data() {
        return {
            period: "24h",
            history: null,
            historyDisabled: false,
            request: null,
            refresh: null,
            hidden: [],
            failed: false,
            pending: false,
        };
    },
    computed: {
        orbit() {
            return this.$root.interfaceTemplate === "orbit";
        },
        localName() {
            return this.instances.length > 1 ? this.instances.find(instance => !instance.endpoint)?.name || this.$t("currentEndpoint") : "";
        },
        rows() {
            return Object.values(this.$root.stackList)
                .filter(stack => stack.isManagedByDockge !== false || stack.isExternal)
                .map(stack => {
                    const stat = this.statsCache[stack.externalProject || stack.name];
                    return {
                        name: stack.name,
                        title: stack.displayName || stack.name,
                        status: statusNameShort(stack.status),
                        cpu: stat?.cpu,
                        ram: stat?.memUsed,
                        path: "/compose/" + encodeURIComponent(stack.name),
                    };
                });
        },
        ranking() {
            return this.rows.filter(row => Number.isFinite(row.ram)).sort((a, b) => b.ram - a.ram).slice(0, 5);
        },
        summaries() {
            const c = this.containers;
            const s = this.counts;
            return [
                {
                    icon: "layer-group",
                    label: this.$t("home.overview.stacks"),
                    known: true,
                    total: s.total,
                    segments: [
                        { label: this.$t("home.stackState.active", s.active),
                            value: s.active,
                            color: "primary" },
                        { label: this.$t("home.stackState.stopped", s.stopped),
                            value: s.stopped,
                            color: "warning" },
                        { label: this.$t("home.stackState.inactive", s.inactive),
                            value: s.inactive,
                            color: "text-muted" },
                        ...(s.paused ? [{ label: this.$t("paused"),
                            value: s.paused,
                            color: "danger" }] : []),
                    ],
                },
                {
                    icon: "cube",
                    label: this.$t("topology.containers"),
                    known: !!c,
                    total: c?.total,
                    segments: c ? [
                        { label: this.$t("views.running"),
                            value: c.running,
                            color: "success" },
                        { label: this.$t("home.containerState.stopped"),
                            value: c.stopped,
                            color: "warning" },
                        { label: this.$t("home.containerState.paused"),
                            value: c.paused,
                            color: "danger" },
                    ] : [],
                },
            ];
        },
        series() {
            return [
                { name: "CPU",
                    key: "cpuPercent",
                    color: "primary-strong",
                    icon: "microchip" },
                { name: "RAM",
                    key: "ramPercent",
                    color: "success",
                    icon: "memory" },
            ];
        },
        meters() {
            const ram = this.stats?.ram;
            const disk = this.stats?.disks?.[0] || this.stats?.disk;
            const detail = m => m?.total && Number.isFinite(m.used) ? formatMem(m.used) + " / " + formatMem(m.total) : "";
            return [
                { ...this.series[0],
                    value: this.stats?.cpu },
                { ...this.series[1],
                    value: ram?.percent ?? (ram?.total ? 100 * ram.used / ram.total : null),
                    detail: detail(ram) },
                { name: this.$t("views.disk"),
                    value: disk?.percent,
                    color: "warning",
                    detail: disk ? disk.mount + " " + detail(disk) : "" },
            ];
        },
        visibleSeries() {
            return this.series.filter(m => !this.hidden.includes(m.key));
        },
    },
    watch: {
        period() {
            this.history = null;
            this.fetchHistory();
        },
    },
    mounted() {
        this.fetchHistory();
        this.refresh = setInterval(() => {
            if (!document.hidden) {
                this.fetchHistory();
            }
        }, 300000);
    },
    beforeUnmount() {
        this.request?.abort();
        clearInterval(this.refresh);
    },
    methods: {
        formatMem,
        valid: Number.isFinite,
        percent(value) {
            return Number.isFinite(value) ? value.toLocaleString(this.$i18n.locale, { maximumFractionDigits: 1 }) + "%" : "-";
        },
        stackSummary(instance) {
            const counts = instance.counts;
            if (!counts) {
                return instance.name;
            }
            const states = [ "active", "stopped", "inactive" ].map(key => counts[key] + " " + this.$t("linkedInstances." + key, counts[key]));
            if (counts.paused) {
                states.push(counts.paused + " " + this.$t("paused"));
            }
            return [ this.$t("views.filter"), instance.name, ...states ].join(" · ");
        },
        inspect(card) {
            if (card.icon === "cube" && this.$root.userAccess?.role === "admin") {
                this.$router.push("/watcher/resources/containers");
            } else {
                this.$root.stackPanelOpen = true;
            }
        },
        toggleMetric(key) {
            this.hidden = this.hidden.includes(key) ? this.hidden.filter(item => item !== key) : [ ...this.hidden, key ];
        },
        async recordingDisabled(options) {
            try {
                const res = await fetch("/api/monitoring/settings", options);
                const settings = await res.json();
                return res.ok && settings.ok && settings.data?.historyEnabled === false;
            } catch {
                // The history query itself succeeded. Keep the normal empty state.
                return false;
            }
        },
        async fetchHistory() {
            this.request?.abort();
            const request = new AbortController();
            this.request = request;
            this.pending = true;
            this.failed = false;
            this.historyDisabled = false;
            try {
                const token = localStorage.getItem("token") ?? sessionStorage.getItem("token") ?? "";
                const options = {
                    signal: request.signal,
                    headers: token ? { Authorization: "Bearer " + token } : {},
                };
                const res = await fetch("/api/monitoring/history?preset=" + this.period, options);
                const body = await res.json();
                if (!res.ok || !body.ok || !Array.isArray(body.data?.points)) {
                    throw new Error("Missing history");
                }
                const disabled = !body.data.points.length && await this.recordingDisabled(options);
                if (!request.signal.aborted) {
                    this.historyDisabled = disabled;
                    this.history = body.data;
                }
            } catch {
                if (!request.signal.aborted) {
                    this.history = null;
                    this.failed = true;
                }
            } finally {
                if (!request.signal.aborted) {
                    this.pending = false;
                }
            }
        },
    },
};
</script>
