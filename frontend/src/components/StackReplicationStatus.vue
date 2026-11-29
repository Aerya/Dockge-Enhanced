<template>
    <div v-if="sourceEndpoint" class="small text-muted mb-2">{{ $t("stackReplication.ownerHint") }}</div>
    <div v-if="sourcePolicy" class="stack-replication-status shadow-box mb-3">
        <div class="replication-header">
            <strong><font-awesome-icon icon="database" class="me-1" />{{ $t("stackReplication.sourceManaged") }}</strong>
            <span class="badge" :class="sourceStatusClass">{{ $t(`stackReplication.status.${sourcePolicy.status}`) }}</span>
        </div>
        <div class="small mt-2">{{ $t("stackReplication.target") }}: {{ sourcePolicy.targetName }} · {{ $t("stackReplication.lastSuccess") }}: {{ sourcePolicy.lastSuccessAt ? relative(sourcePolicy.lastSuccessAt) : "—" }}</div>
    </div>
    <div v-else-if="sourceEndpoint && sourceReachable === false" class="small text-muted mb-2">{{ $t("stackReplication.sourceUnavailable") }}</div>
    <div v-if="policy" class="stack-replication-status shadow-box mb-3">
        <div v-if="sourceEndpoint" class="small text-muted mb-2">{{ $t("stackReplication.legacyOwner") }}</div>
        <div class="replication-header">
            <div>
                <font-awesome-icon icon="database" class="me-1" />
                <strong>{{ $t("stackReplication.heading") }}</strong>
                <span class="badge ms-2" :class="statusClass">{{ $t(`stackReplication.status.${policy.status}`) }}</span>
            </div>
            <div class="d-flex gap-2">
                <button class="btn btn-sm btn-normal" :disabled="busy || policy.status === 'active'" :title="$t('stackReplication.edit')" @click="$emit('edit', policy)">
                    <font-awesome-icon icon="pen" />
                </button>
                <button class="btn btn-sm btn-primary" :disabled="busy || policy.status === 'active'" @click="runNow">
                    <span v-if="busyAction === 'run'" class="spinner-border spinner-border-sm me-1" />
                    <font-awesome-icon v-else icon="sync-alt" class="me-1" />{{ $t("stackReplication.runNow") }}
                </button>
                <button class="btn btn-sm btn-warning" :disabled="busy || !policy.lastSuccessAt || policy.status === 'active'" @click="activate">
                    <span v-if="busyAction === 'activate'" class="spinner-border spinner-border-sm me-1" />
                    <font-awesome-icon v-else icon="rocket" class="me-1" />{{ $t("stackReplication.activate") }}
                </button>
                <button class="btn btn-sm btn-normal" :disabled="busy || !policy.lastSuccessAt || policy.status === 'active'" @click="testRecovery">
                    <span v-if="busyAction === 'test'" class="spinner-border spinner-border-sm me-1" />
                    <font-awesome-icon v-else icon="vial" class="me-1" />{{ $t("stackReplication.testRecovery") }}
                </button>
                <button class="btn btn-sm btn-outline-danger" :disabled="busy" :title="$t('stackReplication.remove')" @click="remove">
                    <font-awesome-icon icon="trash" />
                </button>
            </div>
        </div>
        <div class="replication-grid mt-2">
            <div><span>{{ $t("stackReplication.target") }}</span><strong>{{ endpointName(policy.targetEndpoint) }} / {{ policy.targetName }}</strong></div>
            <div><span>{{ $t("stackReplication.frequency") }}</span><strong>{{ intervalLabel(policy.intervalMinutes) }}</strong></div>
            <div><span>{{ $t("stackReplication.storageMode") }}</span><strong>{{ $t(`stackReplication.storageMode.${policy.storageMode || 'restored'}`) }}</strong></div>
            <div><span>{{ $t("stackReplication.retention") }}</span><strong>{{ policy.snapshotHistory?.length || 0 }} / {{ policy.retentionCount || 3 }}</strong></div>
            <div><span>{{ $t("stackReplication.lastSuccess") }}</span><strong>{{ policy.lastSuccessAt ? relative(policy.lastSuccessAt) : "—" }}</strong></div>
            <div><span>{{ $t("stackReplication.nextRun") }}</span><strong>{{ nextRun }}</strong></div>
            <div><span>{{ $t("stackReplication.duration") }}</span><strong>{{ duration }}</strong></div>
            <div><span>{{ $t("stackReplication.snapshot") }}</span><strong><code>{{ policy.lastSnapshotId?.slice(0, 12) || "—" }}</code></strong></div>
            <div><span>{{ $t("stackReplication.transferredData") }}</span><strong>{{ formatBytes(policy.lastTransferredBytes) }}</strong></div>
            <div><span>{{ $t("stackReplication.lastHealthcheck") }}</span><strong>{{ policy.lastHealthcheckAt ? `${relative(policy.lastHealthcheckAt)} · ${$t(`stackReplication.health.${policy.lastHealthcheckStatus || 'passed'}`)}` : "—" }}</strong></div>
            <div><span>{{ $t("stackReplication.lastRestoreTest") }}</span><strong>{{ policy.lastRestoreTestAt ? relative(policy.lastRestoreTestAt) : "—" }}</strong></div>
            <div><span>{{ $t("stackReplication.restoreTestReport") }}</span><strong>{{ restoreReport }}</strong></div>
        </div>
        <div v-if="restoreTestStale" class="alert alert-warning py-2 mt-3 mb-0">{{ $t("stackReplication.restoreTestStale") }}</div>
        <div v-if="policy.driftReason" class="alert alert-danger py-2 mt-3 mb-0">{{ $t("stackReplication.driftSuspended") }}: {{ policy.driftReason }}</div>
        <div v-if="policy.error" class="alert py-2 mt-3 mb-0" :class="policy.status === 'waiting-compatibility' ? 'alert-warning' : 'alert-danger'">{{ serverMessage(policy.error) }}</div>
        <div v-if="policy.lastRestoreTestError" class="alert alert-danger py-2 mt-3 mb-0">{{ policy.lastRestoreTestError }}</div>
        <div v-else-if="policy.lastRestoreTestWarnings?.length" class="alert alert-warning py-2 mt-3 mb-0">{{ policy.lastRestoreTestWarnings.join(" · ") }}</div>
        <div v-else-if="policy.cleanupWarning" class="alert alert-warning py-2 mt-3 mb-0">{{ policy.cleanupWarning }}</div>
        <div v-if="operationError" class="alert alert-danger py-2 mt-3 mb-0">{{ operationError }}</div>
    </div>
</template>

<script>
import { localizeApiMessage as serverMessage } from "../server-message-browser";
export default {
    props: {
        sourceEndpoint: { type: String,
            default: "" },
        sourceStackName: { type: String,
            required: true },
    },
    emits: [ "edit" ],
    data() {
        return { policy: null,
            sourcePolicy: null,
            sourceReachable: null,
            sourceRequestId: 0,
            sourceTimeout: null,
            timer: null,
            now: Date.now(),
            busyAction: "",
            operationError: "" };
    },
    computed: {
        busy() {
            return Boolean(this.busyAction) || this.policy?.status === "running";
        },
        statusClass() {
            return { ready: "bg-success",
                running: "bg-primary",
                error: "bg-danger",
                active: "bg-warning text-dark",
                "waiting-compatibility": "bg-warning text-dark",
                idle: "bg-secondary" }[this.policy?.status] || "bg-secondary";
        },
        sourceStatusClass() {
            return { ready: "bg-success",
                running: "bg-primary",
                error: "bg-danger",
                active: "bg-warning text-dark",
                "waiting-compatibility": "bg-warning text-dark",
                idle: "bg-secondary" }[this.sourcePolicy?.status] || "bg-secondary";
        },
        nextRun() {
            if (!this.policy?.enabled || this.policy.status === "active") return "—";
            if (this.policy.status === "waiting-compatibility" && this.policy.lastRunAt) {
                return this.relative(new Date(this.policy.lastRunAt).getTime() + Math.min(10, this.policy.intervalMinutes) * 60_000);
            }
            if (!this.policy.lastSuccessAt) return "—";
            return this.relative(new Date(this.policy.lastSuccessAt).getTime() + this.policy.intervalMinutes * 60_000);
        },
        duration() {
            const ms = this.policy?.lastDurationMs;
            if (!Number.isFinite(ms)) {
                return "—";
            }
            const seconds = Math.round(ms / 1000);
            return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
        },
        restoreTestStale() {
            if (!this.policy?.restoreTestEnabled || this.policy.status === "active") {
                return false;
            }
            if (!this.policy.lastRestoreTestAt) {
                return Boolean(this.policy.lastSuccessAt);
            }
            return this.now - new Date(this.policy.lastRestoreTestAt).getTime() > (this.policy.restoreTestIntervalHours || 168) * 2 * 3_600_000;
        },
        restoreReport() {
            if (!Number.isFinite(this.policy?.lastRestoreTestBytes)) {
                return "—";
            }
            const size = new Intl.NumberFormat(undefined, { style: "unit",
                unit: "megabyte",
                maximumFractionDigits: 1 }).format(this.policy.lastRestoreTestBytes / 1_000_000);
            const started = this.policy.lastRestoreTestContainersStarted ? `, ${this.$t("stackReplication.servicesValidated")}` : "";
            return `${this.policy.lastRestoreTestFiles || 0} ${this.$t("stackReplication.files")}, ${this.policy.lastRestoreTestMounts || 0} ${this.$t("stackReplication.mounts")}, ${size}${started}`;
        },
    },
    mounted() {
        this.load();
        this.timer = window.setInterval(() => {
            this.now = Date.now();
            this.load();
        }, 10000);
    },
    beforeUnmount() {
        window.clearInterval(this.timer);
        window.clearTimeout(this.sourceTimeout);
        this.sourceRequestId++;
    },
    methods: {
        serverMessage,
        load() {
            this.$root.getSocket().emit("listStackReplications", this.sourceEndpoint, this.sourceStackName, response => {
                if (response?.ok) {
                    this.policy = response.data[0] || null;
                }
            });
            if (this.sourceEndpoint) {
                window.clearTimeout(this.sourceTimeout);
                const requestId = ++this.sourceRequestId;
                this.sourceTimeout = window.setTimeout(() => {
                    if (requestId === this.sourceRequestId) {
                        this.sourceReachable = false;
                        this.sourcePolicy = null;
                    }
                }, 8000);
                this.$root.emitAgent(this.sourceEndpoint, "listSourceStackReplications", this.sourceStackName, response => {
                    if (requestId !== this.sourceRequestId) {
                        return;
                    }
                    window.clearTimeout(this.sourceTimeout);
                    this.sourceReachable = Boolean(response?.ok);
                    this.sourcePolicy = response?.ok ? response.data[0] || null : null;
                });
            }
        },
        endpointName(endpoint) {
            return this.$root.endpointDisplayFunction(endpoint);
        },
        intervalLabel(minutes) {
            return this.$t(`stackReplication.interval.${minutes}`);
        },
        formatBytes(value) {
            if (!Number.isFinite(value)) {
                return "—";
            }
            const units = [ "B", "KB", "MB", "GB", "TB" ];
            let size = Number(value);
            let unit = 0;
            while (size >= 1024 && unit < units.length - 1) {
                size /= 1024;
                unit++;
            }
            return `${size.toFixed(unit ? 1 : 0)} ${units[unit]}`;
        },
        relative(value) {
            const timestamp = typeof value === "number" ? value : new Date(value).getTime();
            const delta = timestamp - this.now;
            const absolute = Math.abs(delta);
            const unit = absolute < 60_000 ? "second" : absolute < 3_600_000 ? "minute" : "hour";
            const divisor = unit === "second" ? 1000 : unit === "minute" ? 60_000 : 3_600_000;
            return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(Math.round(delta / divisor), unit);
        },
        perform(event, action, ...args) {
            this.busyAction = action;
            this.operationError = "";
            this.$root.getSocket().emit(event, ...args, response => {
                this.busyAction = "";
                if (!response?.ok) {
                    this.operationError = this.$t(response?.msg || "Error");
                }
                this.load();
            });
        },
        runNow() {
            this.perform("runStackReplication", "run", this.policy.id);
        },
        activate() {
            if (!confirm(this.$t("stackReplication.activateConfirm"))) {
                return;
            }
            this.perform("activateStackReplication", "activate", this.policy.id, true);
        },
        testRecovery() {
            this.perform("testStackReplicationRecovery", "test", this.policy.id);
        },
        remove() {
            if (!confirm(this.$t("stackReplication.removeConfirm"))) {
                return;
            }
            this.perform("deleteStackReplication", "remove", this.policy.id);
        },
    },
};
</script>

<style scoped lang="scss">
.stack-replication-status { padding: .85rem 1rem; }
.replication-header { display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap; }
.replication-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: .65rem 1rem; }
.replication-grid div { display: flex; flex-direction: column; }
.replication-grid span { color: var(--bs-secondary-color); font-size: .78rem; }
</style>
