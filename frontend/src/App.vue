<template>
    <ScopedWorkspace v-if="$root.loggedIn && $root.userAccess?.role === 'restricted'" />
    <router-view v-else />
</template>

<script>
import ScopedWorkspace from "./pages/ScopedWorkspace.vue";
export default {
    components: { ScopedWorkspace },
    computed: {
        browserTitle() {
            const key = this.$route.meta.title;
            const page = typeof key === "string" ? this.$t(key) : "";
            const instance = this.$root.agentList?.[""]?.displayName?.trim() || location.host;
            const name = this.$root.info.branding?.name || "Dockge-Enhanced";
            return [ page, instance, name ].filter(Boolean).join(" · ");
        },
    },
    watch: {
        browserTitle: {
            immediate: true,
            handler(value) {
                document.title = value;
            },
        },
        "$root.info.branding.icon": {
            immediate: true,
            handler(icon) {
                const link = document.getElementById("app-favicon");
                if (link) {
                    link.type = icon ? "image/png" : "image/svg+xml";
                    link.href = icon || "/icon.svg";
                }
            },
        },
    },
};
</script>
