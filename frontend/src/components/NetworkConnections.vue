<template>
    <section class="network-map mt-3 mb-4">
        <header class="d-flex flex-wrap gap-3 align-items-center mb-3">
            <h4 class="h5 me-auto">{{ $t('networkMap.title') }}</h4>
            <label><input v-model="collectionEnabled" type="checkbox" :disabled="!canConfigure" :title="controlsHint" @change="saveSettings" /> {{ $t('networkMap.collect') }}</label>
            <label><input v-model="includeGluetun" type="checkbox" :disabled="!canConfigure" :title="controlsHint" @change="saveSettings" /> {{ $t('networkMap.gluetun') }}</label>
            <button class="btn btn-sm btn-normal" :disabled="busy || saving || !transportOnline" @click="load">{{ $t('refresh') }}</button>
        </header>
        <p class="small text-secondary">{{ $t('networkMap.hint') }}</p>
        <p v-if="!transportOnline" class="alert alert-warning" role="status">{{ $t('networkMap.offline') }}</p>
        <p v-else-if="error" class="alert alert-warning" role="alert">{{ $t('networkMap.unavailable') }}</p>
        <p v-if="transportOnline && stateAvailable && enabled === false" class="alert alert-info">{{ $t(installation ? 'networkMap.disabled' : 'networkMap.installUpgrade') }}</p>
        <p v-else-if="transportOnline && stateAvailable && enabled === true" class="small" :class="collectionEnabled ? 'text-success' : 'text-secondary'">{{ $t(collectionEnabled ? 'networkMap.running' : 'networkMap.stopped') }}<span v-if="collecting"> · {{ $t('networkMap.sampling') }}</span></p>
        <p v-else-if="transportOnline && !error" class="small text-secondary" role="status">{{ $t('networkMap.checking') }}</p>
        <div v-if="transportOnline && stateAvailable && enabled === false && installation" class="mb-3">
            <p v-if="installing" role="status">{{ $t('networkMap.installProgress') }} · {{ $t('networkMap.phase.' + installation.phase) }}</p>
            <p v-if="installation.phase === 'failed'" class="alert alert-warning" role="alert">{{ $t('networkMap.' + installation.reason) }}</p>
            <button v-if="!installConfirm && !installing" class="btn btn-primary" :disabled="!canInstall" @click="installConfirm = true">{{ $t('networkMap.install') }}</button>
            <div v-if="installConfirm && !installing" class="border rounded p-3 mt-2">
                <p>{{ $t('networkMap.installExplanation') }}</p>
                <label class="d-block mb-3"><input v-model="installAccepted" type="checkbox" /> {{ $t('networkMap.installConsent') }}</label>
                <div class="d-flex flex-wrap gap-2">
                    <button class="btn btn-primary" :disabled="!canInstall || !installAccepted" @click="installCollector">{{ $t('networkMap.installConfirm') }}</button>
                    <button class="btn btn-normal" @click="installConfirm = false; installAccepted = false">{{ $t('cancel') }}</button>
                </div>
            </div>
        </div>
        <p v-if="installation?.phase === 'ready' && installation.geoUnavailable" class="text-warning">{{ $t('networkMap.noGeo') }}</p>
        <NetworkConnectionView v-if="showResults && snapshot" :inputs="[{ endpoint, label: instanceLabel, live: current, history: historySnapshot, containers, filterActive }]" />
    </section>
</template>
<script>
import NetworkConnectionView from "./NetworkConnectionView.vue";
export default {
    components: { NetworkConnectionView },
    props: { showResults: { type: Boolean,
        default: true },
    instanceLabel: { type: String,
        default: "" },
    endpoint: { type: String,
        default: "" },
    containers: { type: Array,
        required: true },
    filterActive: Boolean },
    emits: [ "snapshots" ],
    data: () => ({
        current: null,
        historySnapshot: null,
        enabled: null,
        installation: null,
        installConfirm: false,
        installAccepted: false,
        stateAvailable: false,
        lastSettings: { enabled: false,
            includeGluetun: false },
        error: false,
        busy: false,
        saving: false,
        collectionEnabled: false,
        includeGluetun: false,
        collecting: false,
        timer: null,
        generation: 0,
        period: "live" }),
    computed: {
        transportOnline() {
            return this.$root.agentStatusList?.[""] === "online" && this.$root.agentStatusList?.[this.endpoint] === "online";
        },
        installing() {
            return this.installation && ![ "idle", "ready", "failed" ].includes(this.installation.phase);
        },
        canInstall() {
            return this.transportOnline && this.stateAvailable && this.enabled === false && !!this.installation && !this.installing && !this.saving && this.$root.userAccess?.role === "admin";
        },
        canConfigure() {
            return this.transportOnline && this.stateAvailable && this.enabled === true && !this.busy && !this.saving && this.$root.userAccess?.role === "admin";
        },
        controlsHint() {
            if (!this.transportOnline) {
                return this.$t("networkMap.offline");
            }
            if (this.busy || (!this.stateAvailable && !this.error)) {
                return this.$t("networkMap.checking");
            }
            if (!this.stateAvailable) {
                return this.$t("networkMap.unavailable");
            }
            return this.enabled === false ? this.$t("networkMap.disabled") : "";
        },
        snapshot() {
            return this.period === "history" ? this.historySnapshot : this.current;
        },
    },

    watch: {
        transportOnline(online) {
            this.invalidateAvailability();
            if (online) {
                this.load();
            }
        },
        endpoint() {
            this.invalidateAvailability();
            this.current = null;
            this.historySnapshot = null;
            this.load();
        },
        "$root.username"() {
            this.invalidateAvailability();
            this.current = null;
            this.historySnapshot = null;
        },
    },
    mounted() {
        this.load();
        this.timer = setInterval(() => {
            if (!document.hidden && !this.busy && !this.saving) {
                this.load();
            }
        }, 10000);
    },
    beforeUnmount() {
        clearInterval(this.timer);
        this.generation++;
    },
    methods: {
        publishSnapshots(value) {
            this.$emit("snapshots", value);
        },
        invalidateAvailability() {
            this.generation++;
            this.publishSnapshots(null);
            this.stateAvailable = false;
            this.enabled = null;
            this.installation = null;
            this.installConfirm = false;
            this.installAccepted = false;
            this.busy = false;
            this.saving = false;
        },
        request(event, options = {}) {
            return new Promise(resolve => {
                const timeout = setTimeout(() => resolve({ ok: false }), 35000);
                this.$root.emitAgent(this.endpoint, event, options, result => {
                    clearTimeout(timeout);
                    resolve(result || { ok: false });
                });
            });
        },
        apply(result) {
            this.stateAvailable = result.ok === true;
            this.error = !result.ok || !!result.lastError;
            if (!result.ok) {
                this.publishSnapshots(null);
                return;
            }
            this.installation = result.installation || null;
            this.lastSettings = { ...result.settings };
            this.enabled = result.enabled;
            this.collectionEnabled = result.settings.enabled;
            this.includeGluetun = result.settings.includeGluetun;
            this.collecting = result.collecting;
            if (result.snapshot) {
                this.current = result.snapshot;
            }
            if (result.historySnapshot) {
                this.historySnapshot = result.historySnapshot;
            }
            this.publishSnapshots(result.lastError ? null : { live: this.current,
                history: this.historySnapshot });
        },
        async installCollector() {
            if (!this.canInstall || !this.installAccepted) {
                return;
            }
            this.saving = true;
            const generation = ++this.generation;
            try {
                const result = await this.request("topology:connections:install", { confirmed: true });
                if (generation === this.generation) {
                    this.installation = result.ok ? result.installation : { phase: "failed",
                        reason: "installFailed" };
                    this.installConfirm = false;
                    this.installAccepted = false;
                }
            } catch {
                if (generation === this.generation) {
                    this.installation = { phase: "failed",
                        reason: "installFailed" };
                }
            } finally {
                if (generation === this.generation) {
                    this.saving = false;
                    this.busy = false;
                }
            }
        },
        async saveSettings() {
            if (!this.canConfigure) {
                this.collectionEnabled = this.lastSettings.enabled;
                this.includeGluetun = this.lastSettings.includeGluetun;
                return;
            }
            this.saving = true;
            const generation = ++this.generation;
            try {
                const result = await this.request("topology:connections:settings", { enabled: this.collectionEnabled,
                    includeGluetun: this.includeGluetun });
                if (generation === this.generation) {
                    this.apply(result);
                    if (!result.ok) {
                        this.collectionEnabled = this.lastSettings.enabled;
                        this.includeGluetun = this.lastSettings.includeGluetun;
                    }
                }
            } catch {
                if (generation === this.generation) {
                    this.stateAvailable = false;
                    this.publishSnapshots(null);
                    this.error = true;
                    this.collectionEnabled = this.lastSettings.enabled;
                    this.includeGluetun = this.lastSettings.includeGluetun;
                }
            } finally {
                if (generation === this.generation) {
                    this.saving = false;
                    this.busy = false;
                }
            }
        },
        async load() {
            if (!this.transportOnline || this.$root.userAccess?.role !== "admin") {
                this.invalidateAvailability();
                return;
            }
            const generation = ++this.generation;
            this.busy = true;
            try {
                const result = await this.request("topology:connections");
                if (generation === this.generation) {
                    this.apply(result);
                }
            } catch {
                if (generation === this.generation) {
                    this.stateAvailable = false;
                    this.publishSnapshots(null);
                    this.error = true;
                }
            } finally {
                if (generation === this.generation) {
                    this.busy = false;
                }
            }
        },
    },
};
</script>
<style scoped>
.network-map { border: 1px solid var(--border-strong); border-radius: 12px; padding: 1rem; color: var(--text-color); }
</style>
