<template>
    <section class="shadow-box big-padding mb-4" aria-label="Portabase">
        <div class="d-flex flex-wrap gap-3 justify-content-between align-items-center mb-3">
            <h5 class="settings-subheading mb-0"><font-awesome-icon icon="database" class="me-2" />{{ $t('portabase.title') }}</h5>
            <div class="form-check form-switch mb-0">
                <input id="portabase-enabled" v-model="panelOpen" type="checkbox" class="form-check-input" :disabled="busy || !loaded" role="switch" :aria-expanded="panelOpen" aria-controls="portabase-content" @change="toggleEnabled" />
                <label for="portabase-enabled" class="form-check-label">{{ $t('portabase.enable') }}</label>
            </div>
        </div>
        <div v-if="error" class="alert alert-danger" role="alert">{{ $te(error) ? $t(error) : error }}</div>
        <div v-if="message" class="alert alert-success" role="status">{{ message }}</div>
        <div v-if="panelOpen" id="portabase-content">
            <i18n-t keypath="portabase.intro" tag="p" scope="global"><template #portabase><a href="https://github.com/Portabase/portabase" target="_blank" rel="noopener noreferrer">Portabase</a></template></i18n-t>
            <button type="button" class="btn btn-outline-primary mb-3" :aria-expanded="showInstall" @click="showInstall = !showInstall">{{ $t('portabase.installNew') }}</button>
            <div v-if="showInstall" class="border rounded p-3 mb-3">
                <p>{{ $t('portabase.installHelp') }}</p>
                <label for="portabase-install-url" class="form-label">{{ $t('portabase.url') }}</label>
                <input id="portabase-install-url" v-model.trim="installUrl" type="url" class="form-control mb-2" placeholder="http://192.168.1.10:8887">
                <p class="form-text">{{ $t('portabase.installNext') }}</p>
                <button type="button" class="btn btn-primary" :disabled="busy" @click="prepareInstall">{{ $t('portabase.prepareInstall') }}</button>
            </div>
            <p class="form-text">{{ $t('portabase.localInstance') }}</p>
            <fieldset :disabled="busy || !loaded">
                <div class="row g-3">
                    <div class="col-md-6"><label for="portabase-url" class="form-label">{{ $t('portabase.url') }}</label><input id="portabase-url" v-model.trim="config.url" class="form-control" type="url" placeholder="https://portabase.example.com"></div>
                    <div class="col-md-6"><label for="portabase-key" class="form-label">{{ $t('portabase.apiKey') }}</label><input id="portabase-key" v-model="apiKey" class="form-control" type="password" autocomplete="new-password" :placeholder="config.hasApiKey ? $t('portabase.keySaved') : ''"></div>
                    <div class="col-md-6"><label for="portabase-timeout" class="form-label">{{ $t('portabase.timeoutLabel') }}</label><input id="portabase-timeout" v-model.number="config.timeoutSeconds" class="form-control" type="number" min="30" max="3600"></div>
                    <div class="col-md-6"><label class="form-check mt-4"><input v-model="clearApiKey" class="form-check-input" type="checkbox">{{ $t('portabase.clearKey') }}</label></div>
                </div>
                <p class="form-text mt-3">{{ $t('portabase.protectionHelp') }}</p>
                <div v-for="(binding, index) in config.bindings" :key="index" class="row g-2 mb-2">
                    <div class="col-md-4"><select v-model="binding.stack" class="form-select" :aria-label="$t('portabase.stack')"><option value="">{{ $t('portabase.stack') }}</option><option v-if="binding.stack && !stacks.includes(binding.stack)" :value="binding.stack">{{ binding.stack }}</option><option v-for="stack in stacks" :key="stack" :value="stack">{{ stack }}</option></select></div>
                    <div class="col-md-4"><select v-model="binding.databaseId" class="form-select" :aria-label="$t('portabase.database')"><option value="">{{ $t('portabase.database') }}</option><option v-if="binding.databaseId && !databases.some(db => db.id === binding.databaseId)" :value="binding.databaseId">{{ binding.databaseId }}</option><option v-for="db in databases" :key="db.id" :value="db.id">{{ db.name }} ({{ db.dbms }})</option></select></div>
                    <div class="col-md-3"><label class="form-check"><input v-model="binding.beforeUpdate" class="form-check-input" type="checkbox">{{ $t('portabase.beforeUpdate') }}</label></div>
                    <div class="col-md-1"><button class="btn btn-outline-danger" :aria-label="$t('portabase.remove')" @click="config.bindings.splice(index, 1)">×</button></div>
                </div>
                <div class="d-flex flex-wrap gap-2 my-3">
                    <button class="btn btn-outline-secondary" @click="config.bindings.push({ stack: '', databaseId: '', beforeUpdate: false })">{{ $t('portabase.addBinding') }}</button>
                    <button class="btn btn-primary" @click="save">{{ $t('portabase.save') }}</button>
                    <button class="btn btn-outline-primary" :disabled="!savedEnabled" @click="refresh">{{ $t('portabase.refresh') }}</button>
                    <a v-if="savedUrl" class="btn btn-outline-secondary" :href="savedUrl" target="_blank" rel="noopener noreferrer">{{ $t('portabase.open') }}</a>
                </div>
                <p>{{ $t('portabase.restoreHelp') }}</p>
                <div v-if="databases.length" class="table-responsive">
                    <table class="table">
                        <thead><tr><th>{{ $t('portabase.database') }}</th><th>{{ $t('portabase.stack') }}</th><th>{{ $t('portabase.latest') }}</th><th>{{ $t('portabase.lastSuccess') }}</th><th>{{ $t('portabase.actions') }}</th></tr></thead>
                        <tbody>
                            <tr v-for="db in databases" :key="db.id">
                                <td>{{ db.name }} <small>{{ db.dbms }}</small></td>
                                <td>{{ savedBindings.filter(b => b.databaseId === db.id).map(b => b.stack).join(', ') || '—' }}</td>
                                <td>{{ histories[db.id]?.[0] ? $t('portabase.' + histories[db.id][0].status) : $t('portabase.unknown') }}</td>
                                <td>{{ lastSuccess(db.id) }}</td>
                                <td><button class="btn btn-sm btn-outline-primary me-2" @click="run(db.id)">{{ $t('portabase.backupNow') }}</button><a :href="databaseUrl(db)" target="_blank" rel="noopener noreferrer">{{ $t('portabase.open') }}</a></td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </fieldset>
        </div>
    </section>
</template>
<script setup lang="ts">
import { getCurrentInstance, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { portabaseComposeDraft } from "../../../../common/portabase-compose";
import { api } from "./shared";
type Binding = { stack: string;
    databaseId: string;
    beforeUpdate: boolean };
type Database = { id: string;
    name: string;
    dbms: string;
    projectId: string | null };
type Backup = { id: string;
    status: string;
    createdAt: string | null };
const { t } = useI18n();
const router = useRouter();
const root = getCurrentInstance()!.proxy!.$root as unknown as { composeTemplate: string;
    envTemplate: string };
const panelOpen = ref(false);
const showInstall = ref(false);
const installUrl = ref("");
function prepareInstall() {
    error.value = "";
    try {
        // Web Crypto works on LAN HTTP too; no insecure Math.random fallback.
        const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
        const draft = portabaseComposeDraft(installUrl.value, secret(), secret());
        root.composeTemplate = draft.compose;
        root.envTemplate = draft.env;
        router.push("/compose");
    } catch {
        error.value = "portabase.installInvalid";
    }
}
const config = ref({ enabled: false,
    url: "",
    timeoutSeconds: 900,
    hasApiKey: false,
    bindings: [] as Binding[] });
const savedConfiguration = ref<typeof config.value | null>(null);
const apiKey = ref("");
const clearApiKey = ref(false);
const savedUrl = ref("");
const savedEnabled = ref(false);
const savedBindings = ref<Binding[]>([]);
const stacks = ref<string[]>([]);
const databases = ref<Database[]>([]);
const histories = ref<Record<string, Backup[]>>({});
const busy = ref(false);
const loaded = ref(false);
const error = ref("");
const message = ref("");
async function request(method: string, route: string, body?: unknown) {
    const result = await api(method, "/portabase" + route, body);
    if (!result.ok) {
        throw new Error(result.message || "portabase.requestFailed");
    }
    return result.data;
}
async function action(fn: () => Promise<void>) {
    busy.value = true;
    error.value = "";
    message.value = "";
    try {
        await fn();
    } catch (e) {
        error.value = e instanceof Error ? e.message : "portabase.requestFailed";
    } finally {
        busy.value = false;
    }
}
async function loadDatabases() {
    databases.value = await request("GET", "/databases");
    histories.value = {};
    // Sequential requests respect small self-hosted API quotas.
    for (const db of databases.value) {
        histories.value[db.id] = await request("GET", `/databases/${db.id}/backups`);
    }
}
function snapshot() {
    savedConfiguration.value = { ...config.value,
        bindings: config.value.bindings.map(row => ({ ...row })) };
    savedUrl.value = config.value.url;
    savedEnabled.value = config.value.enabled;
    savedBindings.value = structuredClone(config.value.bindings.map(row => ({ ...row })));
}
async function toggleEnabled() {
    // Opening exposes setup without enabling an unconfigured integration.
    if (panelOpen.value || !savedEnabled.value || !savedConfiguration.value) {
        return;
    }
    await action(async () => {
        // Disable the persisted configuration; never save unfinished edits or a draft API key.
        config.value = await request("POST", "/settings", { ...savedConfiguration.value,
            enabled: false });
        apiKey.value = "";
        clearApiKey.value = false;
        snapshot();
        databases.value = [];
        histories.value = {};
        message.value = t("portabase.saved");
    });
    if (savedEnabled.value) {
        panelOpen.value = true;
    }
}
function save() {
    return action(async () => {
        config.value = await request("POST", "/settings", { ...config.value,
            enabled: panelOpen.value,
            apiKey: apiKey.value,
            clearApiKey: clearApiKey.value });
        apiKey.value = "";
        clearApiKey.value = false;
        snapshot();
        databases.value = [];
        histories.value = {};
        message.value = t("portabase.saved");
        if (savedEnabled.value) {
            await loadDatabases();
        }
    });
}
function refresh() {
    return action(loadDatabases);
}
function run(id: string) {
    return action(async () => {
        await request("POST", `/databases/${id}/backups`, { confirmation: "BACKUP" });
        message.value = t("portabase.queued");
        histories.value[id] = await request("GET", `/databases/${id}/backups`);
    });
}
function lastSuccess(id: string) {
    const date = histories.value[id]?.find(row => row.status === "success")?.createdAt;
    return date ? new Date(date).toLocaleString() : t("portabase.unknown");
}
function databaseUrl(db: Database) {
    return db.projectId ? `${savedUrl.value}/dashboard/projects/${db.projectId}/database/${db.id}` : savedUrl.value;
}
onMounted(() => action(async () => {
    config.value = await request("GET", "/settings");
    panelOpen.value = config.value.enabled;
    snapshot();
    stacks.value = await request("GET", "/stacks");
    loaded.value = true;
    if (savedEnabled.value) {
        await loadDatabases();
    }
}));
</script>
