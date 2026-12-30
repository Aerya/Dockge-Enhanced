<template>
    <div class="container-fluid" :class="{ 'workspace-single': workspaceSingleColumn }">
        <div ref="dashboardLayout" class="dashboard-layout" :class="{ collapsed: !$root.customLayout && sidebarCollapsed, 'with-stacks': $root.customLayout && $root.stackPanelOpen }" :style="dashboardLayoutStyle">
            <aside
                v-show="!$root.customLayout || $root.stackPanelOpen" id="workspace-stacks"
                class="stack-sidebar" :class="{ 'show-filters': panelFilters }" :aria-label="$t('home.overview.stacks')"
            >
                <div class="sidebar-header">
                    <strong v-if="$root.customLayout">{{ $t("home.overview.stacks") }}</strong>
                    <button
                        v-if="$root.customLayout && $root.windowWidth < 1024" type="button"
                        class="sidebar-icon-btn" :aria-label="$t('globalSearch.filters')" :aria-pressed="panelFilters" @click="panelFilters = !panelFilters"
                    >
                        <font-awesome-icon icon="filter" />
                    </button>
                    <router-link v-if="$root.customLayout || !sidebarCollapsed" to="/compose" class="btn btn-primary"><font-awesome-icon icon="plus" /> {{ $t("compose") }}</router-link>
                    <router-link v-else to="/compose" class="sidebar-icon-btn" :title="$t('compose')">
                        <font-awesome-icon icon="plus" />
                    </router-link>
                    <button v-if="$root.customLayout" type="button" class="sidebar-icon-btn" :aria-label="$t('close')" @click="$root.stackPanelOpen = false">
                        <font-awesome-icon icon="times" />
                    </button>
                    <button
                        v-else
                        type="button"
                        class="sidebar-icon-btn sidebar-toggle"
                        :aria-label="$t(sidebarCollapsed ? 'stackSidebarExpand' : 'stackSidebarCollapse')"
                        :title="$t(sidebarCollapsed ? 'stackSidebarExpand' : 'stackSidebarCollapse')"
                        @click="toggleSidebar"
                    >
                        <font-awesome-icon :icon="sidebarCollapsed ? 'chevron-right' : 'chevron-left'" />
                    </button>
                </div>
                <StackList v-show="$root.customLayout || !sidebarCollapsed" ref="stackSidebar" :scrollbar="true" />
            </aside>

            <div
                v-if="$root.customLayout ? !workspaceSingleColumn : !$root.isMobile && !sidebarCollapsed"
                class="dashboard-resize-handle"
                role="separator"
                aria-orientation="vertical"
                :aria-label="$t('stackListResize')"
                :title="$t('views.resetWidth')"
                aria-keyshortcuts="Home"
                aria-valuemin="18"
                aria-valuemax="40"
                :aria-valuenow="effectiveSidebarWidth"
                tabindex="0"
                @pointerdown="startDashboardResize"
                @dblclick="resetSidebarWidth"
                @keydown.home.prevent="resetSidebarWidth"
                @keydown.left.prevent="resizeDashboardBy(-2)"
                @keydown.right.prevent="resizeDashboardBy(2)"
            >
                <span></span>
            </div>

            <main ref="container" class="dashboard-content mb-3">
                <!-- Add :key to disable vue router re-use the same component -->
                <router-view :key="$route.fullPath" :calculatedHeight="height" />
            </main>
        </div>
    </div>
</template>

<script>

import { externalOverviewMixin } from "../external-overview";
import StackList from "../components/StackList.vue";
import { layoutStorage, readSidebarWidths, resolveSidebarWidth, sidebarWidthKey } from "../interface-template";

export default {
    components: {
        StackList,
    },
    mixins: [ externalOverviewMixin ],
    data() {
        return {
            height: 0,
            // Desktop: persisted collapse state. Mobile: always starts
            // collapsed (accordion), the state is not persisted.
            sidebarCollapsed: this.$root.isMobile || layoutStorage.getItem("stackSidebarCollapsed") === "true",
            sidebarWidths: readSidebarWidths(layoutStorage),
            panelFilters: false,
            sidebarDrag: null,
            dashboardMinHeight: 240,
            dashboardHeightObserver: null,
        };
    },
    computed: {
        workspaceSingleColumn() {
            return this.$root.customLayout && (!this.$root.stackPanelOpen || this.$root.windowWidth < 1024);
        },
        effectiveSidebarWidth() {
            return resolveSidebarWidth(this.sidebarWidths, this.$root.interfaceTemplate, this.$root.compactInterface);
        },
        dashboardLayoutStyle() {
            if (this.workspaceSingleColumn) {
                return { display: "block" };
            }
            if (this.$root.isMobile) {
                return {};
            }
            if (!this.$root.customLayout && this.sidebarCollapsed) {
                return {
                    gridTemplateColumns: "52px minmax(0, 1fr)",
                    minHeight: `${this.dashboardMinHeight}px`,
                };
            }
            return {
                gridTemplateColumns: `minmax(0, ${this.effectiveSidebarWidth}fr) 10px minmax(0, ${100 - this.effectiveSidebarWidth}fr)`,
                minHeight: `${this.dashboardMinHeight}px`,
            };
        },
    },
    watch: {
        "$route.path"() {
            if (this.$root.customLayout && !this.$route.hash) {
                this.$nextTick(() => window.scrollTo(0, 0));
            }
        },
        "$root.stackPanelOpen"() {
            this.$nextTick(this.updateDashboardMinHeight);
        },
        "$root.isMobile"() {
            this.$nextTick(this.observeDashboardHeader);
        },
        "$root.interfaceTemplate"() {
            this.stopDashboardResize();
            this.$nextTick(this.updateDashboardMinHeight);
        },
    },
    mounted() {
        window.addEventListener("dockge-agent-filter", this.revealStacks);
        this.height = this.$refs.container.offsetHeight;
        this.$nextTick(this.updateDashboardMinHeight);
        window.addEventListener("resize", this.updateDashboardMinHeight);
        this.observeDashboardHeader();
    },
    unmounted() {
        window.removeEventListener("dockge-agent-filter", this.revealStacks);
        this.stopDashboardResize();
        window.removeEventListener("resize", this.updateDashboardMinHeight);
        this.dashboardHeightObserver?.disconnect();
    },
    methods: {
        revealStacks() {
            if (this.$root.customLayout) {
                this.$root.stackPanelOpen = true;
            }
        },
        toggleSidebar() {
            this.sidebarCollapsed = !this.sidebarCollapsed;
            if (!this.$root.isMobile) {
                layoutStorage.setItem("stackSidebarCollapsed", String(this.sidebarCollapsed));
            }
        },
        observeDashboardHeader() {
            this.dashboardHeightObserver?.disconnect();
            const header = document.querySelector(".desktop-header, .mobile-header");
            if (header && typeof ResizeObserver !== "undefined") {
                this.dashboardHeightObserver = new ResizeObserver(this.updateDashboardMinHeight);
                this.dashboardHeightObserver.observe(header);
            }
        },
        updateDashboardMinHeight() {
            const top = this.$refs.dashboardLayout?.getBoundingClientRect().top;
            if (typeof top !== "number") {
                return;
            }
            this.dashboardMinHeight = Math.max(240, Math.floor(window.innerHeight - top - 16));
            const header = document.querySelector(".desktop-header, .mobile-header");
            this.$refs.dashboardLayout.style.setProperty("--workspace-header", (header?.offsetHeight || 0) + "px");
        },
        startDashboardResize(event) {
            if (event.button !== 0 || !event.isPrimary) {
                return;
            }
            event.preventDefault();
            const tracks = this.$refs.dashboardLayout;
            const gap = parseFloat(getComputedStyle(tracks).columnGap) || 0;
            this.sidebarDrag = {
                view: this.$root.interfaceTemplate,
                origin: event.clientX,
                width: this.effectiveSidebarWidth,
                previous: this.sidebarWidths[this.$root.interfaceTemplate],
                available: tracks.clientWidth - event.currentTarget.offsetWidth - 2 * gap,
            };
            document.body.classList.add("dashboard-resizing");
            window.addEventListener("pointermove", this.moveDashboardResize);
            window.addEventListener("pointerup", this.stopDashboardResize);
            window.addEventListener("pointercancel", this.stopDashboardResize);
            window.addEventListener("blur", this.stopDashboardResize);
        },
        moveDashboardResize(event) {
            const drag = this.sidebarDrag;
            if (!drag || drag.available <= 0) {
                return;
            }
            const delta = Math.round((event.clientX - drag.origin) * 100 / drag.available);
            const next = Math.min(40, Math.max(18, drag.width + delta));
            this.sidebarWidths[drag.view] = next === drag.width ? drag.previous : next;
        },
        stopDashboardResize() {
            const drag = this.sidebarDrag;
            if (!drag) {
                return;
            }
            const width = this.sidebarWidths[drag.view];
            if (width !== drag.previous) {
                layoutStorage.setItem(sidebarWidthKey(drag.view), String(width));
            }
            this.sidebarDrag = null;
            document.body.classList.remove("dashboard-resizing");
            window.removeEventListener("pointermove", this.moveDashboardResize);
            window.removeEventListener("pointerup", this.stopDashboardResize);
            window.removeEventListener("pointercancel", this.stopDashboardResize);
            window.removeEventListener("blur", this.stopDashboardResize);
        },
        resizeDashboardBy(delta) {
            this.stopDashboardResize();
            const view = this.$root.interfaceTemplate;
            const width = Math.min(40, Math.max(18, this.effectiveSidebarWidth + delta));
            if (width !== this.effectiveSidebarWidth) {
                this.sidebarWidths[view] = width;
                layoutStorage.setItem(sidebarWidthKey(view), String(width));
            }
        },
        resetSidebarWidth() {
            this.stopDashboardResize();
            const view = this.$root.interfaceTemplate;
            this.sidebarWidths[view] = null;
            layoutStorage.removeItem(sidebarWidthKey(view));
        },
    },
};
</script>

<style lang="scss" scoped>

.container-fluid {
    width: 98%;
}

.dashboard-layout {
    display: grid;
    gap: var(--space-4);
    align-items: stretch;
    width: 100%;
    transition: grid-template-columns 0.2s ease;

}

.stack-sidebar,
.dashboard-content {
    min-width: 0;
}

.stack-sidebar {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    // The implicit column would otherwise size to the widest child's
    // min-content (a long stack name inside the no-wrap item flex) and spill
    // past the 280px track into the content area. Pin it to the track.
    grid-template-columns: minmax(0, 1fr);
    // Pinned card: the sidebar (and the collapsed rail) stays in place while
    // the right content scrolls.
    position: sticky;
    top: var(--space-3);
    height: calc(100vh - var(--space-6));
    align-self: start;
}

.sidebar-header {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin-bottom: var(--space-3);

    .collapsed & {
        flex-direction: column;
    }

    .btn {
        flex: 1;
        white-space: nowrap;
        overflow: hidden;
    }

    .sidebar-toggle {
        margin-left: auto;

        .collapsed & {
            margin-left: 0;
        }
    }
}

.sidebar-icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    color: var(--text-muted);
    cursor: pointer;

    &:hover {
        background: var(--bg-raised);
        color: var(--text-color);
    }
}

.dashboard-resize-handle {
    align-self: stretch;
    min-height: 240px;
    cursor: col-resize;
    display: flex;
    justify-content: center;
    touch-action: none;
    outline: none;

    span {
        width: 3px;
        min-height: 240px;
        height: 100%;
        border-radius: 2px;
        background: var(--border-color);
        transition: width .15s ease, background-color .15s ease;
    }

    &:hover span,
    &:focus-visible span {
        width: 5px;
        background: $primary;
    }
}

:global(body.dashboard-resizing) {
    cursor: col-resize;
    user-select: none;
}

@media (max-width: $bp-mobile) {
    .dashboard-layout,
    .dashboard-layout.collapsed {
        display: block;
    }

    // Sidebar stacks above the content; StackList caps itself at 45vh
    // (see StackList.vue) and scrolls internally.
    .stack-sidebar {
        display: block;
        position: static;
        scroll-margin-top: 64px;
        height: auto;
        margin-bottom: 1rem;
    }

    .sidebar-header,
    .collapsed .sidebar-header {
        flex-direction: row;
    }
}
</style>
