<template>
    <BModal v-model="visible" size="xl" :title="modalTitle" content-class="stack-transfer-modal" hide-footer @hidden="reset">
        <div v-if="loading" class="text-center py-5">
            <span class="spinner-border me-2" />{{ $t("stackTransfer.loading") }}
        </div>

        <template v-else>
            <div v-if="targetAgents.length === 0" class="alert alert-warning mb-0">
                {{ $t("stackTransfer.noTarget") }}
            </div>

            <template v-else>
                <div class="row g-3 mb-4">
                    <div class="col-md-5">
                        <label class="form-label">{{ $t("stackTransfer.targetInstance") }}</label>
                        <select v-model="targetEndpoint" class="form-select" :disabled="operation === 'replicate' && Boolean(replicationId)" @change="targetChanged">
                            <option v-for="item in targetAgents" :key="item.endpoint" :value="item.endpoint">
                                {{ item.name }}
                            </option>
                        </select>
                    </div>
                    <div class="col-md-4">
                        <label class="form-label">{{ $t("stackTransfer.targetName") }}</label>
                        <input v-model="targetName" class="form-control" maxlength="100" :disabled="operation === 'replicate' && Boolean(replicationId)" @input="invalidatePreflight" />
                    </div>
                    <div v-if="operation !== 'replicate'" class="col-md-3 d-flex align-items-end">
                        <div class="form-check mb-2">
                            <input id="stack-transfer-deploy" v-model="deploy" type="checkbox" class="form-check-input" :disabled="operation === 'move' || operation === 'replicate'" @change="invalidatePreflight" />
                            <label for="stack-transfer-deploy" class="form-check-label">{{ $t("stackTransfer.deployTarget") }}</label>
                        </div>
                    </div>
                </div>

                <div class="alert" :class="includeData ? 'alert-warning' : 'alert-info'">
                    <font-awesome-icon icon="circle-info" class="me-1" />
                    {{ $t(operation === "replicate" ? "stackReplication.managedDataWarning" : includeData ? "stackTransfer.dataWarning" : "stackTransfer.configOnlyWarning") }}
                </div>

                <div v-if="compatibilityState !== 'idle'" class="alert mb-4" :class="compatibilityAlertClass">
                    <div class="fw-semibold">{{ $t(compatibilityMessageKey, compatibilityParams) }}</div>
                    <div v-if="compatibilitySummary" class="form-text">{{ compatibilitySummary }}</div>
                    <div v-if="compatibilityState === 'updating'" class="form-text">{{ $t("stackTransfer.compatibilityWaitingHint") }}</div>
                    <button
                        v-if="canUpdateCompatibility"
                        type="button"
                        class="btn btn-sm btn-warning mt-2"
                        :disabled="compatibilityUpdating"
                        @click="updateIncompatibleInstance"
                    >
                        <span v-if="compatibilityUpdating" class="spinner-border spinner-border-sm me-1" />
                        {{ compatibilityOutdatedEndpoint === "" ? $t("stackTransfer.compatibilityUpdateCurrent") : $t("stackTransfer.compatibilityUpdateContinue") }}
                    </button>
                </div>

                <div v-if="requiredRegistryAccess.length" class="alert alert-warning mb-4">
                    <div class="form-check">
                        <input id="stack-transfer-registry-access" v-model="transferRegistryAccess" type="checkbox" class="form-check-input" @change="invalidatePreflight" />
                        <label for="stack-transfer-registry-access" class="form-check-label fw-semibold">{{ $t("stackTransfer.transferRegistryAccess") }}</label>
                    </div>
                    <div class="form-text">{{ $t("stackTransfer.transferRegistryAccessHint", { registries: requiredRegistryAccess.join(", ") }) }}</div>
                </div>

                <div v-if="copyableImages.length" class="alert alert-warning transfer-image-option mb-4">
                    <div class="form-check">
                        <input id="stack-transfer-images" v-model="transferImages" type="checkbox" class="form-check-input" :disabled="preflightLoading" @change="imageTransferChanged" />
                        <label for="stack-transfer-images" class="form-check-label fw-semibold">{{ $t("stackTransfer.transferImages") }}</label>
                    </div>
                    <div class="form-text">{{ $t("stackTransfer.transferImagesHint", { images: copyableImages.join(", ") }) }}</div>
                </div>

                <div class="shadow-box big-padding mb-4">
                    <div v-if="operation !== 'replicate'" class="form-check mb-3">
                        <input id="stack-transfer-data" v-model="includeData" type="checkbox" class="form-check-input" :disabled="availableRepositories.length === 0 || operation === 'replicate'" @change="dataModeChanged" />
                        <label for="stack-transfer-data" class="form-check-label fw-semibold">{{ $t("stackTransfer.includeData") }}</label>
                        <div class="form-text">{{ $t("stackTransfer.includeDataHint") }}</div>
                    </div>
                    <div v-else class="mb-3">
                        <div class="fw-semibold">{{ $t("stackReplication.dataRequired") }}</div>
                        <div class="form-text">{{ $t("stackReplication.managedTransportHint") }}</div>
                    </div>
                    <div v-if="operation !== 'replicate' && availableRepositories.length === 0" class="alert alert-secondary mb-0 py-2">
                        {{ $t("stackTransfer.noSharedRepository") }}
                    </div>
                    <div v-if="directTransportWarning" class="alert alert-warning mt-2 mb-0 py-2">
                        {{ $t("stackTransfer.directHttpUnavailable") }}
                    </div>
                    <div v-if="includeData" class="row g-3">
                        <div v-if="operation !== 'replicate'" class="col-md-6">
                            <label class="form-label">{{ $t("stackTransfer.sharedRepository") }}</label>
                            <select v-model="repositoryId" class="form-select" @change="invalidatePreflight">
                                <option v-for="repository in availableRepositories" :key="repository.id" :value="repository.id">
                                    {{ repository.label }} ({{ repository.type.toUpperCase() }})
                                </option>
                            </select>
                            <div v-if="selectedRepository" class="form-text">
                                {{ selectedRepository.type === "http" ? $t("stackTransfer.directHttp") : $t("stackTransfer.transportSecurity") }} · {{ selectedRepository.type === "rest" ? "HTTP REST" : selectedRepository.type === "sftp" ? "SSH/SFTP" : selectedRepository.type.toUpperCase() }}
                                · {{ $t("stackTransfer.checksumVerified") }}
                                <template v-if="selectedRepository.resumableRepository"> · {{ $t("stackTransfer.resumableRepository") }}</template>
                            </div>
                        </div>
                        <div v-if="operation !== 'replicate' && selectedRepository?.type === 'http'" class="col-md-6">
                            <label class="form-label">{{ $t("stackTransfer.bandwidthLimit") }}</label>
                            <input v-model.number="directBandwidthKbps" type="number" min="0" step="128" class="form-control" @change="refreshDirectRepository" />
                            <div class="form-text">{{ $t("stackTransfer.bandwidthLimitHint") }}</div>
                        </div>
                        <div v-if="operation === 'replicate'" class="col-md-6">
                            <label class="form-label">{{ $t("stackReplication.frequency") }}</label>
                            <select v-model.number="replicationInterval" class="form-select" @change="invalidatePreflight">
                                <option :value="15">{{ $t("stackReplication.interval.15") }}</option>
                                <option :value="60">{{ $t("stackReplication.interval.60") }}</option>
                                <option :value="360">{{ $t("stackReplication.interval.360") }}</option>
                                <option :value="1440">{{ $t("stackReplication.interval.1440") }}</option>
                            </select>
                        </div>
                        <div v-if="operation === 'replicate'" class="col-md-6">
                            <label class="form-label">{{ $t("stackReplication.storageMode") }}</label>
                            <select v-model="replicationStorageMode" class="form-select" @change="invalidatePreflight">
                                <option value="restored">{{ $t("stackReplication.storageMode.restored") }}</option>
                                <option value="repository">{{ $t("stackReplication.storageMode.repository") }}</option>
                            </select>
                            <div class="form-text">{{ $t(`stackReplication.storageMode.${replicationStorageMode}Hint`) }}</div>
                        </div>
                        <div v-if="operation === 'replicate'" class="col-md-6">
                            <label class="form-label">{{ $t("stackReplication.retention") }}</label>
                            <input v-model.number="replicationRetention" type="number" min="1" max="30" class="form-control" @change="invalidatePreflight" />
                        </div>
                        <div class="col-md-6">
                            <label class="form-label">{{ $t("stackTransfer.consistencyMode") }}</label>
                            <select v-model="consistencyMode" class="form-select" @change="consistencyChanged">
                                <option value="hot">{{ $t("stackTransfer.consistency.hot") }}</option>
                                <option value="stop">{{ $t("stackTransfer.consistency.stop") }}</option>
                                <option value="hooks">{{ $t("stackTransfer.consistency.hooks") }}</option>
                            </select>
                        </div>
                        <div v-if="applicationProfile === 'sqlite'" class="col-12 alert alert-warning mb-0">
                            {{ $t("stackTransfer.sqliteGuard") }}
                        </div>
                        <template v-if="consistencyMode === 'hooks'">
                            <div class="col-md-4">
                                <label class="form-label">{{ $t("stackTransfer.applicationProfile") }}</label>
                                <select v-model="applicationProfile" class="form-select" @change="applyApplicationProfile">
                                    <option value="custom">{{ $t("stackTransfer.profile.custom") }}</option>
                                    <option value="postgresql">PostgreSQL</option>
                                    <option value="mysql">MariaDB / MySQL</option>
                                    <option value="redis">Redis</option>
                                    <option value="sqlite">SQLite</option>
                                </select>
                            </div>
                            <div class="col-md-4">
                                <label class="form-label">{{ $t("stackTransfer.hookService") }}</label>
                                <input v-model="hookService" class="form-control" @input="invalidatePreflight" />
                            </div>
                            <div class="col-md-4">
                                <label class="form-label">{{ $t("stackTransfer.preHook") }}</label>
                                <input v-model="preHook" class="form-control" @input="invalidatePreflight" />
                            </div>
                            <div class="col-md-4">
                                <label class="form-label">{{ $t("stackTransfer.postHook") }}</label>
                                <input v-model="postHook" class="form-control" @input="invalidatePreflight" />
                            </div>
                            <div class="col-12 form-text">{{ $t("stackTransfer.profileHint") }}</div>
                        </template>
                        <template v-if="operation === 'replicate'">
                            <div class="col-md-6">
                                <div class="form-check mt-4">
                                    <input id="replica-restore-test" v-model="restoreTestEnabled" class="form-check-input" type="checkbox" />
                                    <label class="form-check-label" for="replica-restore-test">{{ $t("stackReplication.restoreTestEnabled") }}</label>
                                </div>
                            </div>
                            <div v-if="restoreTestEnabled" class="col-md-6">
                                <label class="form-label">{{ $t("stackReplication.restoreTestFrequency") }}</label>
                                <select v-model.number="restoreTestIntervalHours" class="form-select">
                                    <option :value="24">{{ $t("stackReplication.restoreTestInterval.24") }}</option><option :value="168">{{ $t("stackReplication.restoreTestInterval.168") }}</option><option :value="720">{{ $t("stackReplication.restoreTestInterval.720") }}</option>
                                </select>
                            </div>
                            <div v-if="restoreTestEnabled" class="col-12">
                                <div class="form-check">
                                    <input id="replica-restore-start" v-model="restoreTestStartContainers" class="form-check-input" type="checkbox" />
                                    <label class="form-check-label" for="replica-restore-start">{{ $t("stackReplication.restoreTestStartContainers") }}</label>
                                </div>
                                <div class="form-text">{{ $t("stackReplication.restoreTestStartContainersHint") }}</div>
                            </div>
                        </template>
                    </div>
                </div>

                <div class="transfer-files mb-4">
                    <strong>{{ $t("stackTransfer.filesCopied") }}</strong>
                    <span v-for="file in copiedFiles" :key="file" class="badge bg-secondary"><code>{{ file }}</code></span>
                </div>

                <details ref="targetComposeEditor" class="mb-4">
                    <summary class="transfer-rules-summary">{{ $t("stackTransfer.targetCompose") }}</summary>
                    <p class="form-text mt-3 mb-3">
                        <font-awesome-icon icon="circle-info" class="me-1" />
                        {{ $t("stackTransfer.targetComposeHint") }}
                    </p>
                    <div class="d-flex justify-content-end mb-2">
                        <button class="btn btn-sm btn-normal" type="button" @click="resetTargetCompose">
                            <font-awesome-icon icon="undo" class="me-1" />{{ $t("stackTransfer.targetComposeReset") }}
                        </button>
                    </div>
                    <label for="stack-transfer-target-compose" class="form-label"><code>compose.yaml</code></label>
                    <textarea id="stack-transfer-target-compose" v-model="targetComposeYAML" class="form-control target-compose-editor" rows="16" spellcheck="false" @input="invalidatePreflight"></textarea>
                    <details class="mt-3">
                        <summary class="transfer-rules-summary">{{ $t("stackTransfer.targetComposeAdditionalFiles") }}</summary>
                        <div class="mt-3">
                            <label for="stack-transfer-target-override" class="form-label"><code>compose.override.yaml</code></label>
                            <textarea id="stack-transfer-target-override" v-model="targetComposeOverrideYAML" class="form-control target-compose-editor" rows="8" spellcheck="false" @input="invalidatePreflight"></textarea>
                        </div>
                        <div class="mt-3">
                            <label for="stack-transfer-target-env" class="form-label"><code>.env</code></label>
                            <textarea id="stack-transfer-target-env" v-model="targetComposeENV" class="form-control target-compose-editor" rows="6" spellcheck="false" @input="invalidatePreflight"></textarea>
                        </div>
                    </details>
                </details>

                <h5>{{ $t("stackTransfer.storageMapping") }}</h5>
                <p class="form-text">{{ $t("stackTransfer.storageMappingHint") }}</p>
                <div class="table-responsive mb-3">
                    <table class="table align-middle transfer-mapping-table">
                        <thead>
                            <tr>
                                <th v-if="includeData">{{ $t("stackTransfer.data") }}</th>
                                <th>{{ $t("stackTransfer.service") }}</th>
                                <th>{{ $t("stackTransfer.type") }}</th>
                                <th>{{ $t("stackTransfer.source") }}</th>
                                <th>{{ $t("stackTransfer.target") }}</th>
                                <th>{{ $t("stackTransfer.size") }}</th>
                                <th>{{ $t("stackTransfer.confidence") }}</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="mount in mappings" :key="mount.id">
                                <td v-if="includeData">
                                    <input v-if="mount.type === 'bind' || mount.type === 'volume'" v-model="mount.transferData" type="checkbox" class="form-check-input" :title="mount.external ? $t('stackTransfer.externalDataWarning') : ''" @change="invalidatePreflight" />
                                </td>
                                <td><strong>{{ mount.service }}</strong><small class="d-block text-muted">{{ mount.target }}</small></td>
                                <td><span class="badge bg-secondary">{{ mount.type }}</span></td>
                                <td class="text-break"><code>{{ mount.source || "—" }}</code><small v-if="mount.resolvedSource && mount.resolvedSource !== mount.source" class="d-block text-muted">{{ mount.resolvedSource }}</small></td>
                                <td>
                                    <input v-if="mount.type === 'bind' || mount.type === 'volume'" v-model="mount.targetSource" class="form-control form-control-sm" @input="mappingChanged(mount)" />
                                    <span v-else class="text-muted">{{ $t("stackTransfer.recreated") }}</span>
                                </td>
                                <td>{{ formatBytes(mount.size) }}</td>
                                <td>
                                    <span class="badge" :class="confidenceClass(mount.confidence)">{{ $t(`stackTransfer.confidence.${mount.confidence}`) }}</span>
                                </td>
                            </tr>
                            <tr v-if="mappings.length === 0">
                                <td :colspan="includeData ? 7 : 6" class="text-center text-muted">{{ $t("stackTransfer.noMounts") }}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <details class="mb-4">
                    <summary class="transfer-rules-summary">{{ $t("stackTransfer.pathRules") }}</summary>
                    <p class="form-text mt-2">{{ $t("stackTransfer.pathRulesHint") }}</p>
                    <div v-for="(rule, index) in pathRules" :key="index" class="row g-2 mb-2">
                        <div class="col"><input v-model="rule.sourcePrefix" class="form-control form-control-sm" placeholder="/source/root" /></div>
                        <div class="col-auto pt-1">→</div>
                        <div class="col"><input v-model="rule.targetPrefix" class="form-control form-control-sm" placeholder="/target/root" /></div>
                        <div class="col-auto"><button class="btn btn-sm btn-outline-danger" @click="pathRules.splice(index, 1)"><font-awesome-icon icon="trash" /></button></div>
                    </div>
                    <button class="btn btn-sm btn-normal me-2" @click="pathRules.push({ sourcePrefix: '', targetPrefix: '' })">{{ $t("stackTransfer.addRule") }}</button>
                    <button class="btn btn-sm btn-primary" :disabled="savingRules" @click="saveRules">{{ $t("stackTransfer.saveRules") }}</button>
                </details>

                <div class="d-flex align-items-center gap-2 mb-3">
                    <button class="btn btn-normal" :disabled="preflightLoading" @click="runPreflight">
                        <span v-if="preflightLoading" class="spinner-border spinner-border-sm me-1" />
                        <font-awesome-icon v-else icon="check" class="me-1" />{{ $t("stackTransfer.validateTarget") }}
                    </button>
                    <span v-if="analysisWarnings.length" class="text-warning small">{{ analysisWarnings.join(" · ") }}</span>
                </div>

                <div v-if="issues.length" class="transfer-issues mb-4">
                    <div v-for="(issue, index) in issues" :key="`${issue.code}-${index}`" class="transfer-issue" :class="`transfer-issue-${issue.severity}`">
                        <font-awesome-icon :icon="issue.severity === 'success' ? 'check' : issue.severity === 'error' ? 'exclamation-triangle' : 'circle-info'" class="me-2" />
                        <span>{{ issueText(issue) }}</span>
                        <span v-if="issue.scope === 'deploy'" class="badge bg-secondary ms-auto">{{ $t("stackTransfer.deployCheck") }}</span>
                    </div>
                </div>

                <div v-if="operation !== 'replicate' && (overwriteExisting || issues.some(issue => issue.code === 'stack-exists'))" class="alert alert-warning">
                    <div class="form-check">
                        <input id="stack-transfer-overwrite" v-model="overwriteExisting" class="form-check-input" type="checkbox" @change="invalidatePreflight" />
                        <label class="form-check-label fw-semibold" for="stack-transfer-overwrite">{{ $t("stackTransfer.overwriteExisting") }}</label>
                    </div>
                    <div class="form-text">{{ $t("stackTransfer.overwriteExistingHint") }}</div>
                </div>

                <details v-if="mappedOverridePreview && mappedOverridePreview !== targetComposeOverrideYAML" class="mb-4">
                    <summary class="transfer-rules-summary">{{ $t("stackTransfer.generatedOverride") }}</summary>
                    <p class="form-text mt-2">{{ $t("stackTransfer.generatedOverrideHint") }}</p>
                    <pre class="transfer-override-preview">{{ mappedOverridePreview }}</pre>
                </details>

                <div v-if="result" class="alert alert-success">
                    <strong>{{ operation === "replicate" ? $t("stackReplication.configured") : operation === "copy" ? $t("stackTransfer.copyComplete") : $t("stackTransfer.moveComplete") }}</strong>
                    <div>{{ $t("stackTransfer.jobId") }}: <code>{{ result.job.id }}</code></div>
                    <div v-if="operation === 'move'">{{ $t("stackTransfer.sourceKept") }}</div>
                </div>

                <div v-if="operationError" class="alert alert-danger transfer-operation-error">{{ operationError }}</div>
                <div v-if="transferring && transferPhase" class="alert alert-primary">
                    <span class="spinner-border spinner-border-sm me-2" />{{ $t(`stackTransfer.phase.${transferPhase}`) }}
                    <div v-if="currentJob" class="progress mt-2" role="progressbar" :aria-valuenow="currentJob.progress" aria-valuemin="0" aria-valuemax="100">
                        <div class="progress-bar" :style="{ width: `${currentJob.progress || 0}%` }">{{ currentJob.progress || 0 }}%</div>
                    </div>
                    <small v-if="currentJob?.logs?.length" class="d-block mt-2">{{ currentJob.logs[currentJob.logs.length - 1].message }}</small>
                </div>

                <div class="d-flex align-items-center justify-content-end flex-wrap gap-2 mt-4 pt-3 border-top">
                    <div v-if="actionDisabledReason" class="text-warning small me-auto">
                        <font-awesome-icon icon="circle-info" class="me-1" />{{ $t(actionDisabledReason) }}
                    </div>
                    <div v-else-if="operation === 'replicate'" class="form-text me-auto">
                        {{ $t("stackReplication.configureHint") }}
                    </div>
                    <button class="btn btn-normal px-4" @click="visible = false">{{ $t("cancel") }}</button>
                    <button class="btn btn-primary px-4" :disabled="!canTransfer || transferring" @click="executeTransfer">
                        <span v-if="transferring" class="spinner-border spinner-border-sm me-1" />
                        <font-awesome-icon v-else :icon="operation === 'move' ? 'clone' : operation === 'replicate' ? 'database' : 'copy'" class="me-1" />
                        {{ operation === "move" ? $t("stackTransfer.moveAction") : operation === "replicate" ? $t("stackReplication.configureAction") : $t("stackTransfer.copyAction") }}
                    </button>
                </div>
            </template>
        </template>
    </BModal>
</template>

<script>
export default {
    props: {
        stack: { type: Object,
            required: true },
        endpoint: { type: String,
            default: "" },
    },
    emits: [ "completed" ],
    data() {
        return {
            visible: false,
            loading: false,
            compatibilityState: "idle",
            compatibilitySource: null,
            compatibilityTarget: null,
            compatibilityOutdatedEndpoint: null,
            compatibilityUpdating: false,
            compatibilityExistingPolicy: null,
            operation: "copy",
            replicationId: "",
            replicationInterval: 60,
            replicationStorageMode: "restored",
            replicationRetention: 3,
            restoreTestEnabled: true,
            restoreTestIntervalHours: 168,
            restoreTestStartContainers: false,
            targetEndpoint: "",
            targetName: "",
            deploy: true,
            includeData: false,
            transferRegistryAccess: true,
            transferImages: false,
            sourceRegistryHosts: [],
            sourceImages: [],
            overwriteExisting: false,
            sourceDataCapabilities: { repositories: [],
                policy: { mode: "hot" },
                resticAvailable: false },
            targetDataCapabilities: { repositories: [],
                resticAvailable: false },
            directRepository: null,
            directTransportWarning: "",
            directBandwidthKbps: 0,
            repositoryId: "",
            sourceComposeYAML: "",
            sourceComposeENV: "",
            sourceComposeOverrideYAML: "",
            sourceReadme: "",
            targetComposeYAML: "",
            targetComposeENV: "",
            targetComposeOverrideYAML: "",
            consistencyMode: "hot",
            applicationProfile: "custom",
            hookService: "",
            preHook: "",
            postHook: "",
            transferPhase: "",
            mappings: [],
            originalMounts: [],
            sourceRunningServices: [],
            analysisWarnings: [],
            pathRules: [],
            issues: [],
            preflightLoading: false,
            preflightSignature: "",
            mappedOverridePreview: "",
            savingRules: false,
            transferring: false,
            operationError: "",
            result: null,
            currentJob: null,
            jobTimer: null,
        };
    },
    computed: {
        compatibilityReady() {
            return this.compatibilityState === "compatible" || this.compatibilityState === "different-build";
        },
        compatibilityAlertClass() {
            return {
                checking: "alert-secondary",
                compatible: "alert-success",
                "different-build": "alert-info",
                incompatible: "alert-warning",
                legacy: "alert-danger",
                updating: "alert-warning",
                error: "alert-danger",
            }[this.compatibilityState] || "alert-secondary";
        },
        compatibilityMessageKey() {
            return {
                checking: "stackTransfer.compatibilityChecking",
                compatible: "stackTransfer.compatibilityCompatible",
                "different-build": "stackTransfer.compatibilityDifferentBuild",
                incompatible: "stackTransfer.compatibilityIncompatible",
                legacy: "stackTransfer.compatibilityLegacy",
                updating: "stackTransfer.compatibilityUpdating",
                error: "stackTransfer.compatibilityError",
            }[this.compatibilityState] || "stackTransfer.compatibilityChecking";
        },
        compatibilityParams() {
            return {
                sourceProtocol: this.compatibilitySource?.protocolVersion ?? "?",
                targetProtocol: this.compatibilityTarget?.protocolVersion ?? "?",
            };
        },
        compatibilitySummary() {
            if (!this.compatibilitySource || !this.compatibilityTarget) return "";
            const shortBuild = item => item.buildRevision?.slice(0, 8) || item.appVersion || "?";
            return `${this.$t("stackTransfer.compatibilitySource")} ${shortBuild(this.compatibilitySource)} · ${this.$t("stackTransfer.compatibilityTarget")} ${shortBuild(this.compatibilityTarget)}`;
        },
        canUpdateCompatibility() {
            if (this.compatibilityState !== "incompatible" || this.compatibilityOutdatedEndpoint === null) return false;
            const outdated = this.compatibilityOutdatedEndpoint === this.endpoint ? this.compatibilitySource : this.compatibilityTarget;
            return outdated?.selfUpdate?.updateAvailable === true;
        },
        modalTitle() {
            if (this.operation === "replicate") {
                return this.$t("stackReplication.title", [ this.stack.name ]);
            }
            return this.operation === "move" ? this.$t("stackTransfer.moveTitle", [ this.stack.name ]) : this.$t("stackTransfer.copyTitle", [ this.stack.name ]);
        },
        targetAgents() {
            return Object.entries(this.$root.agentList)
                .filter(([ endpoint, agent ]) => endpoint !== this.endpoint && !agent.reverse && !this.$root.agentList[this.endpoint]?.reverse && this.$root.agentStatusList[endpoint] === "online")
                .map(([ endpoint, agent ]) => ({ endpoint,
                    name: agent.displayName || endpoint || this.$t("currentEndpoint") }));
        },
        currentSignature() {
            return JSON.stringify({ targetEndpoint: this.targetEndpoint,
                targetName: this.targetName,
                deploy: this.deploy,
                includeData: this.includeData,
                overwriteExisting: this.overwriteExisting,
                repositoryId: this.repositoryId,
                replicationInterval: this.replicationInterval,
                replicationStorageMode: this.replicationStorageMode,
                replicationRetention: this.replicationRetention,
                consistencyMode: this.consistencyMode,
                hooks: [ this.hookService, this.preHook, this.postHook ],
                compose: [ this.targetComposeYAML, this.targetComposeENV, this.targetComposeOverrideYAML ],
                imageTransfer: this.transferImages,
                mappings: this.mappings.map(item => [ item.id, item.targetSource, item.transferData ]) });
        },
        sharedRepositories() {
            const targets = new Set(this.targetDataCapabilities.repositories.map(item => item.id));
            return this.sourceDataCapabilities.repositories.filter(item => targets.has(item.id));
        },
        availableRepositories() {
            return [ ...this.sharedRepositories, ...(this.operation === "replicate" || !this.directRepository || !this.targetDataCapabilities.directHttpAvailable ? [] : [ this.directRepository ]) ];
        },
        selectedRepository() {
            return this.availableRepositories.find(item => item.id === this.repositoryId) || null;
        },
        requiredRegistryAccess() {
            return [ ...new Set(this.issues
                .filter(issue => [ "registry-auth-required", "registry-auth-transfer-planned" ].includes(issue.code) && issue.params?.transferable === "true")
                .map(issue => issue.params.registry)) ];
        },
        copyableImages() {
            return [ ...new Set(this.issues
                .filter(issue => issue.params?.imageTransferable === "true")
                .map(issue => issue.params.image)) ];
        },
        actionDisabledReason() {
            if (!this.compatibilityReady) {
                return "stackTransfer.compatibilityRequired";
            }
            if (this.canTransfer) {
                return "";
            }
            if (!this.targetName) {
                return "stackTransfer.targetNameRequired";
            }
            if (this.operation === "replicate" && !this.repositoryId) {
                return "stackReplication.repositoryRequired";
            }
            if ((this.operation === "replicate" || this.includeData) && !this.mappings.some(mapping => mapping.transferData && (mapping.type === "bind" || mapping.type === "volume"))) {
                return "stackTransfer.storageSelectionRequired";
            }
            if (this.preflightSignature !== this.currentSignature) {
                return "stackTransfer.validationRequired";
            }
            if (this.issues.some(issue => issue.severity === "error" && !(this.operation === "replicate" && this.replicationId && issue.code === "stack-exists") && (issue.scope === "save" || this.deploy || this.includeData))) {
                return "stackTransfer.resolveBlockingIssues";
            }
            return "stackTransfer.actionUnavailable";
        },
        canTransfer() {
            if (!this.compatibilityReady) {
                return false;
            }
            if (!this.targetEndpoint && !this.targetAgents.some(item => item.endpoint === "")) {
                return false;
            }
            if (!this.targetName || this.preflightSignature !== this.currentSignature) {
                return false;
            }
            if (this.operation === "replicate" && (!this.repositoryId || !this.mappings.some(mapping => mapping.transferData && (mapping.type === "bind" || mapping.type === "volume")))) {
                return false;
            }
            if (this.includeData) {
                if (!this.repositoryId || !this.mappings.some(mapping => mapping.transferData && (mapping.type === "bind" || mapping.type === "volume"))) {
                    return false;
                }
                if (this.consistencyMode === "hooks" && !this.hookService) {
                    return false;
                }
            }
            return !this.issues.some(issue => issue.severity === "error" && !(this.operation === "replicate" && this.replicationId && issue.code === "stack-exists") && (issue.scope === "save" || this.deploy || this.includeData));
        },
        copiedFiles() {
            const files = [ "compose.yaml" ];
            if (this.targetComposeENV.trim()) {
                files.push(".env");
            }
            if (this.targetComposeOverrideYAML.trim() || this.mappings.some(mount => mount.targetSource !== mount.source)) {
                files.push("compose.override.yaml");
            }
            return files;
        },
    },
    methods: {
        emitAgent(endpoint, event, ...args) {
            return new Promise((resolve, reject) => {
                const timeout = window.setTimeout(() => reject(new Error(this.$t("stackTransfer.agentTimeout"))), 180_000);
                this.$root.emitAgent(endpoint, event, ...args, response => {
                    window.clearTimeout(timeout);
                    resolve(response);
                });
            });
        },
        emitCompatibility(endpoint, event, ...args) {
            return new Promise((resolve, reject) => {
                const timeout = window.setTimeout(() => reject(new Error("compatibility-timeout")), 15_000);
                this.$root.emitAgent(endpoint, event, ...args, response => {
                    window.clearTimeout(timeout);
                    resolve(response);
                });
            });
        },
        async emitAgentLong(endpoint, event, ...args) {
            let lastError;
            for (let attempt = 0; attempt < 8; attempt++) {
                try {
                    return await new Promise((resolve, reject) => {
                        const timeout = window.setTimeout(() => reject(new Error(this.$t("stackTransfer.dataTimeout"))), 15 * 60_000);
                        this.$root.emitAgent(endpoint, event, ...args, response => {
                            window.clearTimeout(timeout);
                            resolve(response);
                        });
                    });
                } catch (error) {
                    lastError = error;
                    await new Promise(resolve => window.setTimeout(resolve, Math.min(30000, 2000 * (attempt + 1))));
                }
            }
            throw lastError;
        },
        async open(operation, existingPolicy = null) {
            this.reset();
            this.compatibilityExistingPolicy = existingPolicy;
            this.operation = operation;
            this.visible = true;
            this.loading = true;
            this.targetName = existingPolicy?.targetName || this.stack.name;
            await this.$nextTick();
            this.targetEndpoint = existingPolicy?.targetEndpoint ?? this.targetAgents[0]?.endpoint ?? "";
            if (this.targetAgents.length === 0) {
                this.loading = false;
                return;
            }
            if (!await this.checkTransferCompatibility()) {
                this.loading = false;
                return;
            }
            try {
                const analysis = await this.emitAgent(this.endpoint, "analyzeStackTransfer", this.stack.name, this.endpoint);
                if (!analysis.ok) {
                    throw new Error(this.$t(analysis.msg));
                }
                this.sourceComposeYAML = analysis.data.composeYAML;
                this.sourceComposeENV = analysis.data.composeENV || "";
                this.sourceComposeOverrideYAML = analysis.data.composeOverrideYAML || "";
                this.sourceReadme = analysis.data.readme || "";
                this.targetComposeYAML = existingPolicy?.targetComposeYAML ?? this.sourceComposeYAML;
                this.targetComposeENV = existingPolicy?.targetComposeENV ?? this.sourceComposeENV;
                this.targetComposeOverrideYAML = existingPolicy?.targetComposeOverrideYAML ?? this.sourceComposeOverrideYAML;
                this.originalMounts = analysis.data.mounts.map(mount => ({ ...mount,
                    transferData: !mount.external && (mount.type === "bind" || mount.type === "volume") }));
                this.sourceRunningServices = analysis.data.runningServices || [];
                this.sourceImages = (analysis.data.images || []).filter(image => image.available).map(image => image.name);
                this.analysisWarnings = analysis.data.warnings || [];
                await this.loadDataCapabilities();
                if (operation === "move" && this.availableRepositories.length > 0) {
                    this.includeData = true;
                }
                await this.loadRules();
                this.applyRules();
                if (operation === "replicate") {
                    this.deploy = false;
                    this.includeData = true;
                    this.repositoryId = "dockge-managed";
                    this.replicationId = existingPolicy?.id || "";
                    this.replicationInterval = existingPolicy?.intervalMinutes || 60;
                    this.replicationStorageMode = existingPolicy?.storageMode || "restored";
                    this.replicationRetention = existingPolicy?.retentionCount || 3;
                    if (existingPolicy) {
                        this.repositoryId = existingPolicy.repositoryId;
                        this.consistencyMode = existingPolicy.consistency?.mode || "hot";
                        this.applicationProfile = existingPolicy.consistency?.applicationProfile || "custom";
                        this.restoreTestEnabled = existingPolicy.restoreTestEnabled !== false;
                        this.restoreTestIntervalHours = existingPolicy.restoreTestIntervalHours || 168;
                        this.restoreTestStartContainers = existingPolicy.restoreTestStartContainers === true;
                        this.hookService = existingPolicy.consistency?.hookService || "";
                        this.preHook = existingPolicy.consistency?.preHook || "";
                        this.postHook = existingPolicy.consistency?.postHook || "";
                        const saved = new Map(existingPolicy.mappings.map(mapping => [ mapping.id, mapping ]));
                        this.mappings = this.mappings.map(mapping => ({ ...mapping,
                            ...(saved.get(mapping.id) || {}) }));
                    }
                }
                await this.runPreflight();
            } catch (error) {
                this.operationError = error instanceof Error ? error.message : String(error);
            } finally {
                this.loading = false;
            }
        },
        reset() {
            this.loading = false;
            this.compatibilityState = "idle";
            this.compatibilitySource = null;
            this.compatibilityTarget = null;
            this.compatibilityOutdatedEndpoint = null;
            this.compatibilityUpdating = false;
            this.compatibilityExistingPolicy = null;
            this.targetEndpoint = "";
            this.targetName = "";
            this.replicationId = "";
            this.replicationInterval = 60;
            this.replicationStorageMode = "restored";
            this.replicationRetention = 3;
            this.restoreTestEnabled = true;
            this.restoreTestIntervalHours = 168;
            this.restoreTestStartContainers = false;
            this.directRepository = null;
            this.directTransportWarning = "";
            this.directBandwidthKbps = 0;
            this.deploy = true;
            this.includeData = false;
            this.transferRegistryAccess = true;
            this.transferImages = false;
            this.sourceRegistryHosts = [];
            this.sourceImages = [];
            this.overwriteExisting = false;
            this.sourceDataCapabilities = { repositories: [],
                policy: { mode: "hot" },
                resticAvailable: false };
            this.targetDataCapabilities = { repositories: [],
                resticAvailable: false };
            this.repositoryId = "";
            this.sourceComposeYAML = "";
            this.sourceComposeENV = "";
            this.sourceComposeOverrideYAML = "";
            this.sourceReadme = "";
            this.targetComposeYAML = "";
            this.targetComposeENV = "";
            this.targetComposeOverrideYAML = "";
            this.consistencyMode = "hot";
            this.applicationProfile = "custom";
            this.hookService = "";
            this.preHook = "";
            this.postHook = "";
            this.transferPhase = "";
            this.mappings = [];
            this.originalMounts = [];
            this.sourceRunningServices = [];
            this.analysisWarnings = [];
            this.pathRules = [];
            this.issues = [];
            this.preflightSignature = "";
            this.mappedOverridePreview = "";
            this.operationError = "";
            this.result = null;
            this.currentJob = null;
            window.clearInterval(this.jobTimer);
            this.jobTimer = null;
            this.transferring = false;
        },
        async targetChanged() {
            this.resetTargetCompose();
            this.invalidatePreflight();
            this.operationError = "";
            try {
                if (!await this.checkTransferCompatibility()) return;
                await this.loadTargetDataCapabilities();
                await this.loadRules();
                this.applyRules();
                await this.runPreflight();
            } catch (error) {
                this.operationError = error instanceof Error ? error.message : String(error);
            }
        },
        async checkTransferCompatibility() {
            this.compatibilityState = "checking";
            this.compatibilityOutdatedEndpoint = null;
            try {
                const [ source, target ] = await Promise.all([
                    this.emitCompatibility(this.endpoint, "getStackTransferCompatibility"),
                    this.emitCompatibility(this.targetEndpoint, "getStackTransferCompatibility"),
                ]);
                if (!source?.ok || !target?.ok || !source.data || !target.data) {
                    this.compatibilityState = "legacy";
                    return false;
                }
                this.compatibilitySource = source.data;
                this.compatibilityTarget = target.data;
                const sourceProtocol = Number(source.data.protocolVersion) || 0;
                const targetProtocol = Number(target.data.protocolVersion) || 0;
                if (sourceProtocol <= 0 || targetProtocol <= 0) {
                    this.compatibilityState = "legacy";
                    return false;
                }
                if (sourceProtocol !== targetProtocol) {
                    this.compatibilityOutdatedEndpoint = sourceProtocol < targetProtocol ? this.endpoint : this.targetEndpoint;
                    this.compatibilityState = "incompatible";
                    return false;
                }
                this.compatibilityState = source.data.buildRevision
                    && target.data.buildRevision
                    && source.data.buildRevision === target.data.buildRevision
                    ? "compatible"
                    : "different-build";
                return true;
            } catch {
                this.compatibilityState = "legacy";
                return false;
            }
        },
        async updateIncompatibleInstance() {
            if (!this.canUpdateCompatibility || this.compatibilityOutdatedEndpoint === null) return;
            const endpoint = this.compatibilityOutdatedEndpoint;
            const operation = this.operation;
            const existingPolicy = this.compatibilityExistingPolicy;
            this.compatibilityUpdating = true;
            this.compatibilityState = "updating";
            try {
                const start = await this.emitCompatibility(endpoint, "startStackTransferCompatibilityUpdate");
                if (!start?.ok || start.data?.started !== true) {
                    throw new Error(this.$t("stackTransfer.compatibilityNoUpdate"));
                }
                const deadline = Date.now() + 2 * 60 * 60_000;
                while (Date.now() < deadline) {
                    await new Promise(resolve => window.setTimeout(resolve, 5000));
                    try {
                        const [ source, target ] = await Promise.all([
                            this.emitCompatibility(this.endpoint, "getStackTransferCompatibility"),
                            this.emitCompatibility(this.targetEndpoint, "getStackTransferCompatibility"),
                        ]);
                        if (!source?.ok || !target?.ok || !source.data || !target.data) continue;
                        const updated = endpoint === this.endpoint ? source.data : target.data;
                        if ([ "failed", "rolled-back", "rollback-failed" ].includes(updated.selfUpdate?.operationState)) {
                            throw new Error(this.$t("stackTransfer.compatibilityUpdateFailed"));
                        }
                        if (Number(source.data.protocolVersion) > 0
                            && Number(source.data.protocolVersion) === Number(target.data.protocolVersion)) {
                            if (endpoint === "") {
                                window.location.reload();
                                return;
                            }
                            this.compatibilityUpdating = false;
                            await this.open(operation, existingPolicy);
                            return;
                        }
                    } catch (error) {
                        if (error instanceof Error && error.message === this.$t("stackTransfer.compatibilityUpdateFailed")) throw error;
                    }
                }
                throw new Error(this.$t("stackTransfer.compatibilityUpdateTimeout"));
            } catch (error) {
                this.compatibilityState = "error";
                this.operationError = error instanceof Error ? error.message : String(error);
            } finally {
                this.compatibilityUpdating = false;
            }
        },
        async loadDataCapabilities() {
            const [ source, target, registry ] = await Promise.all([
                this.emitAgent(this.endpoint, "getStackTransferDataCapabilities", this.stack.name),
                this.emitAgent(this.targetEndpoint, "getStackTransferDataCapabilities", this.stack.name),
                this.emitAgent(this.endpoint, "getStackTransferRegistryCapabilities"),
            ]);
            if (!source.ok) {
                throw new Error(this.$t(source.msg));
            }
            if (!target.ok) {
                throw new Error(this.$t(target.msg));
            }
            if (!registry.ok) {
                throw new Error(this.$t(registry.msg));
            }
            this.sourceDataCapabilities = source.data;
            this.targetDataCapabilities = target.data;
            this.sourceRegistryHosts = registry.data.credentialRegistries || [];
            await this.refreshDirectRepository();
            const policy = source.data.policy || { mode: "hot" };
            this.consistencyMode = policy.mode || "hot";
            this.hookService = policy.hookService || "";
            this.preHook = policy.preHook || "";
            this.postHook = policy.postHook || "";
            this.repositoryId = this.availableRepositories[0]?.id || "";
        },
        async loadTargetDataCapabilities() {
            const response = await this.emitAgent(this.targetEndpoint, "getStackTransferDataCapabilities", this.stack.name);
            if (!response.ok) {
                throw new Error(this.$t(response.msg));
            }
            this.targetDataCapabilities = response.data;
            if (this.operation === "replicate") {
                this.repositoryId = "dockge-managed";
                return;
            }
            if (!this.availableRepositories.some(item => item.id === this.repositoryId)) {
                this.repositoryId = this.availableRepositories[0]?.id || "";
                if (!this.repositoryId && this.operation !== "replicate") {
                    this.includeData = false;
                }
            }
        },
        dataModeChanged() {
            if (this.includeData && !this.repositoryId) {
                this.repositoryId = this.availableRepositories[0]?.id || "";
            }
            this.invalidatePreflight();
        },
        consistencyChanged() {
            if (this.applicationProfile === "sqlite" && this.consistencyMode !== "hooks") {
                this.applicationProfile = "custom";
                this.preHook = "";
                this.postHook = "";
            }
            this.invalidatePreflight();
        },
        async refreshDirectRepository() {
            if (this.operation === "replicate") {
                this.directRepository = null;
                this.directTransportWarning = "";
                return;
            }
            const baseUrl = this.endpoint ? this.$root.agentList[this.endpoint]?.url : window.location.origin;
            if (!baseUrl) {
                this.directRepository = null;
                return;
            }
            const previousDirect = this.selectedRepository?.type === "http";
            const response = await this.emitAgent(this.endpoint, "getDirectHttpTransferRepository", baseUrl, Math.max(0, Number(this.directBandwidthKbps) || 0));
            if (!response.ok) {
                this.directRepository = null;
                this.directTransportWarning = response.msg || "Error";
                this.invalidatePreflight();
                return;
            }
            this.directTransportWarning = "";
            this.directRepository = response.data;
            if (previousDirect) {
                this.repositoryId = response.data.id;
            }
            this.invalidatePreflight();
        },
        async loadRules() {
            const response = await this.emitAgent(this.targetEndpoint, "getStackTransferPathRules", this.endpoint);
            if (!response.ok) {
                throw new Error(this.$t(response.msg));
            }
            this.pathRules = response.data.map(rule => ({ ...rule }));
        },
        applyRules() {
            const rules = this.pathRules
                .filter(rule => rule.sourcePrefix.startsWith("/") && rule.targetPrefix.startsWith("/"))
                .sort((a, b) => b.sourcePrefix.length - a.sourcePrefix.length);
            this.mappings = this.originalMounts.map(item => {
                const mount = { ...item };
                if (mount.type === "bind" && mount.source.startsWith("/")) {
                    const rule = rules.find(candidate => {
                        const sourcePrefix = this.normalizePrefix(candidate.sourcePrefix);
                        return sourcePrefix === "/" || mount.source === sourcePrefix || mount.source.startsWith(sourcePrefix + "/");
                    });
                    if (rule) {
                        const sourcePrefix = this.normalizePrefix(rule.sourcePrefix);
                        const targetPrefix = this.normalizePrefix(rule.targetPrefix);
                        const suffix = sourcePrefix === "/" ? mount.source : mount.source.slice(sourcePrefix.length);
                        mount.targetSource = targetPrefix === "/" ? suffix || "/" : targetPrefix + suffix;
                        mount.confidence = "high";
                        mount.reason = "path-rule";
                    }
                }
                return mount;
            });
            this.invalidatePreflight();
        },
        mappingChanged(mount) {
            mount.confidence = mount.targetSource === mount.source ? mount.confidence : "medium";
            this.invalidatePreflight();
        },
        resetTargetCompose() {
            this.targetComposeYAML = this.sourceComposeYAML;
            this.targetComposeENV = this.sourceComposeENV;
            this.targetComposeOverrideYAML = this.sourceComposeOverrideYAML;
            this.invalidatePreflight();
        },
        invalidatePreflight() {
            this.preflightSignature = "";
            this.mappedOverridePreview = "";
            this.issues = [];
            this.result = null;
        },
        async imageTransferChanged() {
            this.preflightSignature = "";
            this.mappedOverridePreview = "";
            this.result = null;
            await this.runPreflight();
        },
        request() {
            return {
                operation: this.operation === "replicate" ? "copy" : this.operation,
                sourceEndpoint: this.endpoint,
                sourceStackName: this.stack.name,
                targetName: this.targetName.trim().toLowerCase(),
                composeYAML: this.targetComposeYAML,
                composeENV: this.targetComposeENV,
                composeOverrideYAML: this.targetComposeOverrideYAML,
                readme: this.sourceReadme,
                mappings: this.mappings,
                deploy: this.deploy,
                dataTransfer: this.includeData,
                overwriteExisting: this.overwriteExisting,
                sourceRegistryHosts: this.sourceRegistryHosts,
                registryCredentialTransfer: this.transferRegistryAccess ? this.sourceRegistryHosts : [],
                sourceImages: this.sourceImages,
                imageTransfer: this.transferImages ? this.copyableImages : [],
            };
        },
        dataPolicy() {
            return {
                mode: this.consistencyMode,
                applicationProfile: this.applicationProfile,
                hookService: this.hookService.trim() || undefined,
                preHook: this.preHook.trim() || undefined,
                postHook: this.postHook.trim() || undefined,
            };
        },
        applyApplicationProfile() {
            const profiles = {
                postgresql: [ "pg_dumpall --clean --if-exists > /tmp/dockge-transfer-postgresql.sql && test -s /tmp/dockge-transfer-postgresql.sql", "rm -f /tmp/dockge-transfer-postgresql.sql" ],
                mysql: [ "(mariadb-dump --all-databases --single-transaction || mysqldump --all-databases --single-transaction) > /tmp/dockge-transfer-mysql.sql && test -s /tmp/dockge-transfer-mysql.sql", "rm -f /tmp/dockge-transfer-mysql.sql" ],
                redis: [ "redis-cli BGSAVE && while redis-cli INFO persistence | grep -q 'rdb_bgsave_in_progress:1'; do sleep 1; done", "true" ],
                sqlite: [ "db=${DOCKGE_SQLITE_PATH:?Set DOCKGE_SQLITE_PATH}; sqlite3 \"$db\" 'PRAGMA wal_checkpoint(TRUNCATE);' && sqlite3 \"$db\" \".backup '/tmp/dockge-transfer.sqlite'\" && test -s /tmp/dockge-transfer.sqlite", "rm -f /tmp/dockge-transfer.sqlite" ],
            };
            if (profiles[this.applicationProfile]) {
                if (this.applicationProfile === "sqlite") {
                    this.consistencyMode = "hooks";
                }
                [ this.preHook, this.postHook ] = profiles[this.applicationProfile];
            }
            this.invalidatePreflight();
        },
        async runPreflight() {
            this.preflightLoading = true;
            this.operationError = "";
            try {
                this.targetName = this.targetName.trim().toLowerCase();
                const response = await this.emitAgent(this.targetEndpoint, "preflightStackTransfer", this.request());
                if (!response.ok) {
                    throw new Error(this.$t(response.msg));
                }
                this.issues = response.data.issues;
                this.mappedOverridePreview = response.data.mappedOverrideYAML || "";
                this.preflightSignature = this.currentSignature;
                if (this.issues.some(issue => issue.code === "device-missing") && this.$refs.targetComposeEditor) {
                    this.$refs.targetComposeEditor.open = true;
                }
            } catch (error) {
                this.operationError = error instanceof Error ? error.message : String(error);
            } finally {
                this.preflightLoading = false;
            }
        },
        async saveRules() {
            this.savingRules = true;
            try {
                const response = await this.emitAgent(this.targetEndpoint, "setStackTransferPathRules", this.endpoint, this.pathRules);
                if (!response.ok) {
                    throw new Error(this.$t(response.msg));
                }
                this.pathRules = response.data.map(rule => ({ ...rule }));
                this.applyRules();
                await this.runPreflight();
                this.$root.toastSuccess(this.$t("Saved"));
            } catch (error) {
                this.operationError = error instanceof Error ? error.message : String(error);
            } finally {
                this.savingRules = false;
            }
        },
        async executeTransfer() {
            if (!this.canTransfer) {
                return;
            }
            this.transferring = true;
            this.operationError = "";
            try {
                await this.transferRequiredImages();
                await this.transferRequiredRegistryCredentials();
                if (this.operation === "replicate") {
                    await this.executeReplication();
                    return;
                }
                if (this.operation === "move") {
                    const sourceState = await this.emitAgent(this.endpoint, "analyzeStackTransfer", this.stack.name, this.endpoint);
                    if (!sourceState.ok) {
                        throw new Error(this.$t(sourceState.msg));
                    }
                    this.sourceRunningServices = sourceState.data.runningServices || [];
                }
                if (this.overwriteExisting && !confirm(this.$t("stackTransfer.overwriteConfirm"))) {
                    return;
                }
                if (this.includeData) {
                    await this.executeDataTransfer();
                    return;
                }
                const response = await this.emitAgent(this.targetEndpoint, "importStackTransfer", this.request());
                if (!response.ok) {
                    throw new Error(this.$t(response.msg));
                }
                const result = response.data;
                if (this.operation === "move" && this.sourceRunningServices.length > 0) {
                    const stopped = await this.emitAgent(this.endpoint, "stopStack", this.stack.name);
                    if (!stopped.ok) {
                        const rollbackErrors = [];
                        if (this.deploy) {
                            try {
                                const deleted = await this.emitAgent(this.targetEndpoint, "deleteStack", this.targetName, { removeFiles: true,
                                    force: true });
                                if (!deleted.ok) {
                                    rollbackErrors.push(this.$t(deleted.msg));
                                }
                            } catch (error) {
                                rollbackErrors.push(error instanceof Error ? error.message : String(error));
                            }
                        }
                        try {
                            const restored = await this.emitAgent(this.endpoint, "restoreStackTransferSource", this.stack.name, this.sourceRunningServices);
                            if (!restored.ok) {
                                rollbackErrors.push(this.$t(restored.msg));
                            }
                        } catch (error) {
                            rollbackErrors.push(error instanceof Error ? error.message : String(error));
                        }
                        try {
                            await this.emitAgent(this.targetEndpoint, "completeStackTransferJob", result.job.id, false, stopped.msg || this.$t("stackTransfer.sourceStopFailed"));
                        } catch (error) {
                            rollbackErrors.push(error instanceof Error ? error.message : String(error));
                        }
                        const suffix = rollbackErrors.length ? ` (${rollbackErrors.join(" · ")})` : "";
                        throw new Error(`${this.$t(stopped.msg)}${suffix}`);
                    }
                }
                if (this.operation === "move") {
                    await this.emitAgent(this.targetEndpoint, "completeStackTransferJob", result.job.id, true, "");
                    await this.registerPendingMove();
                }
                this.result = result;
                this.preflightSignature = "";
                this.$root.emitAgent(this.targetEndpoint, "requestStackList", () => {});
                this.$emit("completed", { endpoint: this.targetEndpoint,
                    name: this.targetName,
                    operation: this.operation });
            } catch (error) {
                this.operationError = error instanceof Error ? error.message : String(error);
            } finally {
                this.transferring = false;
            }
        },
        async transferRequiredImages() {
            if (!this.transferImages || this.copyableImages.length === 0) {
                return;
            }
            if (!this.directRepository?.id) {
                throw new Error(this.$t("stackTransfer.imageTransferUnavailable"));
            }
            const images = [ ...this.copyableImages ];
            for (const image of images) {
                const exported = await this.emitAgentLong(this.endpoint, "exportStackImage", image, this.directRepository.id);
                if (!exported.ok) {
                    throw new Error(this.$t(exported.msg));
                }
                try {
                    const imported = await this.emitAgentLong(this.targetEndpoint, "importStackImage", this.directRepository.id, exported.data);
                    if (!imported.ok) {
                        throw new Error(this.$t(imported.msg));
                    }
                } finally {
                    await this.emitAgent(this.endpoint, "forgetStackTransferSnapshots", this.directRepository.id, [ exported.data.snapshotId ]).catch(() => {});
                }
            }
            const verificationRequest = this.request();
            verificationRequest.imageTransfer = [];
            const verified = await this.emitAgent(this.targetEndpoint, "preflightStackTransfer", verificationRequest);
            if (!verified.ok) {
                throw new Error(this.$t(verified.msg));
            }
            this.issues = verified.data.issues;
            const blocking = this.issues.find(issue => issue.severity === "error" && (issue.scope === "save" || this.deploy || this.includeData));
            if (blocking) {
                throw new Error(this.issueText(blocking));
            }
        },
        async transferRequiredRegistryCredentials() {
            if (!this.transferRegistryAccess || this.requiredRegistryAccess.length === 0) {
                return;
            }
            for (const registry of this.requiredRegistryAccess) {
                const imported = await new Promise(resolve => this.$root.getSocket().emit("transferStackRegistryCredential", this.endpoint, this.targetEndpoint, registry, resolve));
                if (!imported.ok) {
                    throw new Error(this.$t(imported.msg));
                }
            }
            const verificationRequest = this.request();
            verificationRequest.registryCredentialTransfer = [];
            const verified = await this.emitAgent(this.targetEndpoint, "preflightStackTransfer", verificationRequest);
            if (!verified.ok) {
                throw new Error(this.$t(verified.msg));
            }
            this.issues = verified.data.issues;
            const blocking = this.issues.find(issue => issue.severity === "error" && (issue.scope === "save" || this.deploy || this.includeData));
            if (blocking) {
                throw new Error(this.issueText(blocking));
            }
        },
        async executeReplication() {
            if (!this.repositoryId) {
                throw new Error(this.$t("stackReplication.repositoryRequired"));
            }
            this.transferPhase = "replication";
            const saved = await new Promise(resolve => this.$root.getSocket().emit("saveStackReplication", {
                id: this.replicationId || undefined,
                sourceEndpoint: this.endpoint,
                sourceStackName: this.stack.name,
                targetEndpoint: this.targetEndpoint,
                targetName: this.targetName.trim().toLowerCase(),
                repositoryId: this.repositoryId,
                sourceBaseUrl: this.endpoint ? this.$root.agentList[this.endpoint]?.url : window.location.origin,
                intervalMinutes: this.replicationInterval,
                storageMode: this.replicationStorageMode,
                retentionCount: this.replicationRetention,
                mappings: this.mappings,
                consistency: this.dataPolicy(),
                restoreTestEnabled: this.restoreTestEnabled,
                restoreTestIntervalHours: this.restoreTestIntervalHours,
                restoreTestStartContainers: this.restoreTestStartContainers,
                targetComposeYAML: this.targetComposeYAML === this.sourceComposeYAML ? undefined : this.targetComposeYAML,
                targetComposeENV: this.targetComposeENV === this.sourceComposeENV ? undefined : this.targetComposeENV,
                targetComposeOverrideYAML: this.targetComposeOverrideYAML === this.sourceComposeOverrideYAML ? undefined : this.targetComposeOverrideYAML,
                enabled: true,
            }, resolve));
            if (!saved.ok) {
                throw new Error(this.$t(saved.msg));
            }
            this.replicationId = saved.data.id;
            const synchronized = await new Promise(resolve => this.$root.getSocket().emit("runStackReplication", saved.data.id, resolve));
            if (!synchronized.ok) {
                throw new Error(this.$t(synchronized.msg));
            }
            this.result = { job: { id: saved.data.id } };
            this.preflightSignature = "";
            this.$emit("completed", { endpoint: this.targetEndpoint,
                name: this.targetName,
                operation: "replicate" });
        },
        async executeDataTransfer() {
            const storageKey = "dockge-active-stack-transfer";
            const savedState = JSON.parse(localStorage.getItem(storageKey) || "null");
            const matches = savedState?.sourceEndpoint === this.endpoint && savedState?.sourceStackName === this.stack.name && savedState?.targetEndpoint === this.targetEndpoint && savedState?.targetName === this.targetName && savedState?.operation === this.operation;
            const state = matches ? savedState : { transferId: `transfer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
                sourceEndpoint: this.endpoint,
                sourceStackName: this.stack.name,
                targetEndpoint: this.targetEndpoint,
                targetName: this.targetName,
                operation: this.operation };
            const transferId = state.transferId;
            let targetJobId = state.targetJobId || "";
            let sourceSnapshotCreated = Boolean(state.snapshot);
            const persist = () => localStorage.setItem(storageKey, JSON.stringify(state));
            persist();
            try {
                this.transferPhase = this.operation === "move" ? "initialSnapshot" : "snapshot";
                const snapshot = await this.emitAgentLong(this.endpoint, "createStackTransferDataSnapshot", {
                    transferId,
                    stackName: this.stack.name,
                    repositoryId: this.repositoryId,
                    mappings: this.mappings,
                    policy: this.dataPolicy(),
                    phase: this.operation === "move" ? "initial" : "copy",
                });
                if (!snapshot.ok) {
                    throw new Error(this.$t(snapshot.msg));
                }
                sourceSnapshotCreated = true;
                state.snapshot = snapshot;
                persist();

                this.transferPhase = "initialRestore";
                const staged = targetJobId ? { ok: true,
                    data: { jobId: targetJobId } } : await this.emitAgentLong(this.targetEndpoint, "stageStackTransferDataTarget", {
                    transferId,
                    repositoryId: this.repositoryId,
                    snapshotId: snapshot.data.snapshotId,
                    transfer: this.request(),
                });
                if (!staged.ok) {
                    throw new Error(this.$t(staged.msg));
                }
                targetJobId = staged.data.jobId;
                state.targetJobId = targetJobId;
                persist();
                this.watchJob(targetJobId);

                if (this.operation === "move") {
                    this.transferPhase = "finalSnapshot";
                    const finalSnapshot = state.finalSnapshot || await this.emitAgentLong(this.endpoint, "finalizeStackTransferDataSource", transferId);
                    if (!finalSnapshot.ok) {
                        throw new Error(this.$t(finalSnapshot.msg));
                    }
                    state.finalSnapshot = finalSnapshot;
                    persist();
                    this.transferPhase = "finalRestore";
                    const finalized = await this.emitAgentLong(this.targetEndpoint, "finalizeStackTransferDataTarget", {
                        transferId,
                        repositoryId: this.repositoryId,
                        snapshotId: finalSnapshot.data.snapshotId,
                        transfer: this.request(),
                    }, targetJobId);
                    if (!finalized.ok) {
                        throw new Error(this.$t(finalized.msg));
                    }
                }

                this.transferPhase = "cleanup";
                const completed = await this.emitAgentLong(this.endpoint, "completeStackTransferDataSource", transferId, true);
                if (!completed.ok) {
                    throw new Error(this.$t(completed.msg));
                }
                if (this.operation === "move") {
                    await this.registerPendingMove();
                }
                this.result = { job: { id: targetJobId } };
                localStorage.removeItem(storageKey);
                this.preflightSignature = "";
                this.$root.emitAgent(this.targetEndpoint, "requestStackList", () => {});
                this.$emit("completed", { endpoint: this.targetEndpoint,
                    name: this.targetName,
                    operation: this.operation });
            } catch (error) {
                if (targetJobId && this.operation === "move") {
                    await this.emitAgentLong(this.targetEndpoint, "rollbackStackTransferDataTarget", this.targetName, targetJobId).catch(() => {});
                }
                if (sourceSnapshotCreated) {
                    await this.emitAgentLong(this.endpoint, "completeStackTransferDataSource", transferId, false).catch(() => {});
                }
                throw error;
            } finally {
                this.transferPhase = "";
                window.clearInterval(this.jobTimer);
                this.jobTimer = null;
            }
        },
        watchJob(jobId) {
            const load = () => this.$root.emitAgent(this.targetEndpoint, "listStackTransferJobs", response => {
                if (response?.ok) {
                    this.currentJob = response.data.find(job => job.id === jobId) || null;
                }
            });
            load();
            window.clearInterval(this.jobTimer);
            this.jobTimer = window.setInterval(load, 2000);
        },
        registerPendingMove() {
            return new Promise((resolve, reject) => this.$root.getSocket().emit("savePendingStackMove", {
                sourceEndpoint: this.endpoint,
                sourceStackName: this.stack.name,
                targetEndpoint: this.targetEndpoint,
                targetName: this.targetName,
                runningServices: this.sourceRunningServices,
                dataTransfer: this.includeData,
            }, response => response?.ok ? resolve(response.data) : reject(new Error(this.$t(response?.msg || "Error")))));
        },
        formatBytes(value) {
            if (value === null || value === undefined) {
                return "—";
            }
            const units = [ "B", "KB", "MB", "GB", "TB" ];
            let size = Number(value);
            let unit = 0;
            while (size >= 1024 && unit < units.length - 1) {
                size /= 1024;
                unit++;
            }
            return `${new Intl.NumberFormat(this.$i18n.locale, { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(size)} ${units[unit]}`;
        },
        confidenceClass(confidence) {
            return { high: "bg-success",
                medium: "bg-warning text-dark",
                manual: "bg-danger" }[confidence] || "bg-secondary";
        },
        normalizePrefix(value) {
            return value.trim().replace(/\/+$/, "") || "/";
        },
        issueText(issue) {
            const key = `stackTransfer.issue.${issue.code}`;
            const params = { ...(issue.params || {}) };
            if ([ "space-available", "space-insufficient", "space-incomplete" ].includes(issue.code)) {
                params.available = this.formatBytes(Number(params.available));
                params.required = this.formatBytes(Number(params.required));
            }
            const translated = this.$t(key, params);
            return translated === key ? issue.message : translated;
        },
    },
};
</script>

<style scoped lang="scss">
.transfer-mapping-table {
    min-width: 900px;
    code { white-space: normal; }
}
.transfer-files { display: flex; align-items: center; flex-wrap: wrap; gap: .45rem; }
.transfer-rules-summary { cursor: pointer; font-weight: 600; }
.transfer-issues { display: grid; gap: .4rem; }
.transfer-issue { display: flex; align-items: center; border-radius: var(--radius-sm); padding: .55rem .75rem; }
.transfer-issue-success { background: var(--success-soft); color: var(--success); }
.transfer-issue-warning { background: var(--warning-soft); color: var(--warning); }
.transfer-issue-error { background: var(--danger-soft); color: var(--danger); }
.transfer-operation-error {
    max-height: min(32rem, 45vh);
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    border-radius: .5rem;
    border: 1px solid rgba(220, 53, 69, .35);
    background: #fff1f2;
    color: #9f2030;
    font-family: var(--bs-font-monospace);
    font-size: .8rem;
    line-height: 1.45;
}
.transfer-override-preview { max-height: 260px; overflow: auto; border-radius: var(--radius-sm); padding: .75rem; background: var(--bg-raised); font-size: var(--fs-sm); }
.target-compose-editor { min-height: 8rem; resize: vertical; font-family: var(--font-mono); font-size: var(--fs-md); line-height: 1.45; }
</style>

<style lang="scss">
.stack-transfer-modal .modal-body {
    max-height: 85vh;
    overflow-y: auto;
}

.stack-transfer-modal {
    .modal-title,
    .form-label,
    .form-check-label,
    h5,
    .transfer-files strong,
    .transfer-rules-summary,
    .fw-semibold {
        color: var(--text-color);
    }

    .form-text,
    .text-muted {
        color: var(--text-muted) !important;
    }

    .form-check-input:disabled ~ .form-check-label {
        color: var(--text-muted);
        opacity: 1;
    }

    .transfer-mapping-table code {
        color: var(--text-muted);
    }

    .transfer-mapping-table {
        --bs-table-bg: #111720;
        --bs-table-color: #dce5ee;
        --bs-table-border-color: #34404d;
        --bs-table-striped-bg: #151d27;
        --bs-table-hover-bg: #19232e;
    }

    .transfer-image-option {
        border-color: #6c5422;
        background: #211a0c;
        color: #ffe29a;

        .form-check-label {
            color: #ffe29a;
        }

        .form-text {
            color: #d8c58f !important;
        }
    }

    .transfer-operation-error {
        border-color: rgba(255, 107, 122, .35);
        background: #241116;
        color: #ff8f9c;
    }
}
</style>
