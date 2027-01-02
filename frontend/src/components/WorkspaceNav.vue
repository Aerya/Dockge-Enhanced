<template>
    <div class="workspace-nav dropdown">
        <button
            type="button" class="workspace-menu-toggle" data-bs-toggle="dropdown"
            aria-expanded="false" :aria-label="$t('views.menu')" :title="$t('views.menu')"
        >
            <font-awesome-icon icon="bars" />
            <span v-if="!$root.isMobile" class="account-initial">{{ $root.usernameFirstChar }}</span>
        </button>
        <nav class="dropdown-menu dropdown-menu-end" :aria-label="$t('views.menu')">
            <router-link v-if="!$root.info.hubOnly" to="/?view=instances" class="dropdown-item" :class="{ current: $route.path === '/' && $route.query.view === 'instances' }">
                <font-awesome-icon icon="server" />{{ $t("linkedInstances.title") }}
            </router-link>
            <router-link to="/watcher" class="dropdown-item" :class="{ current: $route.path.startsWith('/watcher') }">
                <font-awesome-icon icon="bolt" />{{ $t("watcher.title") }}
            </router-link>

            <hr v-if="links.length" class="dropdown-divider">
            <router-link v-for="item in links" :key="item.id" class="dropdown-item" :to="item.to" :class="{ current: $route.path === item.to || $route.path.startsWith(item.to + '/') }">
                <font-awesome-icon :icon="item.icon" />{{ $t(item.label) }}
            </router-link>

            <hr class="dropdown-divider">
            <router-link to="/settings/appearance" class="dropdown-item" :class="{ current: $route.path === '/settings/appearance' }">
                <font-awesome-icon icon="swatchbook" />{{ $t("Appearance") }}
            </router-link>
            <router-link to="/settings/general" class="dropdown-item" :class="{ current: $route.path.startsWith('/settings') && $route.path !== '/settings/appearance' }">
                <font-awesome-icon icon="cog" />{{ $t("Settings") }}
            </router-link>
            <button type="button" class="dropdown-item" @click="$emit('scan')">
                <font-awesome-icon icon="arrows-rotate" />{{ $t("scanFolder") }}
            </button>
            <hr class="dropdown-divider">
            <RepositoryLinks v-if="$root.isMobile" class="p-2" />
            <div class="menu-account">
                <span :title="$root.username">{{ $root.username ?? $t('signedInDispDisabled') }}</span>
                <button type="button" class="dropdown-item" :title="$t('Logout')" :aria-label="$t('Logout')" @click="$root.logout">
                    <font-awesome-icon icon="sign-out-alt" />
                </button>
            </div>
        </nav>
    </div>
</template>

<script>
import RepositoryLinks from "./RepositoryLinks.vue";
import { NAVIGATION_ITEMS } from "../../../common/ui-preferences";

const routes = {
    services: [ "/service-links", "link" ],
    apps: [ "/apps", "boxes-stacked" ],
    topology: [ "/topology", "diagram-project" ],
    console: [ "/console", "terminal" ],
    external: [ "/external-stacks", "folder-open" ],
    files: [ "/files", "folder" ],
};
export default {
    components: { RepositoryLinks },
    emits: [ "scan" ],
    computed: {
        links() {
            const role = this.$root.userAccess?.role;
            return NAVIGATION_ITEMS
                .filter(({ id }) => routes[id] && this.$root.navigationVisible(id))
                .filter(({ id }) => {
                    if (id === "apps") {
                        return role === "admin";
                    }
                    return role !== "restricted" || id === "external" || id === "files";
                })
                .map(({ id, label }) => ({ id,
                    label,
                    to: routes[id][0],
                    icon: routes[id][1] }));
        },
    },
};
</script>
