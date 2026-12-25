<template>
    <div class="shadow-box">
        <div class="list-header">
            <label v-if="agentTagOptions.length || agentTagFilter" class="small mb-2">
                {{ $t('agentTags.filter') }}
                <select v-model="agentTagFilter" class="form-select form-select-sm">
                    <option value="">{{ $t('stackFilterAllInstances') }}</option>
                    <option v-for="tag in agentTagOptions" :key="tag" :value="tag">{{ tag }}</option>
                </select>
            </label>
            <div class="header-top">
                <div class="stack-summary" :aria-label="$t('stackSummaryAria')" role="group">
                    <button
                        class="stack-summary-pill stack-summary-pill--total"
                        :class="{ selected: stackStatusFilter === 'all' }"
                        type="button"
                        @click="setStackStatusFilter('all')"
                    >
                        <span>{{ $t("stackSummaryStacks") }}</span>
                        <strong>{{ stackSummary.total }}</strong>
                    </button>
                    <button
                        class="stack-summary-pill stack-summary-pill--active"
                        :class="{ selected: stackStatusFilter === 'active' }"
                        type="button"
                        @click="setStackStatusFilter('active')"
                    >
                        <span>{{ $t("stackSummaryActive", stackSummary.active) }}</span>
                        <strong>{{ stackSummary.active }}</strong>
                    </button>
                    <button
                        class="stack-summary-pill stack-summary-pill--stopped"
                        :class="{ selected: stackStatusFilter === 'stopped' }"
                        :title="$t('stackSummaryStoppedTooltip')"
                        type="button"
                        @click="setStackStatusFilter('stopped')"
                    >
                        <span>{{ $t("stackSummaryStopped", stackSummary.stopped) }}</span>
                        <strong>{{ stackSummary.stopped }}</strong>
                    </button>
                    <button
                        v-if="stackSummary.paused > 0"
                        class="stack-summary-pill stack-summary-pill--stopped"
                        :class="{ selected: stackStatusFilter === 'paused' }"
                        type="button"
                        @click="setStackStatusFilter('paused')"
                    >
                        <span>{{ $t("paused") }}</span>
                        <strong>{{ stackSummary.paused }}</strong>
                    </button>
                    <button
                        class="stack-summary-pill stack-summary-pill--inactive"
                        :class="{ selected: stackStatusFilter === 'inactive' }"
                        :title="$t('stackSummaryInactiveTooltip')"
                        type="button"
                        @click="setStackStatusFilter('inactive')"
                    >
                        <span>{{ $t("stackSummaryInactive", stackSummary.inactive) }}</span>
                        <strong>{{ stackSummary.inactive }}</strong>
                    </button>
                    <button
                        class="stack-summary-pill stack-summary-pill--scheduled"
                        :class="{ selected: stackStatusFilter === 'scheduled' }"
                        :title="$t('stackScheduler.scheduledTooltip')"
                        type="button"
                        @click="setStackStatusFilter('scheduled')"
                    >
                        <span>{{ $t("stackScheduler.scheduled") }}</span>
                        <strong>{{ stackSummary.scheduled }}</strong>
                    </button>
                    <button
                        v-if="$root.userAccess?.role === 'admin'" class="stack-summary-pill external-switch" type="button"
                        role="switch" :aria-checked="externalOverview.visible" :title="externalCount" @click="toggleExternals"
                    >
                        <span>{{ $t("externals.short") }}</span>
                        <strong>{{ externalCount }}</strong><i aria-hidden="true"></i>
                    </button>
                </div>
                <div class="search-wrapper" :class="{ 'search-wrapper--single-agent': agentOptions.length <= 1 }">
                    <details v-if="agentOptions.length > 1" class="stack-agent-filter">
                        <summary class="stack-agent-select">
                            <span>{{ agentFilterLabel }}</span>
                            <font-awesome-icon icon="chevron-down" />
                        </summary>
                        <div class="stack-agent-menu shadow">
                            <label class="stack-agent-option stack-agent-option--all">
                                <input
                                    class="form-check-input"
                                    type="checkbox"
                                    :checked="allAgentsSelected"
                                    @change="selectAllAgents"
                                />
                                <span>{{ $t("stackFilterAllInstances") }}</span>
                            </label>
                            <label
                                v-for="agent in agentOptions"
                                :key="agent.endpoint"
                                class="stack-agent-option"
                            >
                                <input
                                    class="form-check-input"
                                    type="checkbox"
                                    :checked="isAgentSelected(agent.endpoint)"
                                    @change="toggleAgent(agent.endpoint)"
                                />
                                <span class="agent-color-dot" :style="agentColorStyle(agent.endpoint)"></span>
                                <span>{{ agent.label }}</span>
                            </label>
                        </div>
                    </details>
                    <button
                        v-if="agentOptions.length > 1"
                        class="btn btn-sm stack-group-toggle"
                        :class="{ active: stackGroupByAgent }"
                        type="button"
                        :title="$t('stackGroupByInstance')"
                        :aria-pressed="stackGroupByAgent"
                        @click="stackGroupByAgent = !stackGroupByAgent"
                    >
                        <font-awesome-icon icon="layer-group" />
                    </button>
                    <label class="visually-hidden" for="stackSort">{{ $t("stackSortLabel") }}</label>
                    <select id="stackSort" v-model="stackSort" class="form-select form-select-sm stack-sort-select">
                        <option value="name">{{ $t("stackSortName") }}</option>
                        <option value="status">{{ $t("stackSortStatus") }}</option>
                        <option value="agent">{{ $t("stackSortAgent") }}</option>
                        <option value="created">{{ $t("stackSortCreated") }}</option>
                        <option value="updated">{{ $t("stackSortUpdated") }}</option>
                        <option value="cpu">{{ $t("stackSortCpu") }}</option>
                        <option value="ram">{{ $t("stackSortRam") }}</option>
                        <option value="cpuRam">{{ $t("stackSortCpuRam") }}</option>
                    </select>
                    <div class="stack-search-field">
                        <a v-if="searchText == ''" class="search-icon">
                            <font-awesome-icon icon="search" />
                        </a>
                        <a v-if="searchText != ''" class="search-icon" style="cursor: pointer" @click="clearSearchText">
                            <font-awesome-icon icon="times" />
                        </a>
                        <form>
                            <input v-model="searchText" class="form-control search-input" autocomplete="off" />
                        </form>
                    </div>
                </div>
            </div>

            <!-- TODO -->
            <div v-if="false" class="header-filter">
                <!--<StackListFilter :filterState="filterState" @update-filter="updateFilter" />-->
            </div>
        </div>
        <div ref="stackList" class="stack-list" :class="{ scrollbar: scrollbar }">
            <div v-if="externalOverview.visible && $root.userAccess?.role === 'admin'" class="external-list">
                <div class="d-flex align-items-center gap-2">
                    <strong>{{ $t("externals.short") }} ({{ externalRows.length }})</strong>
                    <router-link class="ms-auto" to="/watcher/resources/containers?origin=external">{{ $t("watcher.tab.resources") }}</router-link>
                </div>
                <small v-if="externalMissing" class="text-warning">{{ $t("home.scope.partial", { value: $t("externals.short"), n: externalMissing }) }}</small>
                <small v-else-if="!externalRows.length">{{ $t("dockerResources.containers.noContainers") }}</small>
                <router-link
                    v-for="row in externalRows" :key="JSON.stringify([row.endpoint, row.project, row.id])"
                    :to="externalLink(row)" class="external-entry"
                >
                    <span class="status-dot" :class="{ running: row.running }" :title="$t(row.running ? 'dockerResources.containers.state.running' : 'dockerResources.containers.state.exited')"></span>
                    <span class="external-name">{{ row.name }}<small>{{ $root.endpointDisplayFunction(row.endpoint) }}</small></span>
                    <span class="external-type">{{ row.project ? "Compose" : $t("externals.single") }}</span>
                    <span class="external-action">{{ $t(row.project ? "externalStacks.import" : "externalStacks.open") }}</span>
                </router-link>
            </div>
            <div v-if="Object.keys(sortedStackList).length === 0 && !externalOverview.visible" class="text-center mt-3">
                <router-link to="/compose">{{ $t("addFirstStackMsg") }}</router-link>
            </div>

            <StackGroups :stacks="sortedStackList" :available-stacks="allStacks" :username="$root.username || ''" :searching="searchText.trim().length > 0" :endpoint-label="$root.endpointDisplayFunction">
                <template #stack="{ stack: item }">
                    <StackListItem
                        :stack="item"
                        :agent-colors="agentOptions.length > 1 ? agentColors(item.endpoint) : null"
                        :scheduled="isStackScheduled(item.name, item.endpoint)"
                        :pinned="isStackPinned(item)"
                        @toggle-pin="toggleStackPin(item)"
                    />
                </template>
                <template v-for="group in stackListGroups" :key="group.endpoint || '__local__'">
                    <div
                        v-if="stackGroupByAgent && agentOptions.length > 1"
                        class="stack-agent-group"
                        :style="agentColorStyle(group.endpoint)"
                    >
                        <span class="agent-color-dot"></span>
                        <strong>{{ group.label }}</strong>
                        <span class="stack-agent-count">{{ group.stacks.length }}</span>
                    </div>
                    <StackListItem
                        v-for="item in group.stacks"
                        :key="`${item.endpoint || '__local__'}:${item.name}`"
                        :stack="item"
                        :agent-colors="agentOptions.length > 1 ? agentColors(item.endpoint) : null"
                        :scheduled="isStackScheduled(item.name, item.endpoint)"
                        :pinned="isStackPinned(item)"
                        @toggle-pin="toggleStackPin(item)"
                    />
                </template>
            </StackGroups>
        </div>
    </div>
</template>

<script>
import { externalLink } from "../external-overview";
import { agentPalette } from "../../../common/agent-colors";
import { filterStacksByAgentTag } from "../../../common/agent-tags";
import StackListItem from "../components/StackListItem.vue";
import StackGroups from "./StackGroups.vue";
import { CREATED_FILE, CREATED_STACK, EXITED, PAUSED, RUNNING, UNKNOWN } from "../../../common/util-common";
import { useStackSchedules } from "../composables/useStackSchedules";
import { statsByEndpoint } from "../composables/useStackStats";
import { compareStackResources } from "../stack-resource-sort";

export default {
    components: {
        StackListItem,
        StackGroups,
    },
    inject: [ "externalOverview" ],
    props: {
        /** Should the scrollbar be shown */
        scrollbar: {
            type: Boolean,
        },
    },
    setup() {
        const { schedules } = useStackSchedules();
        return { schedules,
            resourceStats: statsByEndpoint };
    },
    data() {
        return {
            searchText: "",
            stackStatusFilter: "all",
            stackAgentFilters: this.loadAgentFilters(),
            stackGroupByAgent: this.loadStackGrouping(),
            agentTagFilter: "",
            stackSort: this.loadStackSort(),
            pinnedStacks: this.loadLegacyPinnedStacks(),
            pinsInitialized: false,
            filterState: {
                status: null,
                active: null,
                tags: null,
            }
        };
    },
    computed: {
        /**
         * Returns a sorted list of stacks based on the applied filters and search text.
         * @returns {Array} The sorted list of stacks.
         */
        sortedStackList() {
            let result = this.agentFilteredStacks;

            result = result.filter(stack => {
                // filter by search text
                // finds stack name, tag name or tag value
                let searchTextMatch = true;
                if (this.searchText !== "") {
                    const loweredSearchText = this.searchText.toLowerCase();
                    searchTextMatch =
                        stack.name.toLowerCase().includes(loweredSearchText)
                        || (stack.displayName || "").toLowerCase().includes(loweredSearchText)
                        || stack.tags.find(tag => tag.name.toLowerCase().includes(loweredSearchText)
                            || tag.value?.toLowerCase().includes(loweredSearchText));
                }

                // filter by active
                let activeMatch = true;
                if (this.filterState.active != null && this.filterState.active.length > 0) {
                    activeMatch = this.filterState.active.includes(stack.active);
                }

                let statusSummaryMatch = true;
                if (this.stackStatusFilter === "scheduled") {
                    statusSummaryMatch = this.isStackScheduled(stack.name, stack.endpoint);
                } else if (this.stackStatusFilter !== "all") {
                    statusSummaryMatch = this.getStackStatusSummary(stack) === this.stackStatusFilter;
                }

                // filter by tags
                let tagsMatch = true;
                if (this.filterState.tags != null && this.filterState.tags.length > 0) {
                    tagsMatch = stack.tags.map(tag => tag.tag_id) // convert to array of tag IDs
                        .filter(stackTagId => this.filterState.tags.includes(stackTagId)) // perform Array Intersaction between filter and stack's tags
                        .length > 0;
                }

                return searchTextMatch && activeMatch && statusSummaryMatch && tagsMatch;
            });

            result.sort((m1, m2) => {
                const pinnedOrder = Number(this.isStackPinned(m2)) - Number(this.isStackPinned(m1));
                if (pinnedOrder !== 0) {
                    return pinnedOrder;
                }

                if ([ "cpu", "ram", "cpuRam" ].includes(this.stackSort)) {
                    return compareStackResources(m1, m2, this.stackSort, this.resourceStats);
                }

                if (this.stackSort === "name") {
                    return (m1.displayName || m1.name).localeCompare(m2.displayName || m2.name, undefined, { sensitivity: "base" });
                }

                if (this.stackSort === "agent") {
                    const agent1 = this.$root.endpointDisplayFunction(m1.endpoint || "");
                    const agent2 = this.$root.endpointDisplayFunction(m2.endpoint || "");
                    const agentOrder = agent1.localeCompare(agent2, undefined, { sensitivity: "base" });
                    if (agentOrder !== 0) {
                        return agentOrder;
                    }

                    const endpointOrder = (m1.endpoint || "").localeCompare(m2.endpoint || "");
                    if (endpointOrder !== 0) {
                        return endpointOrder;
                    }
                    return (m1.displayName || m1.name).localeCompare(m2.displayName || m2.name);
                }

                if (this.stackSort === "created" || this.stackSort === "updated") {
                    const field = this.stackSort === "created" ? "createdAt" : "lastUpdated";
                    const date1 = m1[field] ? Date.parse(m1[field]) : Number.NaN;
                    const date2 = m2[field] ? Date.parse(m2[field]) : Number.NaN;
                    const valid1 = Number.isFinite(date1);
                    const valid2 = Number.isFinite(date2);

                    if (valid1 && !valid2) {
                        return -1;
                    }
                    if (!valid1 && valid2) {
                        return 1;
                    }
                    if (valid1 && valid2 && date1 !== date2) {
                        return date2 - date1;
                    }

                    return m1.name.localeCompare(m2.name, undefined, { sensitivity: "base" });
                }

                // sort by managed by dockge
                if (m1.isManagedByDockge && !m2.isManagedByDockge) {
                    return -1;
                } else if (!m1.isManagedByDockge && m2.isManagedByDockge) {
                    return 1;
                }

                // sort by status
                if (m1.status !== m2.status) {
                    if (m2.status === RUNNING) {
                        return 1;
                    } else if (m1.status === RUNNING) {
                        return -1;
                    } else if (m2.status === EXITED) {
                        return 1;
                    } else if (m1.status === EXITED) {
                        return -1;
                    } else if (m2.status === CREATED_STACK) {
                        return 1;
                    } else if (m1.status === CREATED_STACK) {
                        return -1;
                    } else if (m2.status === CREATED_FILE) {
                        return 1;
                    } else if (m1.status === CREATED_FILE) {
                        return -1;
                    } else if (m2.status === UNKNOWN) {
                        return 1;
                    } else if (m1.status === UNKNOWN) {
                        return -1;
                    }
                }
                return m1.name.localeCompare(m2.name);
            });

            return result;
        },

        allStacks() {
            return Object.values(this.$root.completeStackList).filter(stack => stack.isManagedByDockge !== false || stack.isExternal);
        },
        externalAgents() {
            return filterStacksByAgentTag(this.agentOptions.filter(agent => this.isAgentSelected(agent.endpoint)
                && (agent.endpoint || !this.$root.info?.hubOnly)), this.$root.agentList, this.agentTagFilter);
        },
        externalMissing() {
            return this.externalAgents.filter(agent => !this.externalOverview.snapshots.get(agent.endpoint)).length;
        },
        externalItems() {
            return this.externalAgents.flatMap(agent => this.externalOverview.snapshots.get(agent.endpoint) || []);
        },
        externalCount() {
            if (!this.externalMissing) {
                return String(this.externalItems.length);
            }
            return this.externalMissing === this.externalAgents.length ? "?" : this.externalItems.length + "+";
        },
        externalRows() {
            const query = this.searchText.trim().toLowerCase();
            return this.externalItems.filter(item => item.name.toLowerCase().includes(query));
        },

        agentOptions() {
            return Object.keys(this.$root.agentList)
                .map(endpoint => ({
                    endpoint,
                    label: this.$root.endpointDisplayFunction(endpoint),
                }))
                .sort((agent1, agent2) => {
                    const labelOrder = agent1.label.localeCompare(agent2.label, undefined, { sensitivity: "base" });
                    return labelOrder || agent1.endpoint.localeCompare(agent2.endpoint);
                });
        },

        allAgentsSelected() {
            return this.stackAgentFilters.length === 0
                || this.stackAgentFilters.length === this.agentOptions.length;
        },

        agentFilterLabel() {
            if (this.allAgentsSelected) {
                return this.$t("stackFilterAllInstances");
            }
            if (this.stackAgentFilters.length === 1) {
                return this.$root.endpointDisplayFunction(this.stackAgentFilters[0]);
            }
            return this.$t("stackFilterSelectedInstances", [ this.stackAgentFilters.length ]);
        },

        agentTagOptions() {
            return [ ...new Set(Object.values(this.$root.agentList).flatMap(agent => agent.tags || [])) ].sort();
        },
        agentFilteredStacks() {
            const stacks = this.allAgentsSelected ? this.allStacks : this.allStacks.filter(stack => this.stackAgentFilters.includes(stack.endpoint || ""));
            return filterStacksByAgentTag(stacks, this.$root.agentList, this.agentTagFilter);
        },

        stackListGroups() {
            if (!this.stackGroupByAgent || this.agentOptions.length <= 1) {
                return [{
                    endpoint: "__all__",
                    label: "",
                    stacks: this.sortedStackList,
                }];
            }

            return this.agentOptions
                .map(agent => ({
                    endpoint: agent.endpoint,
                    label: agent.label,
                    stacks: this.sortedStackList.filter(stack => (stack.endpoint || "") === agent.endpoint),
                }))
                .filter(group => group.stacks.length > 0);
        },

        stackSummary() {
            const summary = {
                total: 0,
                active: 0,
                stopped: 0,
                paused: 0,
                inactive: 0,
                scheduled: 0,
            };

            for (const stack of this.agentFilteredStacks) {
                const status = this.getStackStatusSummary(stack);
                summary.total += 1;

                if (status === "active") {
                    summary.active += 1;
                } else if (status === "stopped") {
                    summary.stopped += 1;
                } else if (status === "paused") {
                    summary.paused += 1;
                } else {
                    summary.inactive += 1;
                }
                if (this.isStackScheduled(stack.name, stack.endpoint)) {
                    summary.scheduled += 1;
                }
            }

            return summary;
        },

        isDarkTheme() {
            return document.body.classList.contains("dark");
        },

        /**
         * Determines if any filters are active.
         * @returns {boolean} True if any filter is active, false otherwise.
         */
        filtersActive() {
            return this.filterState.status != null || this.filterState.active != null || this.filterState.tags != null || this.stackStatusFilter !== "all" || this.searchText !== "";
        }
    },
    watch: {
        agentOptions(options) {
            const available = new Set(options.map(agent => agent.endpoint));
            const filtered = this.stackAgentFilters.filter(endpoint => available.has(endpoint));
            if (filtered.length !== this.stackAgentFilters.length) {
                this.stackAgentFilters = filtered;
            }
            if (this.pinsInitialized) {
                this.refreshPinnedStacks(options);
            } else if (options.length > 0) {
                this.initializePinnedStacks(options);
            }
        },
        stackAgentFilters: {
            deep: true,
            handler(value) {
                localStorage.setItem("stackAgentFilters", JSON.stringify(value));
                window.dispatchEvent(new CustomEvent("dockge-stack-agent-filters-changed", { detail: { endpoints: [ ...value ] } }));
            },
        },
        stackGroupByAgent(value) {
            localStorage.setItem("stackGroupByAgent", String(value));
        },
        stackSort(value) {
            localStorage.setItem("stackSort", value);
        },
    },
    mounted() {
        window.addEventListener("dockge-agent-filter", this.applyExternalAgentFilter);
        if (this.agentOptions.length > 0) {
            this.initializePinnedStacks(this.agentOptions);
        }
    },
    beforeUnmount() {
        window.removeEventListener("dockge-agent-filter", this.applyExternalAgentFilter);
    },
    methods: {
        externalLink(row) {
            return externalLink(row);
        },
        showExternals() {
            this.externalOverview.visible = true;
            this.externalOverview.refresh();
            this.$nextTick(() => {
                this.$refs.stackList.scrollTop = 0;
                if (this.$root.isMobile) {
                    this.$el.closest(".stack-sidebar")?.scrollIntoView({ block: "start" });
                }
            });
        },
        toggleExternals() {
            if (this.externalOverview.visible) {
                this.externalOverview.visible = false;
            } else {
                this.showExternals();
            }
        },
        loadLegacyPinnedStacks() {
            const grouped = {};
            try {
                const stored = JSON.parse(localStorage.getItem("pinnedStacks") || "[]");
                if (!Array.isArray(stored)) return grouped;
                for (const key of stored) {
                    if (typeof key !== "string") continue;
                    try {
                        const parsed = JSON.parse(key);
                        if (!Array.isArray(parsed) || parsed.length !== 2) continue;
                        const endpoint = typeof parsed[0] === "string" ? parsed[0] : "";
                        const name = typeof parsed[1] === "string" ? parsed[1].trim() : "";
                        if (!name) continue;
                        grouped[endpoint] = Array.from(new Set([ ...(grouped[endpoint] || []), name ]));
                    } catch { /* ignore malformed legacy item */ }
                }
            } catch { /* server state will replace corrupted local state */ }
            return grouped;
        },
        setPinnedNames(endpoint, names) {
            const clean = Array.from(new Set(
                (Array.isArray(names) ? names : [])
                    .filter(name => typeof name === "string")
                    .map(name => name.trim())
                    .filter(Boolean)
            ));
            this.pinnedStacks = { ...this.pinnedStacks,
                [endpoint || ""]: clean };
        },
        isStackPinned(stack) {
            const endpoint = stack.endpoint || "";
            return (this.pinnedStacks[endpoint] || []).includes(stack.name);
        },
        requestPinnedStacks(endpoint) {
            return new Promise(resolve => {
                let settled = false;
                const timer = window.setTimeout(() => {
                    if (!settled) {
                        settled = true; resolve(null);
                    }
                }, 8000);
                this.$root.emitAgent(endpoint, "stackPinsGet", response => {
                    if (settled) return;
                    settled = true;
                    window.clearTimeout(timer);
                    resolve(response?.ok ? response.pinnedStacks : null);
                });
            });
        },
        setRemoteStackPin(endpoint, name, pinned) {
            return new Promise(resolve => {
                let settled = false;
                const timer = window.setTimeout(() => {
                    if (!settled) {
                        settled = true; resolve(null);
                    }
                }, 8000);
                this.$root.emitAgent(endpoint, "stackPinSet", name, pinned, response => {
                    if (settled) return;
                    settled = true;
                    window.clearTimeout(timer);
                    resolve(response?.ok ? response.pinnedStacks : null);
                });
            });
        },
        async migrateLegacyPinnedStacks(options) {
            if (localStorage.getItem("stackPinsServerMigrationV1") === "done") return;
            const available = new Set(options.map(agent => agent.endpoint));
            const jobs = [];
            let unavailable = false;
            for (const [ endpoint, names ] of Object.entries(this.pinnedStacks)) {
                if (!available.has(endpoint)) {
                    if (names.length > 0) unavailable = true;
                    continue;
                }
                for (const name of names) jobs.push(this.setRemoteStackPin(endpoint, name, true));
            }
            const results = await Promise.all(jobs);
            if (!unavailable && results.every(result => result !== null)) {
                localStorage.setItem("stackPinsServerMigrationV1", "done");
                localStorage.removeItem("pinnedStacks");
            }
        },
        async refreshPinnedStacks(options = this.agentOptions) {
            const results = await Promise.all(options.map(async agent => ({
                endpoint: agent.endpoint,
                names: await this.requestPinnedStacks(agent.endpoint),
            })));
            for (const result of results) {
                if (result.names !== null) this.setPinnedNames(result.endpoint, result.names);
            }
        },
        async initializePinnedStacks(options = this.agentOptions) {
            await this.migrateLegacyPinnedStacks(options);
            await this.refreshPinnedStacks(options);
            this.pinsInitialized = true;
        },
        async toggleStackPin(stack) {
            const endpoint = stack.endpoint || "";
            const current = this.pinnedStacks[endpoint] || [];
            const wasPinned = current.includes(stack.name);
            this.setPinnedNames(endpoint, wasPinned
                ? current.filter(candidate => candidate !== stack.name)
                : [ ...current, stack.name ]);

            const serverState = await this.setRemoteStackPin(endpoint, stack.name, !wasPinned);
            if (serverState === null) {
                this.setPinnedNames(endpoint, current);
                return;
            }
            this.setPinnedNames(endpoint, serverState);
        },
        loadStackSort() {
            const stored = localStorage.getItem("stackSort");
            const migrationKey = "stackSortNameDefaultV1";
            if (!localStorage.getItem(migrationKey)) {
                localStorage.setItem(migrationKey, "true");
                localStorage.setItem("stackSort", "name");
                return "name";
            }
            return [ "name", "status", "agent", "created", "updated", "cpu", "ram", "cpuRam" ].includes(stored) ? stored : "name";
        },
        loadStackGrouping() {
            const migrationKey = "stackGroupOptionalV1";
            if (!localStorage.getItem(migrationKey)) {
                localStorage.setItem(migrationKey, "true");
                localStorage.setItem("stackGroupByAgent", "false");
                return false;
            }
            return localStorage.getItem("stackGroupByAgent") === "true";
        },
        loadAgentFilters() {
            try {
                const stored = JSON.parse(localStorage.getItem("stackAgentFilters") || "[]");
                if (Array.isArray(stored)) {
                    return stored.filter(endpoint => typeof endpoint === "string");
                }
            } catch {
                // Repli sur l'ancien filtre mono-instance.
            }

            const legacy = localStorage.getItem("stackAgentFilter");
            return legacy && legacy !== "__all__" ? [ legacy ] : [];
        },
        applyExternalAgentFilter(event) {
            const endpoint = event?.detail?.endpoint;
            if (endpoint === null || endpoint === undefined) {
                this.stackAgentFilters = [];
                return;
            }
            if (typeof endpoint === "string") {
                this.stackAgentFilters = [ endpoint ];
            }
        },
        selectAllAgents() {
            // Store every endpoint explicitly so Vue updates each native
            // checkbox, including one that was unchecked before this click.
            // An empty array remains supported as the legacy "all" value.
            this.stackAgentFilters = this.agentOptions.map(agent => agent.endpoint);
        },
        isAgentSelected(endpoint) {
            return this.allAgentsSelected || this.stackAgentFilters.includes(endpoint);
        },
        toggleAgent(endpoint) {
            if (this.allAgentsSelected) {
                this.stackAgentFilters = this.agentOptions
                    .map(agent => agent.endpoint)
                    .filter(candidate => candidate !== endpoint);
                return;
            }

            if (this.stackAgentFilters.includes(endpoint)) {
                const selected = this.stackAgentFilters.filter(candidate => candidate !== endpoint);
                this.stackAgentFilters = selected.length === 0 ? [] : selected;
            } else {
                const selected = [ ...this.stackAgentFilters, endpoint ];
                this.stackAgentFilters = selected.length === this.agentOptions.length ? [] : selected;
            }
        },
        agentColors(endpoint) {
            return agentPalette(endpoint || "", this.$root.agentList?.[endpoint || ""]?.color);
        },
        agentColorStyle(endpoint) {
            const colors = this.agentColors(endpoint);
            return {
                "--agent-color": colors.light,
                "--agent-color-dark": colors.dark,
                "--agent-tint": colors.tint,
                "--agent-tint-dark": colors.darkTint,
            };
        },
        /**
         * Clear the search bar
         * @returns {void}
         */
        clearSearchText() {
            this.searchText = "";
        },
        /**
         * Set the stack summary status filter.
         * @param {string} statusFilter Status filter to apply
         * @returns {void}
         */
        setStackStatusFilter(statusFilter) {
            this.stackStatusFilter = statusFilter;
        },
        /**
         * Return the compact summary bucket for a stack status.
         * @param {object} stack Stack to classify
         * @returns {string} Summary status bucket
         */
        getStackStatusSummary(stack) {
            if (stack.status === RUNNING) {
                return "active";
            }

            if (stack.status === EXITED) {
                return "stopped";
            }

            if (stack.status === PAUSED) {
                return "paused";
            }

            return "inactive";
        },
        isStackScheduled(stackName, endpoint = "") {
            if (endpoint) {
                return false;
            }
            const schedule = this.schedules.find(item => item.stack === stackName);
            return Boolean(schedule && (schedule.start?.mode !== "off" || schedule.stop?.mode !== "off"));
        },
        /**
         * Update the StackList Filter
         * @param {object} newFilter Object with new filter
         * @returns {void}
         */
        updateFilter(newFilter) {
            this.filterState = newFilter;
        },
    },
};
</script>

<style lang="scss" scoped>

.shadow-box {
    height: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
}

.small-padding {
    padding-left: 5px !important;
    padding-right: 5px !important;
}

.list-header {
    border-bottom: 1px solid var(--border-color);
    border-radius: var(--radius-md) var(--radius-md) 0 0;
    margin: -10px;
    margin-bottom: 7px;
    padding: 8px 10px;
    container-type: inline-size;

    .dark & {
        background-color: var(--bg-raised);
        border-bottom: 0;
    }
}

.header-top {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 7px;
}

.header-filter {
    display: flex;
    align-items: center;
}

// The card's padding is 10px at every width, so the negative margin must
// never exceed -10px (previously -20px bled 10px past the card edge).
@media (max-width: $bp-mobile) {
    .list-header {
        margin: -10px;
        margin-bottom: 10px;
        padding: 5px;
    }
}

.search-wrapper {
    display: grid;
    grid-template-columns: minmax(10.5rem, 1.35fr) 32px minmax(8.5rem, 1fr) minmax(9rem, 1.35fr);
    align-items: center;
    gap: 6px;
    width: 100%;
    min-width: 0;
}

.stack-sort-select {
    width: 100%;
    min-width: 0;
}

.stack-agent-select {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    height: 31px;
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    padding: 5px 10px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg-input);
    color: var(--text-color);
    cursor: pointer;
    list-style: none;

    &::-webkit-details-marker {
        display: none;
    }

    span {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    svg {
        flex: 0 0 auto;
        font-size: var(--fs-xs);
        transition: transform .15s ease;
    }
}

.stack-agent-filter[open] .stack-agent-select svg {
    transform: rotate(180deg);
}

.stack-agent-filter {
    position: relative;
    width: 100%;
    min-width: 0;
}

.search-wrapper--single-agent {
    grid-template-columns: minmax(8.5rem, 1fr) minmax(9rem, 1.35fr);
}

.stack-agent-menu {
    position: absolute;
    z-index: 30;
    top: calc(100% + 4px);
    left: 0;
    width: max-content;
    min-width: 100%;
    max-width: min(22rem, 85vw);
    padding: 6px;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
}

.stack-agent-option {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 34px;
    padding: 5px 8px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    white-space: nowrap;

    &:hover {
        background: var(--bg-raised);
    }
}

.stack-agent-option--all {
    margin-bottom: 4px;
    border-bottom: 1px solid var(--border-color);
    border-radius: var(--radius-sm) var(--radius-sm) 0 0;
}

.stack-group-toggle {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    min-width: 32px;
    height: 31px;
    padding: 0;
    border: 1px solid var(--border-color);
    color: var(--text-muted);

    &.active {
        border-color: var(--primary);
        background: var(--primary-soft);
        color: var(--primary);
    }
}

.stack-search-field {
    display: flex;
    align-items: center;
    // Small basis so the sort select fits on the same row at 280px sidebar
    // width instead of wrapping to its own line.
    flex: 1 1 6rem;
    min-width: 0;
}

.stack-search-field form {
    flex: 1 1 auto;
    min-width: 0;
}

.search-input {
    width: 100%;
    max-width: none;
}

.stack-list {
    flex: 1 1 0;
    min-height: 0;
    height: auto;
    // Safety net: rows must never spill past the card into the content area.
    overflow-x: hidden;
}

// Mobile: the sidebar is stacked in normal flow (no definite height), so the
// box sizes to content, capped at 45vh, and the list scrolls internally.
@media (max-width: $bp-mobile) {
    .shadow-box {
        height: auto;
        max-height: 45vh;
    }

    .stack-list {
        flex: 0 1 auto;
        overflow-y: auto;
    }
}

.stack-agent-group {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 30px;
    margin: 4px 2px 3px;
    padding: 4px 8px;
    border-inline-start: 4px solid var(--agent-color);
    border-radius: var(--radius-sm);
    background: var(--agent-tint);
    color: var(--agent-color);
    font-size: var(--fs-md);

    .dark & {
        border-inline-start-color: var(--agent-color-dark);
        background: var(--agent-tint-dark);
        color: var(--agent-color-dark);
    }
}

.agent-color-dot {
    width: 9px;
    height: 9px;
    flex: 0 0 9px;
    border-radius: 50%;
    background: var(--agent-color);

    .dark & {
        background: var(--agent-color-dark);
    }
}

.stack-agent-count {
    margin-left: auto;
    padding: 1px 7px;
    border-radius: var(--radius-pill);
    background: var(--bg-raised);
    color: inherit;
    font-weight: 700;
}

// Narrow-layout rules shared by the container query and its media-query fallback.
@mixin stack-list-narrow {
    .search-wrapper {
        grid-template-columns: minmax(0, 1fr) 32px;
    }

    .stack-sort-select,
    .stack-search-field {
        grid-column: 1 / -1;
    }

    .stack-search-field,
    .stack-search-field form,
    .search-input {
        width: 100%;
        min-width: 0;
        max-width: 100%;
    }

    .search-wrapper--single-agent {
        grid-template-columns: minmax(0, 1fr);
    }
}

@container (max-width: 470px) {
    @include stack-list-narrow;
}

// Fallback for browsers without container-query support.
@media (max-width: $bp-tablet) {
    @include stack-list-narrow;
}

.search-icon {
    padding: 10px;
    color: var(--text-muted);

    // Clear filter button (X)
    svg[data-icon="times"] {
        cursor: pointer;
        transition: all ease-in-out 0.1s;

        &:hover {
            opacity: 0.5;
        }
    }
}

.stack-summary {
    display: flex;
    width: 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
}

.stack-summary-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 28px;
    padding: 4px 9px;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    background: var(--bg-raised);
    color: var(--text-color);
    font-size: var(--fs-sm);
    line-height: 1;
    white-space: nowrap;
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;

    &:hover,
    &.selected {
        border-color: var(--primary);
        background: var(--primary-soft);
    }

    strong {
        font-size: var(--fs-md);
        font-weight: 700;
    }
}

.stack-summary-pill--active {
    border-color: var(--success);
    background: var(--success-soft);

    &.selected,
    &:hover {
        border-color: var(--success);
        background: var(--success-soft);
    }
}

.stack-summary-pill--stopped {
    border-color: var(--warning);
    background: var(--warning-soft);

    &.selected,
    &:hover {
        border-color: var(--warning);
        background: var(--warning-soft);
    }
}

.stack-summary-pill--inactive {
    border-color: var(--border-strong);
    background: var(--bg-raised);

    &.selected,
    &:hover {
        border-color: var(--border-strong);
        background: var(--bg-raised);
    }
}

.stack-item {
    width: 100%;
}

.tags {
    margin-top: 4px;
    padding-left: 67px;
    display: flex;
    flex-wrap: wrap;
    gap: 0;
}

.bottom-style {
    padding-left: 67px;
    margin-top: 5px;
}

.external-switch {
    gap: 4px;
    i { display: flex; padding: 2px; width: 21px; height: 12px; border-radius: 8px; background: var(--text-muted); }
    i::after { content: ""; background: var(--bg-raised); width: 8px; height: 8px; border-radius: 50%; }
    &[aria-checked="true"] {
        border-color: #69baca;
        background: rgba(105, 186, 202, .16);
        i { justify-content: flex-end; background: #53aab9; }
    }
}
.external-list { padding: 5px 3px 9px; font-size: var(--fs-sm); border-bottom: 1px solid var(--border-color); }
.external-entry {
    display: flex; align-items: center; gap: 7px; color: var(--text-color); padding: 6px 0;
    border-bottom: 1px solid var(--border-color); text-decoration: none; flex-wrap: wrap;
    &:hover { background: var(--bg-raised); }
}
.external-name { flex: 1 1 70px; overflow-wrap: anywhere; font-weight: 600; }
.external-name small { display: block; color: var(--text-muted); font-weight: normal; }
.external-action { border: 1px solid #69baca; padding: 3px 6px; border-radius: var(--radius-sm); }
.external-type { font-size: .9em; color: var(--text-muted); }
.status-dot { width: 7px; height: 7px; background: var(--warning); border-radius: 50%; }
.status-dot.running { background: var(--success); }
@container (max-width: 490px) {
    .stack-summary { gap: 3px; }
    .stack-summary-pill { padding-inline: 3px; gap: 3px; font-size: 10px; }
    .stack-summary-pill strong { font-size: 13px; }
}
@container (max-width: 405px) {
    .stack-summary-pill { flex: 1 1 30%; }
}
@container (max-width: 275px) {
    .stack-summary-pill { flex-basis: 45%; }
}
</style>
