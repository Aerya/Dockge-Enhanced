<template>
    <section class="view-panel view-stacks">
        <div class="view-toolbar">
            <h2 class="view-heading">{{ $t('home.overview.stacks') }} <small>{{ filtered.length }}</small><small v-if="localName" class="view-scope">{{ localName }}</small></h2>
            <label class="stack-query">
                <font-awesome-icon icon="search" />
                <input v-model.trim="query" type="search" :placeholder="$t('views.filter')" :aria-label="$t('views.filter')" />
            </label>
            <select v-model="sort" class="view-field" :aria-label="$t('stackSortLabel')">
                <option v-for="(key, value) in sorts" :key="value" :value="value">{{ $t(key) }}</option>
            </select>
            <button type="button" class="view-button" :title="$t('stackSummaryAria')" :aria-label="$t('stackSummaryAria')" @click="$root.stackPanelOpen = true">
                <font-awesome-icon icon="list" />
            </button>
        </div>

        <div v-if="!filtered.length" class="view-empty" role="status">{{ $t("views.empty") }}</div>
        <div v-else-if="orbit" class="stack-tiles">
            <router-link v-for="row in visible" :key="row.name" class="stack-tile" :to="row.path">
                <div class="stack-title">
                    <font-awesome-icon icon="layer-group" />
                    <b :title="row.name">{{ row.title }}</b>
                    <span class="view-state" :class="row.status">{{ label(row.status) }}</span>
                </div>
                <div class="stack-data">
                    <span><font-awesome-icon icon="microchip" /> CPU <b>{{ cpu(row.cpu) }}</b></span>
                    <span><font-awesome-icon icon="memory" /> RAM <b>{{ memory(row.ram) }}</b></span>
                    <font-awesome-icon icon="arrow-right" />
                </div>
            </router-link>
        </div>
        <div v-else class="stack-grid">
            <div class="view-columns">
                <span>{{ $t('home.overview.stacks') }}</span>
                <span>{{ $t('views.state') }}</span>
                <span>CPU</span><span>RAM</span>
            </div>
            <router-link v-for="row in visible" :key="row.name" class="stack-record" :to="row.path">
                <b :title="row.name"><font-awesome-icon icon="cube" />{{ row.title }}</b>
                <span class="view-state" :class="row.status">{{ label(row.status) }}</span>
                <span>{{ cpu(row.cpu) }}</span>
                <span>{{ memory(row.ram) }}</span>
                <font-awesome-icon icon="chevron-right" />
            </router-link>
        </div>
        <button v-if="visible.length < filtered.length" type="button" class="view-button mt-3" @click="limit += 12">
            {{ $t("views.more") }} ({{ filtered.length - visible.length }})
        </button>
    </section>
</template>

<script>
import { formatMem } from "../composables/useStackStats";

export default {
    props: { rows: { type: Array,
        required: true },
    orbit: Boolean,
    localName: { type: String,
        default: "" } },
    data() {
        return {
            query: "",
            sort: "name",
            limit: 12,
            sorts: { name: "stackSortName",
                status: "stackSortStatus",
                cpu: "stackSortCpu",
                ram: "stackSortRam" },
        };
    },
    computed: {
        filtered() {
            const needle = this.query.toLocaleLowerCase();
            return this.rows.filter(row => (row.name + " " + row.title).toLocaleLowerCase().includes(needle))
                .sort((a, b) => {
                    const byName = a.title.localeCompare(b.title);
                    if (this.sort === "name") {
                        return byName;
                    }
                    if (this.sort === "status") {
                        return a.status.localeCompare(b.status) || byName;
                    }
                    return ((b[this.sort] ?? -1) - (a[this.sort] ?? -1)) || byName;
                });
        },
        visible() {
            return this.filtered.slice(0, this.limit);
        },
    },
    methods: {
        label(state) {
            const labels = { active: "home.stackState.active",
                inactive: "home.stackState.inactive",
                exited: "home.stackState.stopped",
                paused: "paused" };
            return this.$t(labels[state] || "home.scope.unavailable", 1);
        },
        memory(value) {
            return Number.isFinite(value) ? formatMem(value) : "-";
        },
        cpu(value) {
            return Number.isFinite(value) ? value.toLocaleString(this.$i18n.locale, { maximumFractionDigits: 2 }) + "%" : "-";
        },
    },
};
</script>
