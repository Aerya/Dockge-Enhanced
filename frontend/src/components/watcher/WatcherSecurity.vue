<template>
    <div class="security-center">
        <nav class="tool-nav" :aria-label="$t('watcher.tab.security')">
            <router-link v-for="name in panels" :key="name" :to="'/watcher/security/' + name" :class="{selected: panel === name}">
                <strong>{{ engines[name] }}</strong>
                <small>{{ msg(name) }}</small>
            </router-link>
        </nav>

        <WatcherTrivyTab v-if="panel === 'trivy'" v-model:trivy-settings="trivySettings" @toast="(text, ok) => emit('toast', text, ok)" />
        <template v-else>
            <div v-if="error" class="alert alert-warning" role="alert">
                {{ msg('failure') }} <button class="btn btn-sm btn-normal" @click="load(true)">{{ msg('refresh') }}</button>
            </div>
            <template v-if="data">
                <section v-if="panel === 'falco'">
                    <div class="heading">
                        <h3>Falco <span class="badge" :class="state.state==='on'?'bg-success':'bg-secondary'">{{ msg(state.state) }}</span></h3>
                        <button class="btn" :class="state.managed?'btn-outline-danger':'btn-primary'" :disabled="busy || state.state==='starting' || !state.managed && (!!state.reason || !data.authenticated)" @click="toggleFalco">
                            {{ msg(state.managed?'stop':'enable') }}
                        </button>
                    </div>
                    <p class="form-text">{{ msg('probeInfo') }}</p>
                    <p v-if="state.reason" class="alert alert-warning">
                        {{ msg(state.reason) }}
                        <button v-if="data.authenticated && ['unavailable', 'btf'].includes(state.reason)" class="btn btn-sm btn-normal" :disabled="busy" @click="act('probe',{})">{{ msg('refresh') }}</button>
                    </p>
                    <p v-else-if="!data.authenticated" class="alert alert-warning">{{ msg('auth') }}</p>
                    <p v-else-if="state.state==='error'" class="alert alert-warning">{{ msg('probeFailed') }}</p>
                    <p v-if="!state.events.length" class="empty">{{ msg('noEvents') }}</p>
                    <div v-else class="table-responsive">
                        <table class="table table-sm">
                            <thead><tr><th>{{ msg('time') }}</th><th>{{ msg('rule') }}</th><th>{{ msg('container') }}</th><th>{{ msg('process') }}</th><th>IP</th></tr></thead>
                            <tbody>
                                <tr v-for="event in state.events" :key="event.time">
                                    <td>{{ date(event.time) }}</td>
                                    <td><span :class="event.priority==='Critical'?'text-danger':'text-warning'">{{ msg(event.rule) }}</span></td>
                                    <td><code>{{ event.container }}</code></td>
                                    <td>{{ event.parent }} → {{ event.process }}</td>
                                    <td>{{ event.remote }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </section>
                <section v-else>
                    <div class="heading">
                        <h3>{{ msg(panel) }}</h3>
                        <small v-if="data.last">{{ msg('last') }} {{ date(data.last) }}</small>
                    </div>
                    <p class="form-text">{{ msg(panel==='integrity'?'integrityInfo':'malInfo') }}</p>
                    <div class="controls">
                        <select v-model="selected" class="form-select" :aria-label="msg('all')">
                            <option value="">{{ msg('all') }}</option>
                            <option v-for="image in images" :key="image.key" :value="image.key">{{ image.stack }} / {{ image.image }} ({{ short(image.id) }})</option>
                        </select>
                        <button class="btn btn-primary" :disabled="busy || !!data.active || !images.length" @click="act('scan',{key:selected || undefined})">{{ msg('scan') }}</button>
                        <button class="btn btn-normal" :disabled="busy" @click="load(true)">{{ msg('refresh') }}</button>
                    </div>
                    <p v-if="data.active" class="mt-3" role="status"><span class="spinner-border spinner-border-sm" /> {{ data.active.index }}/{{ data.active.count }} {{ data.active.image }}</p>
                    <p v-if="data.failed" class="alert alert-warning mt-3">{{ msg('scheduledFailure') }}</p>
                </section>
                <form class="policy" @submit.prevent="act('settings',{policy: panel==='falco' ? {...data.policy,notify:policy.notify} : policy})">
                    <div v-if="panel!=='falco'">
                        <label class="form-check">
                            <input v-model="policy.guard" class="form-check-input" type="checkbox">
                            <strong>{{ msg('guard') }}</strong>
                        </label>
                        <p class="form-text">{{ msg('guardInfo') }}</p>
                    </div>
                    <div class="controls">
                        <label v-if="panel!=='falco'">{{ msg('schedule') }}
                            <select v-model.number="policy.interval" class="form-select form-select-sm">
                                <option :value="0">{{ msg('off') }}</option>
                                <option v-for="n in [12,24,72,168]" :key="n" :value="n">{{ n }} h</option>
                            </select>
                        </label>
                        <label class="form-check mb-0"><input v-model="policy.notify" class="form-check-input" type="checkbox">{{ msg('notify') }}</label>
                        <button class="btn btn-normal ms-auto" :disabled="busy || !!data.active">{{ msg('save') }}</button>
                    </div>
                </form>

                <template v-if="panel!=='falco'">
                    <details v-if="data.scopes.length" class="mb-3">
                        <summary>{{ msg('scopes') }} ({{ data.scopes.length }})</summary>
                        <div v-for="scope in data.scopes" :key="scope.key" class="heading entry">
                            <div>
                                <strong>{{ scope.stack }} / {{ scope.image }}</strong>
                                <div><code>{{ scope.trusted }}</code> {{ scope.rules.join(', ') }}</div>
                            </div>
                            <button class="btn btn-sm btn-outline-danger" :disabled="busy || !!data.active" @click="decision('reset',scope)">{{ msg('reset') }}</button>
                        </div>
                    </details>
                    <div class="heading">
                        <h4>{{ msg('history') }}</h4>
                        <input v-model="filter" type="search" class="form-control form-control-sm search" :placeholder="msg('filter')" :aria-label="msg('filter')">
                    </div>
                    <p v-if="!history.length" class="empty">{{ msg('empty') }}</p>
                    <details v-for="entry in history" :key="entry.key" class="entry">
                        <summary>
                            <span class="badge me-2" :class="!entry.result ? 'bg-danger' : entry.result.review ? 'bg-warning text-dark' : 'bg-success'">
                                {{ msg(!entry.result?'incomplete':entry.result.review?'review':'clear') }}
                            </span>
                            <strong>{{ entry.stack }}</strong> / {{ entry.image }}
                            <small>{{ date(entry.time) }} · {{ msg(entry.origin) }}</small>
                        </summary>
                        <div class="event-body">
                            <code>{{ entry.id }}</code>
                            <template v-if="entry.result">
                                <p class="form-text">{{ entry.result.platform }} · {{ msg('tracked') }} ({{ entry.result.fileCount }})</p>
                                <template v-if="panel==='integrity'">
                                    <template v-if="entry.result.diff">
                                        <p>{{ msg('baseline') }} <code>{{ entry.result.reference }}</code></p>
                                        <strong v-if="entry.result.diff.rootChanged" class="text-danger">{{ msg('root') }}</strong>
                                        <p>{{ msg('config') }} {{ entry.result.diff.config.join(', ') || '0' }}</p>
                                        <p>{{ msg('files') }} {{ entry.result.diff.count }}</p>
                                        <div v-for="f in entry.result.diff.files" :key="f.path" class="finding">
                                            <span :class="{'text-warning':f.sensitive}">{{ msg(f.action) }}</span> <code>{{ f.path }}</code>
                                        </div>
                                    </template>
                                    <p v-else>{{ msg('noRef') }}</p>
                                </template>
                                <template v-else>
                                    <p>{{ msg('signals') }} {{ entry.result.total }}</p>
                                    <div v-for="f in entry.result.findings" :key="f.path+f.rule+f.sha" class="finding">
                                        <strong :class="f.risk==='CRITICAL'?'text-danger':'text-warning'">{{ f.risk }}</strong>
                                        <code>{{ f.path }}</code> {{ f.rule }}
                                        <small v-if="f.ignored || f.known">{{ msg(f.ignored?'ignored':'known') }}</small>
                                        <button v-else class="btn btn-sm btn-normal" :disabled="busy || !!data.active" @click="decision('except',entry,f.rule)">{{ msg('except') }}</button>
                                    </div>
                                    <div v-for="rule in entry.result.moreRules" :key="rule" class="finding">
                                        <span>{{ msg('rule') }}</span><code>{{ rule }}</code>
                                        <button class="btn btn-sm btn-normal" :disabled="busy || !!data.active" @click="decision('except',entry,rule)">{{ msg('except') }}</button>
                                    </div>
                                </template>
                                <div class="controls mt-3">
                                    <router-link :to="'/watcher/security/'+(panel==='integrity'?'malcontent':'integrity')">{{ panel==='integrity'?'Malcontent':'Regctl' }}</router-link>
                                    <button class="btn btn-sm btn-outline-primary ms-auto" :disabled="busy || !!data.active" @click="decision('trust',entry)">{{ msg('trust') }}</button>
                                </div>
                            </template>
                            <p v-else><strong>{{ entry.failure }}</strong> {{ msg('incompleteHelp') }}</p>
                        </div>
                    </details>
                </template>
            </template>
        </template>
    </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useI18n } from "vue-i18n/dist/vue-i18n.esm-browser.prod.js";
import WatcherTrivyTab from "./WatcherTrivyTab.vue";
import { watcherApi, type TrivySettings } from "./shared";
import type { SecurityManager } from "../../../../backend/security/manager";
import type { FalcoSensor } from "../../../../backend/security/falco";

const trivySettings = defineModel<TrivySettings>("trivySettings", { required: true });
const emit = defineEmits<{ (e:"toast", msg:string, ok?:boolean):void }>();
const { t, locale } = useI18n();
const msg = (key:string) => t("securityCenter." + key);
const route = useRoute();
const engines = { trivy: "Trivy",
    malcontent: "Malcontent",
    integrity: "Regctl",
    falco: "Falco" };
const panels = Object.keys(engines) as (keyof typeof engines)[];
const panel = computed(() => String(route.params.panel || "trivy"));
type Status = ReturnType<SecurityManager["status"]> & { falco: ReturnType<FalcoSensor["status"]>;
    authenticated: boolean };
const data = ref<Status>();
const images = ref<{ stack: string;
    image: string;
    key: string;
    id: string }[]>([]);
const selected = ref("");
const filter = ref("");
const policy = ref({ guard: false,
    interval: 0,
    notify: false });
const state = computed(() => data.value!.falco);
const history = computed(() => data.value?.history.filter(e => (e.stack + " " + e.image + " " + e.id).toLowerCase().includes(filter.value.toLowerCase())) ?? []);
const date = (v:string) => new Date(v).toLocaleString(locale.value);
const short = (v:string) => v.slice(7, 19);
const busy = ref(false);
const error = ref(false);
let request = 0;
let timer:ReturnType<typeof setInterval>;
async function load(refresh = false, sync = false) {
    if (panel.value === "trivy") {
        return;
    }
    const seq = ++request;
    try {
        const [ result, list ] = await Promise.all([ watcherApi("GET", "/security"), refresh && panel.value !== "falco" ? watcherApi("GET", "/security/images") : undefined ]);
        if (seq !== request) {
            return;
        }
        if (!result.ok || list && !list.ok) {
            throw new Error();
        }
        if (!data.value || sync) {
            policy.value = { ...result.data.policy };
        }
        data.value = result.data;
        if (list) {
            images.value = list.data;
            if (!images.value.some(c => c.key === selected.value)) {
                selected.value = "";
            }
        }
        error.value = false;
    } catch {
        if (seq === request) {
            error.value = true;
        }
    }
}
async function act(action:string, body:Record<string, unknown>) {
    if (busy.value) {
        return;
    }
    busy.value = true;
    try {
        const res = await watcherApi("POST", "/security/" + action, { ...body,
            confirmed: true });
        if (!res.ok || action !== "probe") {
            emit("toast", msg(res.ok ? (action === "scan" ? "started" : "saved") : "failure"), res.ok);
        }
    } catch {
        emit("toast", msg("failure"), false);
    } finally {
        await load(false, action === "settings");
        busy.value = false;
    }
}
function toggleFalco() {
    const enabled = !state.value.managed;
    if (window.confirm(msg(enabled ? "confirmFalco" : "stop") + "?")) {
        void act("falco", { enabled });
    }
}
function decision(action:string, entry:{ key: string;
    stack: string;
    image: string;
    id?: string }, rule?:string) {
    if (window.confirm(msg(action + "Warning") + "\n" + entry.stack + " / " + entry.image + "\n" + (rule || entry.id || ""))) {
        void act(action, { key: entry.key,
            rule });
    }
}
onMounted(() => {
    void load(true);
    let tick = 0;
    timer = setInterval(() => {
        if (!busy.value && !document.hidden && (panel.value === "falco" || data.value?.active || ++tick % 5 === 0)) {
            void load();
        }
    }, 4000);
});
watch(panel, () => void load(true, true));
onUnmounted(() => clearInterval(timer));
</script>

<style scoped>
.security-center { overflow-wrap: anywhere; }
.tool-nav { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:.65rem; margin-bottom:1.55rem; }
.tool-nav a { display:flex; flex-direction:column; gap:.2rem; padding:.85rem 1rem; border:1px solid rgba(128,142,163,.38); border-radius:.7rem; color:inherit; text-decoration:none; }
.tool-nav a:hover,.tool-nav .selected { border-color:var(--bs-primary,#5cbb90); background:rgba(90,168,153,.1); }
.tool-nav .selected { box-shadow:inset 0 -3px var(--bs-primary,#5cbb90); }
.tool-nav small, summary small { opacity:.78; }
.heading,.controls,.finding { display:flex; flex-wrap:wrap; gap:.75rem; align-items:center; }
.heading { justify-content:space-between; }
.controls > select { flex: 1 1 15rem; min-width:0; }
.policy,.event-body { padding:1rem; border-radius:.7rem; background:rgba(131,144,157,.09); margin:1rem 0; }
.entry,.finding { border-top:1px solid rgba(128,142,163,.24); padding:.75rem 0; }
summary { cursor:pointer; padding:.25rem 0; }
summary small { display:block; margin:.5rem 0 0 1.2rem; }
.empty { padding:1.5rem .75rem; text-align:center; }
.search { max-width:18rem; }
code { white-space:normal; word-break:break-all; }
@media(max-width:700px){ .tool-nav {grid-template-columns:repeat(2,minmax(0,1fr));} .tool-nav a {padding:.6rem;} }
</style>
