<template>
    <div :class="classes">
        <div v-if="$root.loggedIn && $root.info.hubOnly" class="alert alert-info mb-0" role="status">{{ $t("hubOnly.banner") }}</div>
        <div v-if="! $root.socketIO.connected && ! $root.socketIO.firstConnect" class="lost-connection">
            <div class="container-fluid">
                {{ $root.socketIO.connectionErrorMsg }}
                <div v-if="$root.socketIO.showReverseProxyGuide">
                    {{ $t("reverseProxyMsg1") }} <a href="https://github.com/louislam/uptime-kuma/wiki/Reverse-Proxy" target="_blank">{{ $t("reverseProxyMsg2") }}</a>
                </div>
            </div>
        </div>

        <div v-if="$root.loggedIn && activeRemoteAnnouncement" class="release-news-backdrop" role="presentation">
            <section
                class="release-news-dialog remote-announcement-dialog"
                :class="`remote-announcement--${activeRemoteAnnouncement.severity}`"
                role="dialog"
                aria-modal="true"
                aria-labelledby="remote-announcement-title"
            >
                <div class="release-news-header">
                    <div>
                        <div class="release-news-kicker">{{ $t(`remoteAnnouncement.severity.${activeRemoteAnnouncement.severity}`) }}</div>
                        <h2 id="remote-announcement-title">{{ activeRemoteAnnouncement.title }}</h2>
                    </div>
                    <button
                        type="button"
                        class="btn btn-sm btn-normal"
                        :aria-label="$t('remoteAnnouncement.close')"
                        @click="closeRemoteAnnouncementForSession"
                    >
                        <font-awesome-icon icon="times" />
                    </button>
                </div>
                <p class="release-news-intro remote-announcement-message">{{ activeRemoteAnnouncement.message }}</p>
                <div class="release-news-actions remote-announcement-actions">
                    <a
                        v-if="activeRemoteAnnouncement.url"
                        class="btn btn-normal"
                        :href="activeRemoteAnnouncement.url"
                        target="_blank"
                        rel="noopener noreferrer"
                    >
                        {{ $t("remoteAnnouncement.learnMore") }}
                    </a>
                    <button type="button" class="btn btn-normal" @click="closeRemoteAnnouncementForSession">
                        {{ $t("remoteAnnouncement.later") }}
                    </button>
                    <button
                        v-if="activeRemoteAnnouncement.dismissible"
                        type="button"
                        class="btn btn-primary"
                        @click="acknowledgeRemoteAnnouncement"
                    >
                        {{ $t("remoteAnnouncement.dismiss") }}
                    </button>
                </div>
            </section>
        </div>

        <div v-if="$root.loggedIn && showReleaseNews && !activeRemoteAnnouncement" class="release-news-backdrop" role="presentation" @click.self="closeReleaseNews">
            <section class="release-news-dialog" role="dialog" aria-modal="true" :aria-labelledby="'release-news-title'">
                <div class="release-news-header">
                    <div>
                        <div class="release-news-kicker">Dockge-Enhanced</div>
                        <h2 id="release-news-title">{{ $t("releaseNews.title") }}</h2>
                    </div>
                    <button type="button" class="btn btn-sm btn-normal" :aria-label="$t('releaseNews.close')" @click="closeReleaseNews">
                        <font-awesome-icon icon="times" />
                    </button>
                </div>
                <p class="release-news-intro">{{ $t("releaseNews.intro") }}</p>
                <ul class="release-news-list">
                    <li v-for="item in releaseNewsItems" :key="item">
                        <font-awesome-icon icon="check-circle" />
                        <i18n-t v-if="item === 'releaseNews.item.powerWatchMonitoring'" keypath="releaseNews.item.powerWatchMonitoring" tag="span">
                            <template #powerwatch>
                                <a href="https://github.com/Aerya/PowerWatch" target="_blank" rel="noopener noreferrer">PowerWatch</a>
                            </template>
                        </i18n-t>
                        <i18n-t v-else-if="item === 'releaseNews.item.emudhraTls'" keypath="releaseNews.item.emudhraTls" tag="span">
                            <template #incident>
                                <a href="https://emudhra.we-have-a-problem.com/" target="_blank" rel="noopener noreferrer">eMudhra</a>
                            </template>
                        </i18n-t>
                        <span v-else>{{ $t(item) }}</span>
                    </li>
                </ul>
                <div class="release-news-actions">
                    <button type="button" class="btn btn-primary" @click="closeReleaseNews">{{ $t("releaseNews.gotIt") }}</button>
                </div>
            </section>
        </div>

        <!-- Desktop header -->
        <header v-if="! $root.isMobile" class="desktop-header py-3 mb-3 border-bottom" :class="{ 'has-stats': showHeaderStats, 'has-update': selfUpdateBannerVisible || hasNewVersion }">
            <div class="desktop-brand d-flex align-items-center">
                <router-link v-if="workspace" to="/" class="workspace-logo" :title="$t('home')" :aria-label="$t('home')">
                    <img :src="appIcon" alt="" width="34" height="34">
                    <span>{{ appName }}</span>
                </router-link>
                <router-link v-else to="/" class="desktop-brand-link d-flex align-items-center text-dark text-decoration-none">
                    <img class="bi me-2 ms-4" width="40" height="40" :src="appIcon" alt="" />
                    <span class="fs-4 title" :title="appName">{{ appName }}</span>
                </router-link>
                <span v-if="!workspace" class="ms-2 d-flex gap-1 align-items-center brand-badges">
                    <a href="https://github.com/louislam/dockge" target="_blank" rel="noopener"
                        class="github-badge" title="Dockge upstream">Dockge</a>
                    <span style="opacity:.35">+</span>
                    <a href="https://github.com/Aerya/dockge-enhanced" target="_blank" rel="noopener"
                        class="github-badge github-badge-enhanced" title="Dockge Enhanced">Enhanced</a>
                </span>
                <span
                    v-if="$root.loggedIn"
                    class="instance-identity-badge ms-2"
                    :title="$t('instanceIdentity.hint', { host: localInstanceHost })"
                    :aria-label="$t('instanceIdentity.label', { name: localInstanceName })"
                >
                    <span class="instance-identity-dot" aria-hidden="true"></span>
                    <span class="instance-identity-name">{{ localInstanceName }}</span>
                </span>
                <TemplateSwitch v-if="$root.loggedIn && !workspace" class="ms-3" />
            </div>

            <WorkspaceShortcuts v-if="workspace" />
            <div class="desktop-update-area">
                <a v-if="hasNewVersion" target="_blank" href="https://github.com/louislam/dockge/releases" class="btn btn-warning">
                    <font-awesome-icon icon="arrow-alt-circle-up" /> {{ $t("newUpdate") }}
                </a>

                <!-- Bannière mise à jour Dockge-Enhanced -->
                <div v-if="selfUpdateBannerVisible" class="self-update-banner">
                    <font-awesome-icon :icon="selfUpdateActive ? 'spinner' : 'arrow-circle-up'" :spin="selfUpdateActive" class="me-1" />
                    <template v-if="selfUpdateDeferred">
                        {{ $t("selfUpdate.deferred", { reason: selfUpdateDeferredReason }) }}
                        <router-link class="ms-2" to="/watcher/updates">{{ $t("selfUpdate.details") }}</router-link>
                    </template>
                    <template v-else-if="selfUpdateActive">
                        {{ $t("selfUpdate.updating") }}
                        <router-link class="ms-2" to="/watcher/updates">{{ $t("selfUpdate.details") }}</router-link>
                    </template>
                    <template v-else-if="selfUpdateFailed">
                        {{ $t("selfUpdate.failed") }}
                        <router-link class="ms-2" to="/watcher/updates">{{ $t("selfUpdate.details") }}</router-link>
                    </template>
                    <template v-else-if="selfUpdate.automatic">
                        {{ $t("selfUpdate.autoPending") }}
                        <router-link class="ms-2" to="/watcher/updates">{{ $t("selfUpdate.details") }}</router-link>
                    </template>
                    <template v-else>
                        {{ $t("selfUpdate.banner") }} —
                        <code class="mx-2">{{ selfUpdateCmd }}</code>
                        <button class="btn-copy ms-1" @click="copyUpdateCmd" :title="selfUpdate.copied ? $t('selfUpdate.copied') : $t('selfUpdate.copy')">
                            {{ selfUpdate.copied ? '✓' : '⧉' }}
                        </button>
                    </template>
                    <button v-if="!selfUpdateActive" class="btn-dismiss ms-2" @click="selfUpdate.dismissed = true" :title="$t('selfUpdate.dismiss')">✕</button>
                </div>
            </div>

            <ul class="desktop-nav nav nav-pills">
                <li v-if="!workspace && $root.loggedIn" class="nav-item me-2">
                    <router-link to="/" class="nav-link">
                        <font-awesome-icon icon="home" /> {{ $t("home") }}
                    </router-link>
                </li>
                <li v-if="!workspace && $root.loggedIn && $root.userAccess?.role !== 'restricted' && $root.navigationVisible('services')" class="nav-item me-2">
                    <router-link to="/service-links" class="nav-link">{{ $t("serviceLinks.title") }}</router-link>
                </li>
                <li v-if="!workspace && $root.loggedIn && $root.userAccess?.role === 'admin' && $root.navigationVisible('apps')" class="nav-item me-2">
                    <router-link to="/apps" class="nav-link">{{ $t('appCatalog.title') }} <small>BETA</small></router-link>
                </li>
                <li v-if="!workspace && $root.loggedIn && $root.userAccess?.role !== 'restricted' && $root.navigationVisible('topology')" class="nav-item me-2">
                    <router-link v-if="$root.navigationVisible('topology')" to="/topology" class="nav-link">{{ $t('topology.title') }}</router-link>
                </li>

                <li v-if="!workspace && $root.loggedIn && $root.userAccess?.role !== 'restricted' && $root.navigationVisible('console')" class="nav-item me-2">
                    <router-link to="/console" class="nav-link">
                        <font-awesome-icon icon="terminal" /> {{ $t("console") }}
                    </router-link>
                </li>

                <li v-if="!workspace && $root.loggedIn" class="nav-item me-2">
                    <router-link to="/watcher" class="nav-link">
                        <font-awesome-icon icon="bolt" /> {{ $t("watcher.title") }}
                    </router-link>
                </li>

                <li v-if="!workspace && $root.loggedIn && $root.navigationVisible('external')" class="nav-item me-2">
                    <router-link to="/external-stacks" class="nav-link">
                        <font-awesome-icon icon="folder-open" /> {{ $t("externalStacks.nav") }}
                    </router-link>
                </li>

                <li v-if="!workspace && $root.loggedIn && $root.navigationVisible('files')" class="nav-item me-2">
                    <router-link to="/files" class="nav-link">
                        <font-awesome-icon icon="folder" /> {{ $t("files") }}
                    </router-link>
                </li>

                <li v-if="$root.loggedIn" v-show="$root.navigationVisible('search')" class="nav-item me-2 d-flex align-items-center">
                    <GlobalSearch :show-trigger="$root.navigationVisible('search')" />
                </li>

                <li v-if="workspace" class="nav-item me-2 d-flex align-items-center">
                    <TemplateSwitch />
                </li>
                <li class="nav-item me-2 d-flex align-items-center">
                    <button type="button" class="nav-link theme-toggle" :aria-label="$t('Theme')" @click="$root.toggleTheme">
                        <font-awesome-icon :icon="$root.theme === 'dark' ? 'sun' : 'moon'" />
                    </button>
                </li>

                <li v-if="workspace" class="nav-item">
                    <WorkspaceNav @scan="scanFolder" />
                </li>
                <li v-else-if="$root.loggedIn" class="nav-item">
                    <div class="dropdown dropdown-profile-pic">
                        <div class="nav-link" data-bs-toggle="dropdown">
                            <div class="profile-pic">{{ $root.usernameFirstChar }}</div>
                            <font-awesome-icon icon="angle-down" />
                        </div>

                        <!-- Header's Dropdown Menu -->
                        <ul class="dropdown-menu">
                            <!-- Username -->
                            <li>
                                <i18n-t v-if="$root.username != null" tag="span" keypath="signedInDisp" class="dropdown-item-text">
                                    <strong>{{ $root.username }}</strong>
                                </i18n-t>
                                <span v-if="$root.username == null" class="dropdown-item-text">{{ $t("signedInDispDisabled") }}</span>
                            </li>

                            <li><hr class="dropdown-divider"></li>

                            <!-- Functions -->

                            <li>
                                <button class="dropdown-item" @click="scanFolder">
                                    <font-awesome-icon icon="arrows-rotate" /> {{ $t("scanFolder") }}
                                </button>
                            </li>

                            <li>
                                <router-link to="/settings/general" class="dropdown-item" :class="{ active: $route.path.includes('settings') }">
                                    <font-awesome-icon icon="cog" /> {{ $t("Settings") }}
                                </router-link>
                            </li>

                            <li>
                                <button class="dropdown-item" @click="$root.logout">
                                    <font-awesome-icon icon="sign-out-alt" />
                                    {{ $t("Logout") }}
                                </button>
                            </li>
                        </ul>
                    </div>
                </li>
            </ul>

            <SystemStatsBar
                v-if="showHeaderStats"
                variant="header"
                :system-stats="systemStats"
                :kula-url="kulaUrl"
                :dozzle-url="dozzleUrl"
                :power-watch-url="powerWatchUrl"
                :power-watch-snapshot="powerWatchSnapshot"
                :power-watch-hub-url="powerWatchHubUrl"
            />
        </header>

        <!-- Mobile header -->
        <header v-if="$root.isMobile" class="mobile-header">
            <button v-if="!workspace" type="button" class="mobile-nav-toggle" aria-label="Menu" @click="showMobileNav = true">
                <font-awesome-icon icon="bars" />
            </button>
            <router-link to="/" class="mobile-brand text-decoration-none" :aria-label="$t('home')">
                <img class="bi me-2" width="28" height="28" :src="appIcon" alt="" />
                <span class="title" :title="appName">{{ appName }}</span>
            </router-link>
            <span
                v-if="$root.loggedIn"
                class="instance-identity-badge instance-identity-badge-mobile"
                :title="$t('instanceIdentity.hint', { host: localInstanceHost })"
                :aria-label="$t('instanceIdentity.label', { name: localInstanceName })"
            >
                <span class="instance-identity-dot" aria-hidden="true"></span>
                <span class="instance-identity-name">{{ localInstanceName }}</span>
            </span>
            <GlobalSearch v-if="$root.loggedIn" :show-trigger="$root.navigationVisible('search')" :mobile="true" class="ms-auto" />
            <a
                v-if="$root.loggedIn && powerWatchUrl"
                :href="powerWatchUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="mobile-powerwatch-link"
                :title="$t('watcher.powerwatch.open')"
                :aria-label="$t('watcher.powerwatch.open')"
            >
                <font-awesome-icon icon="bolt" />
            </a>
            <a
                v-if="$root.loggedIn && powerWatchHubUrl"
                :href="powerWatchHubUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="mobile-powerwatch-link"
                :title="$t('watcher.powerwatch.openHub')"
                :aria-label="$t('watcher.powerwatch.openHub')"
            >
                <font-awesome-icon icon="bolt" />
            </a>
            <TemplateSwitch v-if="$root.loggedIn" />
            <button type="button" class="mobile-nav-toggle" :aria-label="$t('Theme')" @click="$root.toggleTheme">
                <font-awesome-icon :icon="$root.theme === 'dark' ? 'sun' : 'moon'" />
            </button>
            <WorkspaceNav v-if="workspace" @scan="scanFolder" />
            <WorkspaceShortcuts v-if="workspace" />
        </header>

        <!-- Mobile navigation drawer -->
        <BOffcanvas v-if="!workspace" v-model="showMobileNav" placement="start" :title="appName" body-class="mobile-drawer">
            <div v-if="$root.loggedIn && $root.username != null" class="mobile-drawer-user">
                <span class="profile-pic">{{ $root.usernameFirstChar }}</span>
                <strong>{{ $root.username }}</strong>
            </div>

            <nav class="mobile-drawer-nav">
                <router-link to="/" class="mobile-drawer-link">
                    <font-awesome-icon icon="home" /> {{ $t("home") }}
                </router-link>
                <router-link v-if="$root.userAccess?.role !== 'restricted' && $root.navigationVisible('services')" to="/service-links" class="mobile-drawer-link">{{ $t("serviceLinks.title") }}</router-link>
                <router-link v-if="$root.userAccess?.role === 'admin' && $root.navigationVisible('apps')" to="/apps" class="mobile-drawer-link">{{ $t('appCatalog.title') }} BETA</router-link>
                <router-link v-if="$root.userAccess?.role !== 'restricted' && $root.navigationVisible('topology')" to="/topology" class="mobile-drawer-link">{{ $t('topology.title') }}</router-link>
                <router-link v-if="$root.loggedIn && $root.userAccess?.role !== 'restricted' && $root.navigationVisible('console')" to="/console" class="mobile-drawer-link">
                    <font-awesome-icon icon="terminal" /> {{ $t("console") }}
                </router-link>
                <router-link to="/watcher" class="mobile-drawer-link">
                    <font-awesome-icon icon="bolt" /> {{ $t("watcher.title") }}
                </router-link>
                <router-link v-if="$root.navigationVisible('external')" to="/external-stacks" class="mobile-drawer-link">
                    <font-awesome-icon icon="folder-open" /> {{ $t("externalStacks.nav") }}
                </router-link>
                <router-link v-if="$root.navigationVisible('files')" to="/files" class="mobile-drawer-link">
                    <font-awesome-icon icon="folder" /> {{ $t("files") }}
                </router-link>
                <button type="button" class="mobile-drawer-link" @click="mobileScanFolder">
                    <font-awesome-icon icon="arrows-rotate" /> {{ $t("scanFolder") }}
                </button>

                <div class="mobile-drawer-section">{{ $t("Settings") }}</div>
                <router-link to="/settings/general" class="mobile-drawer-link mobile-drawer-sublink">
                    {{ $t("general") }}
                </router-link>
                <router-link to="/settings/appearance" class="mobile-drawer-link mobile-drawer-sublink">
                    {{ $t("Appearance") }}
                </router-link>
                <router-link to="/settings/security" class="mobile-drawer-link mobile-drawer-sublink">
                    {{ $t("Security") }}
                </router-link>
                <router-link to="/settings/globalEnv" class="mobile-drawer-link mobile-drawer-sublink">
                    {{ $t("GlobalEnv") }}
                </router-link>
                <router-link to="/settings/integrations" class="mobile-drawer-link mobile-drawer-sublink">
                    {{ $t("Integrations") }}
                </router-link>
                <router-link to="/settings/automation" class="mobile-drawer-link mobile-drawer-sublink">
                    {{ $t("automation.heading") }}
                </router-link>
                <router-link to="/settings/about" class="mobile-drawer-link mobile-drawer-sublink">
                    {{ $t("About") }}
                </router-link>
                <router-link to="/settings/diagnostics" class="mobile-drawer-link mobile-drawer-sublink">
                    {{ $t("configTools.diagnostics") }}
                </router-link>
            </nav>

            <div v-if="$root.loggedIn" class="mobile-drawer-footer">
                <button type="button" class="mobile-drawer-link mobile-drawer-logout" @click="mobileLogout">
                    <font-awesome-icon icon="sign-out-alt" /> {{ $t("Logout") }}
                </button>
            </div>
        </BOffcanvas>

        <main>
            <div v-if="$root.socketIO.connecting" class="container mt-5">
                <h4>{{ $t("connecting...") }}</h4>
            </div>

            <router-view v-if="$root.loggedIn" />
            <Login v-if="! $root.loggedIn && $root.allowLoginDialog" />
        </main>

        <!-- System status bar (VS Code-style slim bottom bar, desktop/tablet only) -->
        <SystemStatsBar
            v-if="$root.loggedIn && systemStats && statsPosition === 'bottom'"
            variant="bottom"
            :system-stats="systemStats"
            :kula-url="kulaUrl"
            :dozzle-url="dozzleUrl"
            :power-watch-url="powerWatchUrl"
            :power-watch-snapshot="powerWatchSnapshot"
            :power-watch-hub-url="powerWatchHubUrl"
        />
    </div>
</template>

<script>
import TemplateSwitch from "../components/TemplateSwitch.vue";
import WorkspaceShortcuts from "../components/WorkspaceShortcuts.vue";
import WorkspaceNav from "../components/WorkspaceNav.vue";
import Login from "../components/Login.vue";
import SystemStatsBar from "../components/SystemStatsBar.vue";
import GlobalSearch from "../components/GlobalSearch.vue";
import { compareVersions } from "compare-versions";
import { ALL_ENDPOINTS } from "../../../common/util-common";
import { setLowPower, POLL, makePoller } from "../composables/useLowPower";
import { resolvePowerWatchWebUrl } from "../powerwatch";
import {
    getInitialSeenReleaseNewsIds,
    getUnreadReleaseNews,
    sanitizeSeenReleaseNewsIds,
} from "../release-news";

export default {

    components: {
        TemplateSwitch,
        WorkspaceNav,
        WorkspaceShortcuts,
        Login,
        SystemStatsBar,
        GlobalSearch,
    },

    data() {
        return {
            selfUpdate: {
                available: false,
                containerName: "dockge-enhanced",
                repo: "",
                remoteDigest: "",
                automatic: false,
                operation: { state: "idle", message: "" },
                dismissed: false,
                copied: false,
            },
            remoteAnnouncements: [],
            remoteAnnouncementSessionDismissed: [],
            systemStats: null,
            statsPoller: null,
            kulaUrl: null,
            dozzleUrl: null,
            powerWatchUrl: null,
            powerWatchSnapshot: null,
            powerWatchHubUrl: null,
            showReleaseNews: false,
            releaseNewsItems: [],
            releaseNewsPendingIds: [],
            showMobileNav: false,
        };
    },

    computed: {

        workspace() {
            return this.$root.loggedIn && this.$root.customLayout;
        },

        // Theme or Mobile
        classes() {
            const classes = {};
            classes[this.$root.theme] = true;
            classes["mobile"] = this.$root.isMobile;
            classes["compact-interface"] = this.$root.compactInterface;
            classes["workspace"] = this.workspace;
            return classes;
        },

        hasNewVersion() {
            if (!this.$root.loggedIn) {
                return false;
            }
            if (this.$root.info.latestVersion && this.$root.info.version) {
                return compareVersions(this.$root.info.latestVersion, this.$root.info.version) >= 1;
            } else {
                return false;
            }
        },

        activeRemoteAnnouncement() {
            return this.remoteAnnouncements.find((announcement) =>
                !this.remoteAnnouncementSessionDismissed.includes(announcement.id)
            ) ?? null;
        },

        appName() {
            return this.$root.info.branding?.name || "Dockge-Enhanced";
        },

        appIcon() {
            return this.$root.info.branding?.icon || "/icon.svg";
        },

        localInstanceHost() {
            return window.location.host;
        },

        localInstanceName() {
            const displayName = this.$root.agentList?.[""]?.displayName;
            if (typeof displayName === "string" && displayName.trim()) {
                return displayName.trim();
            }
            return this.localInstanceHost;
        },

        selfUpdateDeferred() {
            return this.selfUpdate.operation?.state === "scheduled" && !!this.selfUpdate.operation?.deferredBy;
        },

        selfUpdateDeferredReason() {
            const code = this.selfUpdate.operation?.deferredBy;
            return code ? this.$t(`updates.blocker.${code}`) : (this.selfUpdate.operation?.message || "");
        },

        selfUpdateActive() {
            return [ "backing-up", "verifying-backup", "updating", "waiting-health", "rolling-back" ].includes(this.selfUpdate.operation?.state);
        },

        selfUpdateFailed() {
            return [ "failed", "rolled-back", "rollback-failed" ].includes(this.selfUpdate.operation?.state);
        },

        selfUpdateBannerVisible() {
            return this.$root.loggedIn && !this.selfUpdate.dismissed && (this.selfUpdate.available || this.selfUpdateDeferred || this.selfUpdateActive || this.selfUpdateFailed);
        },

        selfUpdateCmd() {
            const repo = this.selfUpdate.repo || "aerya/dockge-enhanced";
            return `docker pull ghcr.io/${repo}:latest && docker compose up -d`;
        },

        // Where the system stats render (see MonitoringTab display settings)
        statsPosition() {
            return this.systemStats?.hostNavbarDisplay?.navbarPosition === "top" ? "top" : "bottom";
        },

        showHeaderStats() {
            return this.$root.loggedIn && !!this.systemStats && this.statsPosition === "top";
        },

    },

    watch: {

        // Close the mobile drawer on every navigation
        "$route.fullPath"() {
            this.showMobileNav = false;
        },

    },

    mounted() {
        this.checkReleaseNews();
        this.checkRemoteAnnouncements();
        this.checkSelfUpdate();
        this.fetchKulaStatus();
        this.fetchDozzleStatus();
        this.fetchPowerWatchStatus();
        // Informe le backend de la langue de l'interface (notifications)
        this.$root.getSocket().emit("setUILocale", localStorage.getItem("locale") ?? "en");
        // Poll system stats : cadence selon le mode + pause si onglet caché
        this.statsPoller = makePoller({
            fetch: () => Promise.all([ this.fetchSystemStats(), this.fetchKulaStatus(), this.fetchDozzleStatus(), this.fetchPowerWatchStatus(), this.checkSelfUpdate(), this.checkRemoteAnnouncements() ]),
            interval: POLL.system,
        });
        this.statsPoller.start();
        window.addEventListener("keydown", this.onReleaseNewsKeydown);
    },

    beforeUnmount() {
        if (this.statsPoller) this.statsPoller.stop();
        window.removeEventListener("keydown", this.onReleaseNewsKeydown);
    },

    methods: {
        async checkRemoteAnnouncements() {
            if (!this.$root.loggedIn) {
                this.remoteAnnouncements = [];
                return;
            }
            try {
                const token = localStorage.getItem("token") ?? sessionStorage.getItem("token") ?? "";
                const locale = localStorage.getItem("locale") ?? "en";
                const res = await fetch(`/api/watcher/announcements?locale=${encodeURIComponent(locale)}`, {
                    headers: { "Authorization": `Bearer ${token}` },
                });
                const data = await res.json();
                if (data.ok) {
                    this.remoteAnnouncements = Array.isArray(data.data?.announcements) ? data.data.announcements : [];
                }
            } catch {
                // Une indisponibilité GitHub ou de l'API d'annonces ne doit jamais affecter l'application.
                this.remoteAnnouncements = [];
            }
        },

        closeRemoteAnnouncementForSession() {
            const id = this.activeRemoteAnnouncement?.id;
            if (id && !this.remoteAnnouncementSessionDismissed.includes(id)) {
                this.remoteAnnouncementSessionDismissed.push(id);
            }
        },

        async acknowledgeRemoteAnnouncement() {
            const id = this.activeRemoteAnnouncement?.id;
            if (!id) return;
            try {
                const token = localStorage.getItem("token") ?? sessionStorage.getItem("token") ?? "";
                const res = await fetch(`/api/watcher/announcements/${encodeURIComponent(id)}/ack`, {
                    method: "POST",
                    headers: { "Authorization": `Bearer ${token}` },
                });
                const data = await res.json();
                if (data.ok) {
                    this.remoteAnnouncements = this.remoteAnnouncements.filter((announcement) => announcement.id !== id);
                    return;
                }
                this.$root.toastRes(data);
            } catch {
                this.$root.toastError(this.$t("remoteAnnouncement.ackError"));
            }
        },

        getReleaseNewsSeenIds() {
            const stored = localStorage.getItem("releaseNewsSeenIds");
            if (stored !== null) {
                try {
                    return sanitizeSeenReleaseNewsIds(JSON.parse(stored));
                } catch {
                    // Un stockage local corrompu ne doit jamais casser la WebUI.
                }
            }

            const migrated = getInitialSeenReleaseNewsIds(localStorage.getItem("releaseNewsSeen"));
            localStorage.setItem("releaseNewsSeenIds", JSON.stringify(migrated));
            localStorage.removeItem("releaseNewsSeen");
            return migrated;
        },

        checkReleaseNews() {
            const releases = getUnreadReleaseNews(this.getReleaseNewsSeenIds());
            this.releaseNewsPendingIds = releases.map((release) => release.id);
            this.releaseNewsItems = releases.flatMap((release) => release.items);
            this.showReleaseNews = this.releaseNewsItems.length > 0;
        },

        closeReleaseNews() {
            const seen = this.getReleaseNewsSeenIds();
            const nextSeen = sanitizeSeenReleaseNewsIds([ ...seen, ...this.releaseNewsPendingIds ]);
            localStorage.setItem("releaseNewsSeenIds", JSON.stringify(nextSeen));
            this.releaseNewsPendingIds = [];
            this.showReleaseNews = false;
        },

        onReleaseNewsKeydown(e) {
            if (e.key === "Escape" && this.showReleaseNews) {
                this.closeReleaseNews();
            }
        },
        async checkSelfUpdate() {
            if (!this.$root.loggedIn) {
                return;
            }
            try {
                const token = localStorage.getItem("token") ?? sessionStorage.getItem("token") ?? "";
                const res = await fetch("/api/watcher/self/status", {
                    headers: { "Authorization": `Bearer ${token}` },
                });
                const data = await res.json();
                if (data.ok) {
                    const previousDigest = this.selfUpdate.remoteDigest;
                    const nextDigest = data.remoteDigest ?? "";
                    if (nextDigest && previousDigest && nextDigest !== previousDigest) {
                        this.selfUpdate.dismissed = false;
                    }
                    this.selfUpdate.available = data.updateAvailable === true;
                    this.selfUpdate.containerName = data.containerName ?? "dockge-enhanced";
                    this.selfUpdate.repo = data.repo ?? "";
                    this.selfUpdate.remoteDigest = nextDigest;
                    this.selfUpdate.automatic = data.selfUpdateSettings?.mode === "sidecar";
                    this.selfUpdate.operation = data.operation ?? { state: "idle", message: "" };
                    if (!this.selfUpdate.available && this.selfUpdate.operation?.state === "succeeded") {
                        this.selfUpdate.dismissed = false;
                    }
                }
            } catch { /* silencieux */ }
        },

        copyUpdateCmd() {
            const cmd = this.selfUpdateCmd;
            const markCopied = () => {
                this.selfUpdate.copied = true;
                setTimeout(() => { this.selfUpdate.copied = false; }, 2000);
            };
            if (navigator.clipboard) {
                navigator.clipboard.writeText(cmd).then(markCopied).catch(() => this.copyFallback(cmd, markCopied));
            } else {
                this.copyFallback(cmd, markCopied);
            }
        },

        copyFallback(text, cb) {
            const el = document.createElement("textarea");
            el.value = text;
            el.style.position = "fixed";
            el.style.opacity = "0";
            document.body.appendChild(el);
            el.focus();
            el.select();
            try { document.execCommand("copy"); cb(); } catch { /* silencieux */ }
            document.body.removeChild(el);
        },

        async fetchSystemStats() {
            try {
                const token = localStorage.getItem("token") ?? sessionStorage.getItem("token") ?? "";
                const res = await fetch("/api/system/stats", {
                    headers: { "Authorization": `Bearer ${token}` },
                });
                const data = await res.json();
                if (data.ok) this.systemStats = data.data;
                setLowPower(data.lowPowerMode);
            } catch {
                // Ne jamais conserver un lien Kula périmé si le service est
                // désactivé, supprimé ou temporairement injoignable.
                this.kulaUrl = null;
            }
        },

        async fetchKulaStatus() {
            try {
                const token = localStorage.getItem("token") ?? sessionStorage.getItem("token") ?? "";
                const [settingsRes, statusRes] = await Promise.all([
                    fetch("/api/watcher/kula/settings", { headers: { "Authorization": `Bearer ${token}` } }),
                    fetch("/api/watcher/kula/status", { headers: { "Authorization": `Bearer ${token}` } }),
                ]);
                const settings = await settingsRes.json();
                const status = await statusRes.json();
                if (settings.ok && settings.data?.enabled && status.status === "running") {
                    const s = settings.data;
                    this.kulaUrl = s.customUrl?.trim()
                        ? s.customUrl.trim()
                        : `http://${window.location.hostname}:${s.port}`;
                } else {
                    this.kulaUrl = null;
                }
            } catch { /* silencieux */ }
        },

        async fetchDozzleStatus() {
            try {
                const token = localStorage.getItem("token") ?? sessionStorage.getItem("token") ?? "";
                const [settingsRes, statusRes] = await Promise.all([
                    fetch("/api/watcher/dozzle/settings", { headers: { "Authorization": `Bearer ${token}` } }),
                    fetch("/api/watcher/dozzle/status", { headers: { "Authorization": `Bearer ${token}` } }),
                ]);
                const settings = await settingsRes.json();
                const status = await statusRes.json();
                if (settings.data?.enabled && status.status === "running") {
                    this.dozzleUrl = settings.data.customUrl?.trim() || `http://${window.location.hostname}:${settings.data.port}`;
                } else {
                    this.dozzleUrl = null;
                }
            } catch { this.dozzleUrl = null; }
        },

        async fetchPowerWatchStatus() {
            try {
                const token = localStorage.getItem("token") ?? sessionStorage.getItem("token") ?? "";
                const [response, hubResponse] = await Promise.all([
                    fetch("/api/watcher/powerwatch/status", { headers: { "Authorization": `Bearer ${token}` } }),
                    fetch("/api/watcher/powerwatch/hub/status", { headers: { "Authorization": `Bearer ${token}` } }),
                ]);
                const [payload, hubPayload] = await Promise.all([ response.json(), hubResponse.json() ]);
                this.powerWatchSnapshot = payload.ok ? payload.data : null;
                this.powerWatchUrl = payload.ok && payload.data?.enabled
                    ? resolvePowerWatchWebUrl(payload.data.webUrl, window.location.hostname)
                    : null;
                this.powerWatchHubUrl = hubPayload.ok && hubPayload.data?.enabled
                    ? resolvePowerWatchWebUrl(hubPayload.data.webUrl, window.location.hostname)
                    : null;
            } catch {
                this.powerWatchSnapshot = null;
                this.powerWatchUrl = null;
                this.powerWatchHubUrl = null;
            }
        },

        scanFolder() {
            this.$root.emitAgent(ALL_ENDPOINTS, "requestStackList", (res) => {
                this.$root.toastRes(res);
            });
        },

        mobileScanFolder() {
            this.showMobileNav = false;
            this.scanFolder();
        },

        mobileLogout() {
            this.showMobileNav = false;
            this.$root.logout();
        },
    },

};
</script>

<style lang="scss" scoped>

.nav-link {
    &.status-page {
        background-color: var(--bg-raised);
    }
}

.desktop-header {
    display: grid;
    // Keep the brand intrinsic width; navigation wraps within the remaining space.
    grid-template-columns: auto minmax(0, 1fr);
    grid-template-areas:
        "brand navigation";
    align-items: center;
    gap: 0.75rem 1.25rem;
    padding-inline: 1.5rem;

    &.has-update {
        grid-template-areas:
            "brand navigation"
            "updates updates";
    }

    &.has-stats {
        grid-template-areas:
            "brand navigation"
            "stats stats";
    }

    &.has-update.has-stats {
        grid-template-areas:
            "brand navigation"
            "updates updates"
            "stats stats";
    }

    @media (max-width: 1500px) {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        grid-template-areas:
            "brand brand"
            "navigation navigation";

        &.has-update {
            grid-template-areas:
                "brand brand"
                "navigation navigation"
                "updates updates";
        }

        &.has-stats {
            grid-template-areas:
                "brand brand"
                "navigation navigation"
                "stats stats";
        }

        &.has-update.has-stats {
            grid-template-areas:
                "brand brand"
                "navigation navigation"
                "updates updates"
                "stats stats";
        }
    }
}

.desktop-brand {
    grid-area: brand;
    min-width: 0;
}

.desktop-brand-link, .mobile-brand {
    min-width: 0;

    img {
        object-fit: contain;
        flex-shrink: 0;
    }

    .title {
        max-width: 18rem;
        overflow: hidden;
        text-overflow: ellipsis;
    }
}

.desktop-update-area {
    grid-area: updates;
    display: flex;
    justify-content: center;
    min-width: 0;

    &:empty {
        display: none;
    }
}

.desktop-nav {
    grid-area: navigation;
    justify-self: end;
    min-width: 0;
    max-width: 100%;
    align-items: center;
    flex-wrap: wrap;
    row-gap: 0.5rem;

    > .nav-item {
        flex-shrink: 0;
    }

    .nav-link {
        white-space: nowrap;
    }

    @media (max-width: 1500px) {
        justify-self: start;
    }
}

.theme-toggle {
    border: 0;
    background: transparent;
    cursor: pointer;
}

.self-update-banner {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.25rem;
    max-width: 100%;
    background: var(--warning-soft);
    border: 1px solid var(--warning);
    border-radius: var(--radius-sm);
    padding: 5px 12px;
    font-size: var(--fs-md);
    color: var(--warning);
    overflow-wrap: anywhere;

    code {
        background: var(--bg-raised);
        border-radius: var(--radius-sm);
        padding: 1px 6px;
        font-size: var(--fs-md);
        color: inherit;
        white-space: normal;
        overflow-wrap: anywhere;
    }

    .btn-copy, .btn-dismiss {
        background: none;
        border: 1px solid var(--warning);
        border-radius: var(--radius-sm);
        cursor: pointer;
        font-size: var(--fs-sm);
        padding: 1px 5px;
        color: inherit;
        line-height: 1.4;
        &:hover { background: var(--warning-soft); }
    }
}

.instance-identity-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
    max-width: 220px;
    padding: 0.24rem 0.55rem;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-pill);
    font-size: var(--fs-xs);
    font-weight: 600;
    line-height: 1.2;
    color: var(--text-color);
    background: var(--bg-raised);
}

.instance-identity-dot {
    width: 0.48rem;
    height: 0.48rem;
    flex: 0 0 auto;
    border-radius: 50%;
    background: var(--primary);
}

.instance-identity-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.instance-identity-badge-mobile {
    max-width: min(34vw, 130px);
    margin-left: 0.25rem;
    padding: 0.2rem 0.45rem;
}

.mobile-header {
    position: sticky;
    top: 0;
    z-index: 1000; // below Bootstrap modal (1055) and offcanvas backdrop (1040)
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-4);
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-color);
}

.mobile-nav-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-color);
}

.mobile-powerwatch-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    color: var(--primary-strong);
    border-radius: var(--radius-sm);
    text-decoration: none;

    &:focus-visible,
    &:hover {
        color: var(--primary-hover);
        background: var(--bg-raised);
    }
}

.mobile-brand {
    display: flex;
    align-items: center;
    color: var(--text-color);
    font-size: var(--fs-lg);
}

// BOffcanvas teleports to <body>, so the drawer styles must be global.
:global(.mobile-drawer) {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
}

:global(.mobile-drawer-user) {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding-bottom: var(--space-3);
    border-bottom: 1px solid var(--border-color);

    .profile-pic {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        color: var(--primary-text);
        background-color: var(--primary-strong);
        width: 28px;
        height: 28px;
        border-radius: var(--radius-pill);
        font-weight: bold;
        font-size: var(--fs-xs);
    }

    // Long usernames/emails ellipsize instead of breaking the row layout
    strong {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
}

:global(.mobile-drawer-section) {
    margin-top: var(--space-2);
    padding: 0 var(--space-3);
    font-size: var(--fs-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
}

:global(.mobile-drawer-sublink) {
    padding-left: var(--space-5);
}

:global(.mobile-drawer-nav) {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
}

:global(.mobile-drawer-link) {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    padding: var(--space-2) var(--space-3);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-color);
    text-align: left;
    text-decoration: none;

    &:hover {
        background: var(--bg-raised);
    }

    &.router-link-exact-active, &.active {
        background: var(--primary-soft);
        color: var(--primary-strong);
        font-weight: bold;
    }
}

:global(.mobile-drawer-footer) {
    margin-top: auto;
    padding-top: var(--space-3);
    border-top: 1px solid var(--border-color);
}

:global(.mobile-drawer-logout) {
    color: var(--danger);
}

main {
    min-height: calc(100vh - 160px);

    @media (min-width: $bp-mobile) {
        // Reserve space for the fixed bottom status bar
        padding-bottom: calc(28px + var(--space-3));
    }

    @media (max-width: $bp-mobile) {
        // Compact mobile header (~45px) instead of the desktop chrome
        min-height: calc(100vh - 45px);
    }
}

.title {
    font-weight: bold;
    white-space: nowrap;
}

.brand-badges {
    flex-shrink: 0;
    font-size: var(--fs-xs);
}

.github-badge {
    color: var(--text-muted);
    text-decoration: none;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-pill);
    padding: 1px 7px;
    transition: color .15s, border-color .15s;

    &:hover {
        color: var(--text-color);
        border-color: var(--text-muted);
    }
}

.github-badge-enhanced {
    color: var(--warning);
    border-color: color-mix(in srgb, var(--warning) 40%, transparent);

    &:hover {
        color: var(--warning);
        border-color: color-mix(in srgb, var(--warning) 70%, transparent);
    }
}

.nav {
    margin-right: 0;
}

.lost-connection {
    padding: 5px;
    background-color: var(--danger);
    color: var(--primary-text);
    position: fixed;
    width: 100%;
    z-index: 99999;
}

.remote-announcement-dialog {
    border-top: 4px solid var(--primary-strong);

    &.remote-announcement--warning {
        border-top-color: var(--warning);
    }

    &.remote-announcement--critical {
        border-top-color: var(--danger);
    }
}

.remote-announcement-message {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}

.remote-announcement-actions {
    gap: var(--space-2);
    flex-wrap: wrap;
}

.release-news-backdrop {
    position: fixed;
    inset: 0;
    z-index: 99990;
    display: grid;
    place-items: center;
    padding: 20px;
    background: rgba(4, 10, 18, .72);
    backdrop-filter: blur(4px);
}

.release-news-dialog {
    width: min(560px, 100%);
    max-height: min(720px, calc(100vh - 40px));
    overflow-y: auto;
    padding: var(--space-6);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-lg);
    color: var(--text-color);
    background: var(--bg-surface);
    box-shadow: var(--shadow-card);
}

.release-news-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-4);

    h2 {
        margin: 2px 0 0;
        font-size: var(--fs-xl);
    }
}

.release-news-kicker {
    color: var(--primary-strong);
    font-size: var(--fs-xs);
    font-weight: 700;
    letter-spacing: .08em;
    text-transform: uppercase;
}

.release-news-intro {
    margin: var(--space-4) 0;
    color: var(--text-muted);
}

.release-news-list {
    display: grid;
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;

    li {
        display: grid;
        grid-template-columns: 20px minmax(0, 1fr);
        gap: 10px;
        align-items: start;
        line-height: 1.4;

        svg {
            margin-top: 3px;
            color: var(--success);
        }
    }
}

.release-news-actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 22px;
}

// Profile Pic Button with Dropdown
.dropdown-profile-pic {
    user-select: none;

    .nav-link {
        cursor: pointer;
        display: flex;
        gap: 6px;
        align-items: center;
        background-color: var(--bg-raised);
        padding: 0.5rem 0.8rem;

        &:hover {
            background-color: var(--border-color);
        }
    }

    .dropdown-menu {
        transition: all 0.2s;
        padding-left: 0;
        padding-bottom: 0;
        margin-top: 8px !important;
        border-radius: var(--radius-lg);
        overflow: hidden;
        background-color: var(--bg-surface);
        color: var(--text-color);
        border-color: var(--border-color);

        .dropdown-divider {
            margin: 0;
            border-top: 1px solid var(--border-strong);
            background-color: transparent;
        }

        .dropdown-item-text {
            font-size: var(--fs-md);
            padding-bottom: 0.7rem;
        }

        .dropdown-item {
            padding: 0.7rem 1rem;
            color: var(--text-color);

            &.active {
                color: var(--primary-strong);
                background-color: var(--primary-soft) !important;
            }

            &:hover {
                background-color: var(--bg-raised);
            }
        }
    }

    .profile-pic {
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--primary-text);
        background-color: var(--primary-strong);
        width: 24px;
        height: 24px;
        margin-right: 5px;
        border-radius: var(--radius-pill);
        font-weight: bold;
        font-size: var(--fs-xs);
    }
}

.dark {
    header {
        background-color: var(--bg-raised);
        border-bottom-color: var(--bg-raised) !important;

        span {
            color: var(--text-color);
        }
    }
}
</style>
