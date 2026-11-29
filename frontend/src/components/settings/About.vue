<template>
    <div class="d-flex justify-content-center align-items-center">
        <div class="logo d-flex flex-column justify-content-center align-items-center">
            <img class="my-4" width="200" height="200" src="/icon.svg" alt="" />
            <div class="fs-4 fw-bold">Dockge-Enhanced</div>

            <div class="my-3 update-link">
                <a href="https://github.com/Aerya/Dockge-Enhanced" target="_blank" rel="noopener">{{ $t("about.enhancedSource") }}</a>
                <span class="mx-2">·</span>
                <a href="https://github.com/louislam/dockge/releases" target="_blank" rel="noopener">{{ $t("about.upstreamSource") }}</a>
            </div>

            <div class="mt-1">
                <div class="form-check">
                    <label><input v-model="settings.checkUpdate" type="checkbox" @change="saveSettings()" /> {{ $t("Show update if available") }}</label>
                </div>

                <div class="form-check">
                    <label><input v-model="settings.checkBeta" type="checkbox" :disabled="!settings.checkUpdate" @change="saveSettings()" /> {{ $t("Also check beta release") }}</label>
                </div>
            </div>
        </div>
    </div>
</template>

<script>
export default {
    computed: {
        settings() {
            return this.$parent.$parent.$parent.settings;
        },
        saveSettings() {
            return this.$parent.$parent.$parent.saveSettings;
        },
        settingsLoaded() {
            return this.$parent.$parent.$parent.settingsLoaded;
        },
    },

    watch: {

    }
};
</script>

<style lang="scss" scoped>
.logo {
    margin: 4em 1em;
}

.update-link {
    font-size: var(--fs-sm);
}

.frontend-version {
    font-size: var(--fs-md);
    color: var(--text-muted);
}

</style>
