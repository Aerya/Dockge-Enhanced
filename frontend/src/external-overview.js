export function externalTotals(snapshots, endpoints) {
    let missing = 0;
    let projects = 0;
    let containers = 0;
    for (const endpoint of endpoints) {
        const rows = snapshots.get(endpoint);
        if (!rows) {
            missing++;
            continue;
        }
        for (const row of rows) {
            if (row.project) {
                projects++;
            } else {
                containers++;
            }
        }
    }
    return { projects, containers, missing, known: endpoints.length > missing };
}

export function externalLink(row) {
    return row.project
        ? { path: "/external-stacks", query: { endpoint: row.endpoint, project: row.name } }
        : { path: "/watcher/resources/containers", query: { endpoint: row.endpoint, origin: "external", id: row.id } };
}

// One request per online instance, shared by the sidebar and the home page.
export const externalOverviewMixin = {
    data() {
        return {
            externalOverview: {
                snapshots: new Map(),
                visible: false,
                refresh: () => this.refreshExternals(),
                open: () => {
                    if (this.$root.customLayout) {
                        this.$root.stackPanelOpen = true;
                    } else {
                        this.sidebarCollapsed = false;
                    }
                    this.$nextTick(() => this.$refs.stackSidebar?.showExternals());
                },
            },
            externalTimers: new Map(),
            externalInterval: null,
        };
    },
    provide() {
        return { externalOverview: this.externalOverview };
    },
    computed: {
        externalEndpoints() {
            if (this.$root.userAccess?.role !== "admin") {
                return [];
            }
            return Object.keys(this.$root.agentList || {}).filter(ep => (ep || !this.$root.info?.hubOnly)
                && this.$root.agentStatusList?.[ep] === "online");
        },
    },
    watch: {
        externalEndpoints: {
            immediate: true,
            handler(endpoints) {
                for (const ep of new Set([ ...this.externalTimers.keys(), ...this.externalOverview.snapshots.keys() ])) {
                    if (!endpoints.includes(ep)) {
                        clearTimeout(this.externalTimers.get(ep));
                        this.externalTimers.delete(ep);
                        this.externalOverview.snapshots.delete(ep);
                    }
                }
                this.refreshExternals();
            },
        },
    },
    mounted() {
        this.externalInterval = setInterval(() => {
            if (!document.hidden) {
                this.refreshExternals();
            }
        }, 30000);
    },
    beforeUnmount() {
        clearInterval(this.externalInterval);
        for (const timer of this.externalTimers.values()) {
            clearTimeout(timer);
        }
        this.externalTimers.clear();
    },
    methods: {
        refreshExternals() {
            for (const endpoint of this.externalEndpoints) {
                if (this.externalTimers.has(endpoint)) {
                    continue;
                }
                const finish = result => {
                    if (this.externalTimers.get(endpoint) !== timer) {
                        return;
                    }
                    clearTimeout(timer);
                    this.externalTimers.delete(endpoint);
                    const rows = result?.ok && Array.isArray(result.rows) ? result.rows.map(row => ({ ...row, endpoint })) : null;
                    this.externalOverview.snapshots.set(endpoint, rows);
                };
                const timer = setTimeout(finish, 15000);
                this.externalTimers.set(endpoint, timer);
                this.$root.emitAgent(endpoint, "containerManager", "externals", "", null, finish);
            }
        },
    },
};
