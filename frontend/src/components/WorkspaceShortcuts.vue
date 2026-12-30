<template>
    <nav class="workspace-shortcuts" :aria-label="$t('home')">
        <router-link to="/" :class="{ current: $route.name === 'DashboardHome' && !$route.query.view }" @click="backToTop">
            <font-awesome-icon icon="home" />{{ $t("home") }}
        </router-link>
        <button
            type="button" aria-controls="workspace-stacks" :aria-expanded="$root.stackPanelOpen"
            :class="{ current: $root.stackPanelOpen }" @click="$root.stackPanelOpen = !$root.stackPanelOpen"
        >
            <font-awesome-icon icon="layer-group" />{{ $t("home.overview.stacks") }}
            <font-awesome-icon :icon="$root.stackPanelOpen ? 'chevron-up' : 'chevron-down'" />
        </button>
    </nav>
</template>

<script>
export default {
    methods: {
        backToTop(event) {
            if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
                window.scrollTo(0, 0);
            }
        },
    },
};
</script>
