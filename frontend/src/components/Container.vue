<template>
    <div class="shadow-box big-padding mb-3 container" :class="{ 'service-readonly': !isEditMode }">
        <div class="row">
            <div class="col-12">
                <h4>{{ name }}</h4>
                <p v-if="!isEditMode && rollingState" class="small text-warning" role="status">
                    {{ $t(rollingState.phase === 'cancelled' ? 'serviceRollout.cancelled' : rollingState.attention ? 'serviceRollout.recoveryAttention' : ['preparing', 'cancelling'].includes(rollingState.phase) ? 'serviceRollout.recovering' : 'serviceRollout.pending') }}
                </p>
                <AdvancedDeployment v-if="!isEditMode && $root.userAccess?.role === 'admin'" :endpoint="endpoint" :stack="stackName" :name="name" :service="service" :supported="stack?.supportsAdvancedRollout === true" />
                <div class="image mb-2">
                    <span class="me-1">{{ imageName }}:</span><span class="tag">{{ imageTag }}</span>
                    <a
                        v-if="registryUrl"
                        :href="registryUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="image-registry-link ms-2"
                        :title="registryUrl"
                    >
                        <font-awesome-icon icon="external-link-square-alt" />
                    </a>
                    <span v-if="imageUpdate" class="container-image-update ms-2" :title="imageUpdateTitle">
                        <font-awesome-icon icon="arrow-circle-up" class="me-1" />{{ $t("containerImageUpdateAvailable") }}
                    </span>
                    <ImageVersionPreview v-if="!isEditMode && previewImage && $root.userAccess?.role === 'admin'" :key="JSON.stringify([endpoint, stackName, previewImage])" :image="previewImage" :stack="stackName" :endpoint="endpoint" />
                </div>
                <div v-if="!isEditMode && autoUpdate" class="container-auto-update mb-2">
                    <label class="container-auto-update-label" :for="`auto-update-${name}`">
                        {{ $t("watcher.status.autoUpdate") }}
                    </label>
                    <select
                        :id="`auto-update-${name}`"
                        class="form-select form-select-sm container-auto-update-select"
                        :value="autoUpdate.mode"
                        :disabled="autoUpdateSaving"
                        @change="changeAutoUpdateMode"
                    >
                        <option value="inherit">{{ $t("watcher.status.auInherit") }} ({{ $t(autoUpdate.defaultMode === "immediate" ? "watcher.status.auImmediate" : autoUpdate.defaultMode === "scheduled" ? "watcher.status.auScheduled" : "watcher.status.auOff") }})</option>
                        <option value="off">{{ $t("watcher.status.auOff") }}</option>
                        <option value="ignored">{{ $t("watcher.status.auIgnored") }}</option>
                        <option value="immediate">{{ $t("watcher.status.auImmediate") }}</option>
                        <option value="scheduled">{{ $t("watcher.status.auScheduled") }}</option>
                    </select>
                    <input
                        v-if="autoUpdate.mode === 'scheduled'"
                        type="time"
                        class="form-control form-control-sm container-auto-update-time"
                        :value="autoUpdate.time"
                        :disabled="autoUpdateSaving"
                        @change="changeAutoUpdateTime"
                    />
                    <span v-if="autoUpdate.updating" class="container-auto-update-state updating">
                        <font-awesome-icon icon="spinner" spin /> {{ $t("watcher.status.auUpdating") }}
                    </span>
                    <span v-else-if="autoUpdate.pending" class="container-auto-update-state pending">
                        {{ $t("watcher.status.auPending") }}
                    </span>
                </div>
                <div v-if="!isEditMode" class="service-status-line">
                    <span class="badge me-1" :class="bgStyle">{{ status }}</span>

                    <a v-for="port in (ports ?? envsubstService.ports)" :key="port" :href="parsePort(port).url || undefined" :title="portLinkAddressMode === 'ip' && !parsePort(port).url ? $t('portLinks.missingIp') : undefined" target="_blank" rel="noopener noreferrer">
                        <span class="badge me-1 bg-secondary">{{ parsePort(port).display }}</span>
                    </a>

                    <span v-if="startedAt" class="container-started-at ms-1">
                        <font-awesome-icon icon="rotate" />
                        {{ relativeTime(startedAt) }}
                    </span>
                    <ContainerStatsBadge v-if="showResourceStats" :stack-name="statsStackName || stackName" :service-name="name" :endpoint="endpoint || ''" />
                </div>
                <div v-if="!isEditMode && (volumeLoading || volumeUsage.length > 0)" class="container-volumes mt-2">
                    <div class="container-volumes-title">
                        <span>
                            <font-awesome-icon icon="hard-drive" class="me-1" />{{ $t("stackVolumeUsage") }}
                            <span v-if="volumeLoading" class="spinner-border spinner-border-sm ms-1" />
                        </span>
                        <button
                            type="button"
                            class="btn btn-sm btn-link container-volume-refresh"
                            :title="$t('refresh')"
                            :disabled="volumeLoading"
                            @click="$emit('refresh-volume-usage')"
                        >
                            <font-awesome-icon icon="sync" />
                        </button>
                    </div>
                    <div
                        v-for="volume in volumeUsage"
                        :key="JSON.stringify([volume.source, volume.destination, volume.name])"
                        class="container-volume-row"
                        :title="volume.source"
                    >
                        <button type="button" class="btn btn-sm btn-normal container-volume-browse" :aria-label="$t('volumeBrowseMount', { path: volume.destination })" @click="openVolumeBrowser(volume.destination)">
                            <font-awesome-icon icon="folder-open" class="me-1" />{{ $t('volumeBrowse') }}
                        </button>
                        <code>{{ volume.destination }}</code>
                        <VolumeHostPath
                            :source="volume.source"
                            :name="volume.type === 'volume' ? volume.name : ''"
                        />
                        <strong>
                            <template v-if="volume.size !== null">{{ formatBytes(volume.size) }}</template>
                            <template v-else>{{ $t("notAvailableShort") }}</template>
                        </strong>
                    </div>
                </div>
                <div v-if="!isEditMode" class="container-action-bar mt-3" :class="{ 'container-action-bar--labeled': containerActionLabels }">
                    <button v-if="status !== 'running' && status !== 'healthy'" class="btn btn-sm btn-primary container-action" :title="$t('containerActionHelp.start')" :aria-label="$t('startStack')" :disabled="actionProcessing" @click="runAction('start')"><font-awesome-icon icon="play" /><span>{{ $t("startStack") }}</span></button>
                    <button v-if="status === 'running' || status === 'healthy'" class="btn btn-sm btn-normal container-action" :title="$t('containerActionHelp.stop')" :aria-label="$t('stopStack')" :disabled="actionProcessing" @click="runAction('stop')"><font-awesome-icon icon="stop" /><span>{{ $t("stopStack") }}</span></button>
                    <button class="btn btn-sm btn-normal container-action" :title="$t('containerActionHelp.restart')" :aria-label="$t('restartStack')" :disabled="actionProcessing" @click="runAction('restart')"><font-awesome-icon icon="arrows-rotate" /><span>{{ $t("restartStack") }}</span></button>
                    <button class="btn btn-sm btn-normal container-action" :title="$t('containerActionHelp.update')" :aria-label="$t('updateStack')" :disabled="actionProcessing" @click="runAction('update')"><font-awesome-icon icon="cloud-arrow-down" /><span>{{ $t("updateStack") }}</span></button>
                    <button class="btn btn-sm btn-normal container-action" :title="$t('containerActionHelp.recreate')" :aria-label="$t('recreateStack')" :disabled="actionProcessing" @click="runAction('recreate')"><font-awesome-icon icon="recycle" /><span>{{ $t("recreateStack") }}</span></button>
                    <button class="btn btn-sm container-action" :class="showSchedule ? 'btn-primary' : 'btn-normal'" :title="$t('containerActionHelp.schedule')" :aria-label="$t('stackScheduler.action')" @click="showSchedule = !showSchedule"><font-awesome-icon icon="calendar-days" /><span>{{ $t("stackScheduler.action") }}</span></button>
                    <button type="button" class="btn btn-sm btn-normal container-action" :title="$t('serviceHealthcheck.configure') + (service.healthcheck ? ` · ${$t('serviceHealthcheck.configured')}` : '')" :aria-label="$t('serviceHealthcheck.configure')" @click="$emit('edit-healthcheck')"><font-awesome-icon icon="heartbeat" /><span>{{ $t("serviceHealthcheck.action") }}</span></button>
                    <button class="btn btn-sm container-action" :class="containerActionLabels ? 'btn-primary' : 'btn-normal'" :title="$t('containerActionHelp.labels')" :aria-label="$t('stackActionLabels')" @click="$emit('container-action-labels-change', !containerActionLabels)"><font-awesome-icon icon="list" /><span>{{ $t("stackActionLabels") }}</span></button>
                    <ContainerFiles v-if="$root.userAccess?.role === 'admin'" :stack-name="stackName" :service-name="name" :endpoint="endpoint" :show-labels="containerActionLabels" />
                    <router-link class="btn btn-sm btn-normal container-action" :to="terminalRouteLink" :title="$t('containerActionHelp.terminal')" :aria-label="$t('terminal')" disabled=""><font-awesome-icon icon="terminal" /><span>{{ $t("terminal") }}</span></router-link>
                    <a v-if="dozzleUrl" class="btn btn-sm btn-normal container-action" :href="dozzleContainerUrl" :title="$t('containerActionHelp.dozzle')" target="_blank" rel="noopener noreferrer" aria-label="Dozzle"><font-awesome-icon icon="stream" /><span>Dozzle</span></a>
                </div>
                <component :is="$root.compactInterface ? 'details' : 'div'" v-if="!isEditMode && instances.length" class="container-instances mt-3">
                    <component :is="$root.compactInterface ? 'summary' : 'div'" class="container-instances-heading">{{ $t("containerInstance.heading") }}<span v-if="$root.compactInterface"> · {{ instances.length }}</span></component>
                    <router-link
                        v-for="instance in instances"
                        :key="instance.id"
                        :to="instanceDetailsRoute(instance.id)"
                        class="container-instance-row"
                    >
                        <span class="container-instance-name">{{ instance.name }}</span>
                        <span class="badge" :class="instance.health === 'unhealthy' ? 'bg-danger' : instance.state === 'running' ? 'bg-primary' : 'bg-secondary'">{{ instance.health || instance.state }}</span>
                        <code>{{ instance.id.slice(0, 12) }}</code>
                        <font-awesome-icon icon="chevron-right" />
                    </router-link>
                </component>
                <div v-if="!isEditMode && showSchedule" class="container-schedule mt-3">
                    <StackScheduleEditor :stack-name="`${stackName}::${name}`" compact :show-heading="false" />
                </div>
            </div>
        </div>

        <VolumeBrowser
            v-if="!isEditMode"
            ref="volumeBrowser"
            :stack-name="stackName"
            :service-name="name"
            :endpoint="endpoint"
        />

        <div v-if="isEditMode" class="mt-2">
            <button type="button" class="btn btn-normal me-2" @click="openServiceConfig">
                <font-awesome-icon icon="edit" />
                {{ $t("Edit") }}
            </button>
            <button type="button" class="btn btn-normal me-2" @click="openHealthcheckConfig">
                <font-awesome-icon icon="heartbeat" class="me-1" />{{ $t("serviceHealthcheck.configure") }}
                <span v-if="service.healthcheck" class="ms-1">· {{ $t("serviceHealthcheck.configured") }}</span>
            </button>
            <button v-if="false" class="btn btn-normal me-2">{{ $t("rename") }}</button>
            <button class="btn btn-danger me-2" @click="remove">
                <font-awesome-icon icon="trash" />
                {{ $t("deleteContainer") }}
            </button>
        </div>

        <transition name="slide-fade" appear>
            <div v-if="isEditMode && showConfig" class="config mt-3">
                <!-- Image -->
                <div class="mb-4">
                    <label class="form-label">
                        {{ $t("dockerImage") }}
                    </label>
                    <div class="input-group mb-3">
                        <input
                            v-model="service.image"
                            class="form-control"
                            list="image-datalist"
                        />
                    </div>

                    <!-- TODO: Search online: https://hub.docker.com/api/content/v1/products/search?q=louislam%2Fuptime&source=community&page=1&page_size=4 -->
                    <datalist id="image-datalist">
                        <option value="louislam/uptime-kuma:1" />
                    </datalist>
                    <div class="form-text"></div>
                </div>

                <div class="service-behaviour mb-4">
                    <h5>{{ $t("serviceBehaviour.title") }}</h5>
                    <div class="form-check mb-3">
                        <input :id="`repair-network-${name}`" v-model="repairServiceNetwork" class="form-check-input" type="checkbox" />
                        <label class="form-check-label" :for="`repair-network-${name}`">{{ $t("serviceBehaviour.repairNetwork") }}</label>
                        <div class="form-text">{{ $t("serviceBehaviour.repairNetworkHelp") }}</div>
                    </div>
                    <div class="form-check mb-3">
                        <input :id="`ignore-status-${name}`" v-model="ignoreServiceStatus" class="form-check-input" type="checkbox" />
                        <label class="form-check-label" :for="`ignore-status-${name}`">
                            {{ $t("serviceBehaviour.ignoreStatus") }}
                        </label>
                        <div class="form-text">{{ $t("serviceBehaviour.ignoreStatusHelp") }}</div>
                    </div>
                    <div class="form-check">
                        <input :id="`check-image-updates-${name}`" v-model="checkServiceImageUpdates" class="form-check-input" type="checkbox" />
                        <label class="form-check-label" :for="`check-image-updates-${name}`">
                            {{ $t("serviceBehaviour.checkImageUpdates") }}
                        </label>
                        <div class="form-text">{{ $t("serviceBehaviour.checkImageUpdatesHelp") }}</div>
                    </div>
                </div>

                <AdvancedDeployment v-if="$root.userAccess?.role === 'admin'" :endpoint="endpoint" :stack="stackName" :name="name" :service="service" :supported="stack?.supportsAdvancedRollout === true || ($parent.$parent.isAdd && !$parent.$parent.endpoint)" edit />
                <ServiceResourceLimits :service="service" @apply="jsonObject.services[name] = $event" />
                <PostUpdateOptions :id="`post-update-${name}`" :services="{ [name]: service }" :supported="stack?.supportsPostUpdateCleanup === true || ($parent.$parent.isAdd && !$parent.$parent.endpoint)" />

                <div class="mb-4">
                    <div class="form-check">
                        <input :id="`rollout-${name}`" v-model="rollingUpdate" :disabled="!rollingUpdateSupported || (!rollingUpdate && !hasRollingRelay && !nativeRolloutAvailable)" type="checkbox" class="form-check-input" />
                        <label :for="`rollout-${name}`" class="form-check-label">{{ $t(hasRollingRelay ? "serviceRollout.title" : "serviceRollout.native") }}</label>
                    </div>
                    <p class="form-text">{{ $t("serviceRollout.help") }}</p>
                    <p class="form-text">{{ $t("serviceRollout.draining") }}</p>
                    <p v-if="!rollingUpdateSupported" class="text-warning small">{{ $t("serviceRollout.unsupported") }}</p>
                    <p class="text-warning small">{{ $t("serviceRollout.warning") }}</p>
                    <div v-if="rollingUpdateSupported && !hasRollingRelay" class="d-flex flex-wrap gap-2 align-items-center">
                        <label :for="`relay-port-${name}`">{{ $t("serviceRollout.relayPort") }}</label>
                        <input :id="`relay-port-${name}`" v-model="relayPort" type="number" min="1" max="65535" class="form-control form-control-sm" style="width: 7rem" />
                        <button type="button" class="btn btn-sm btn-normal" @click="prepareRelay">{{ $t("serviceRollout.relayAdd") }}</button>
                    </div>
                    <p class="form-text">{{ $t("serviceRollout.relayHelp") }}</p>
                </div>

                <div ref="healthcheckPanel" class="service-healthcheck mb-4">
                    <h5>{{ $t("serviceHealthcheck.title") }}</h5>
                    <p class="form-text mb-2">{{ $t("serviceHealthcheck.help") }}</p>
                    <p v-if="service.healthcheck" class="form-text mb-2">{{ $t("serviceHealthcheck.existing") }}</p>
                    <code v-if="service.healthcheck" class="service-healthcheck-preview mb-2">{{ existingHealthcheckPreview }}</code>
                    <div v-if="healthcheckProposal" class="form-text mb-2">
                        {{ healthcheckProposal.ambiguous ? $t("serviceHealthcheck.ambiguous", { ports: healthcheckProposal.candidates.join(", ") }) : $t("serviceHealthcheck.suggested") }}
                        <button type="button" class="btn btn-sm btn-normal ms-2" @click="useHealthcheckSuggestion">{{ $t("serviceHealthcheck.useSuggestion") }}</button>
                    </div>
                    <div class="d-flex flex-wrap gap-2 mb-2">
                        <select v-model="healthcheckMethod" class="form-select form-select-sm service-healthcheck-method" :aria-label="$t('serviceHealthcheck.method')">
                            <option value="http">{{ $t("serviceHealthcheck.http") }}</option>
                            <option value="tcp">{{ $t("serviceHealthcheck.tcp") }}</option>
                        </select>
                        <input v-model.trim="healthcheckTarget" type="text" class="form-control form-control-sm service-healthcheck-target" :placeholder="healthcheckMethod === 'http' ? 'http://127.0.0.1:8080/health' : '8080'" :aria-label="$t('serviceHealthcheck.target')" />
                    </div>
                    <p class="form-text mb-2">{{ $t("serviceHealthcheck.internalPort") }}</p>
                    <p class="form-text text-warning mb-2">{{ $t("serviceHealthcheck.binaryWarning") }}</p>
                    <p class="form-text mb-2">{{ $t("serviceHealthcheck.imageOverride") }}</p>
                    <code v-if="healthcheckPreview" class="service-healthcheck-preview">{{ healthcheckPreview.test[1] }}</code>
                    <p v-else-if="healthcheckTarget" class="form-text text-danger">{{ $t(`serviceHealthcheck.${healthcheckMethod === 'http' ? 'invalidUrl' : 'invalidPort'}`) }}</p>
                    <div class="d-flex flex-wrap gap-2 mt-2">
                        <button type="button" class="btn btn-sm btn-primary" :disabled="!healthcheckPreview" @click="applyServiceHealthcheck">{{ $t(service.healthcheck ? "serviceHealthcheck.replace" : "serviceHealthcheck.add") }}</button>
                        <button v-if="service.healthcheck" type="button" class="btn btn-sm btn-normal" @click="removeServiceHealthcheck">{{ $t("serviceHealthcheck.remove") }}</button>
                    </div>
                    <p class="form-text mt-2 mb-0">{{ $t("serviceHealthcheck.saveHint") }}</p>
                </div>

                <!-- Ports -->
                <div class="mb-4">
                    <label class="form-label">
                        {{ $t("port", 2) }}
                    </label>
                    <ArrayInput name="ports" :display-name="$t('port')" placeholder="HOST:CONTAINER" />
                </div>

                <!-- Volumes -->
                <div class="mb-4">
                    <label class="form-label">
                        {{ $t("volume", 2) }}
                    </label>
                    <ArrayInput name="volumes" :endpoint="endpoint" :display-name="$t('volume')" placeholder="HOST:CONTAINER" />
                </div>

                <!-- Restart Policy -->
                <div class="mb-4">
                    <label class="form-label">
                        {{ $t("restartPolicy") }}
                    </label>
                    <select v-model="service.restart" class="form-select">
                        <option value="always">{{ $t("restartPolicyAlways") }}</option>
                        <option value="unless-stopped">{{ $t("restartPolicyUnlessStopped") }}</option>
                        <option value="on-failure">{{ $t("restartPolicyOnFailure") }}</option>
                        <option value="no">{{ $t("restartPolicyNo") }}</option>
                    </select>
                </div>

                <!-- Environment Variables -->
                <div class="mb-4">
                    <label class="form-label">
                        {{ $t("environmentVariable", 2) }}
                    </label>
                    <ArrayInput name="environment" :display-name="$t('environmentVariable')" placeholder="KEY=VALUE" />
                </div>

                <!-- Container Name -->
                <div v-if="false" class="mb-4">
                    <label class="form-label">
                        {{ $t("containerName") }}
                    </label>
                    <div class="input-group mb-3">
                        <input
                            v-model="service.container_name"
                            class="form-control"
                        />
                    </div>
                    <div class="form-text"></div>
                </div>

                <!-- Network -->
                <div class="mb-4">
                    <label class="form-label">
                        {{ $t("network", 2) }}
                    </label>

                    <div v-if="networkList.length === 0 && service.networks && service.networks.length > 0" class="text-warning mb-3">
                        {{ $t("NoNetworksAvailable") }}
                    </div>

                    <ArraySelect name="networks" :display-name="$t('network')" :placeholder="$t('Network name...')" :options="networkList" />
                </div>

                <!-- Depends on -->
                <div class="mb-4">
                    <label class="form-label">
                        {{ $t("dependsOn") }}
                    </label>
                    <ArrayInput name="depends_on" :display-name="$t('dependsOn')" :placeholder="$t(`containerName`)" />
                </div>
            </div>
        </transition>
    </div>
</template>

<script>
import { defineComponent } from "vue";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import { parseDockerPortLink, imageRegistryUrl, resolveEndpointHostname } from "../../../common/util-common";
import {
    composeLabelIsFalse,
    composeLabelIsTrue,
    composeLabelValue,
    LABEL_IMAGEUPDATES_CHECK,
    LABEL_STATUS_IGNORE,
    LABEL_NETWORK_REPAIR,
    setComposeLabel,
} from "../../../common/compose-labels";
import VolumeBrowser from "./VolumeBrowser.vue";
import VolumeHostPath from "./VolumeHostPath.vue";
import ImageVersionPreview from "./watcher/ImageVersionPreview.vue";
import ContainerFiles from "./ContainerFiles.vue";
import ContainerStatsBadge from "./ContainerStatsBadge.vue";
import StackScheduleEditor from "./StackScheduleEditor.vue";
import ServiceResourceLimits from "./ServiceResourceLimits.vue";
import AdvancedDeployment from "./AdvancedDeployment.vue";
import PostUpdateOptions from "./PostUpdateOptions.vue";
import { LABEL_ROLLOUT, rolloutEnabled, ROLLOUT_HEALTH_PREFIX } from "../../../common/service-rollout";
import { addRolloutRelay } from "../rollout-relay";
import { toRaw } from "vue";
import { buildServiceHealthcheck, proposeServiceHealthcheck } from "../service-healthcheck";

export default defineComponent({
    components: {
        ImageVersionPreview,
        FontAwesomeIcon,
        VolumeBrowser,
        VolumeHostPath,
        ContainerFiles,
        ContainerStatsBadge,
        StackScheduleEditor,
        ServiceResourceLimits,
        PostUpdateOptions,
        AdvancedDeployment,
    },
    props: {
        portLinkAddressMode: {
            type: String,
            default: "hostname",
        },
        portLinkIp: {
            type: String,
            default: "",
        },
        primaryHostname: {
            type: String,
            default: "",
        },
        name: {
            type: String,
            required: true,
        },
        isEditMode: {
            type: Boolean,
            default: false,
        },
        first: {
            type: Boolean,
            default: false,
        },
        status: {
            type: String,
            default: "N/A",
        },
        instances: {
            type: Array,
            default: () => [],
        },
        ports: {
            type: Array,
            default: null
        },
        startedAt: {
            type: String,
            default: null
        },
        previewImage: {
            type: String,
            default: "",
        },
        imageUpdate: {
            type: Object,
            default: null
        },
        autoUpdate: {
            type: Object,
            default: null
        },
        autoUpdateSaving: {
            type: Boolean,
            default: false
        },
        volumeUsage: {
            type: Array,
            default: () => []
        },
        volumeLoading: {
            type: Boolean,
            default: false
        },
        actionProcessing: {
            type: Boolean,
            default: false,
        },
        stackName: {
            type: String,
            default: "",
        },
        statsStackName: {
            type: String,
            default: "",
        },
        endpoint: {
            type: String,
            default: "",
        },
        showResourceStats: {
            type: Boolean,
            default: false,
        },
        dozzleUrl: {
            type: String,
            default: "",
        },
        containerActionLabels: {
            type: Boolean,
            default: false,
        },
        healthcheckOpenRequest: {
            type: Number,
            default: 0,
        },
    },
    emits: [
        "auto-update-change",
        "refresh-volume-usage",
        "service-action",
        "container-action-labels-change",
        "edit-healthcheck",
    ],
    data() {
        return {
            showConfig: false,
            relayPort: 8080,
            showSchedule: false,
            healthcheckMethod: "http",
            healthcheckTarget: "",
        };
    },
    computed: {

        healthcheckProposal() {
            return proposeServiceHealthcheck(this.service);
        },

        existingHealthcheckPreview() {
            const test = this.service.healthcheck?.test;
            return Array.isArray(test) ? test.join(" ") : typeof test === "string" ? test : JSON.stringify(this.service.healthcheck);
        },

        healthcheckPreview() {
            try {
                return buildServiceHealthcheck(this.healthcheckMethod, this.healthcheckTarget);
            } catch {
                return null;
            }
        },

        dozzleContainerUrl() {
            const base = this.dozzleUrl.replace(/\/$/, "");
            const containerName = this.service.container_name || `${this.stackName}-${this.name}-1`;
            return `${base}/show?name=${encodeURIComponent(containerName)}`;
        },

        networkList() {
            let list = [];
            for (const networkName in this.jsonObject.networks) {
                list.push(networkName);
            }
            return list;
        },

        bgStyle() {
            if (this.status === "running" || this.status === "healthy") {
                return "bg-primary";
            } else if (this.status === "unhealthy") {
                return "bg-danger";
            } else {
                return "bg-secondary";
            }
        },

        terminalRouteLink() {
            if (this.endpoint) {
                return {
                    name: "containerTerminalEndpoint",
                    params: {
                        endpoint: this.endpoint,
                        stackName: this.stackName,
                        serviceName: this.name,
                        type: "default",
                    },
                };
            } else {
                return {
                    name: "containerTerminal",
                    params: {
                        stackName: this.stackName,
                        serviceName: this.name,
                        type: "default",
                    },
                };
            }
        },

        stack() {
            return this.$parent.$parent.stack;
        },

        service() {
            if (!this.jsonObject.services[this.name]) {
                return {};
            }
            return this.jsonObject.services[this.name];
        },

        rollingUpdateSupported() {
            return this.stack?.supportsServiceRollout === true || (this.$parent.$parent.isAdd && !this.$parent.$parent.endpoint);
        },
        rollingState() {
            return this.stack?.rollingUpdates?.find(item => item.service === this.name && item.phase !== "completed");
        },
        hasRollingRelay() {
            return !!composeLabelValue(this.service.labels, "dockge.rollout.relay");
        },
        nativeRolloutAvailable() {
            return composeLabelIsTrue(this.service.labels, "traefik.enable");
        },

        rollingUpdate: {
            get() {
                return rolloutEnabled(this.service);
            },
            set(enabled) {
                if (!this.rollingUpdateSupported) {
                    return;
                }
                if (enabled && !window.confirm(this.$t("serviceRollout.confirm"))) {
                    return;
                }
                if (enabled && !this.hasRollingRelay) {
                    const test = this.service.healthcheck?.test;
                    if (!Array.isArray(test) || test[0] !== "CMD-SHELL" || typeof test[1] !== "string" || this.service.healthcheck.disable) {
                        window.alert(this.$t("serviceRollout.draining"));
                        return;
                    }
                    if (!test[1].startsWith(ROLLOUT_HEALTH_PREFIX)) {
                        this.service.healthcheck = { ...this.service.healthcheck,
                            test: [ "CMD-SHELL", ROLLOUT_HEALTH_PREFIX + "(" + test[1] + ")" ] };
                    }
                }
                setComposeLabel(this.service, LABEL_ROLLOUT, enabled ? "true" : null);
            },
        },

        repairServiceNetwork: {
            get() {
                return composeLabelIsTrue(this.service.labels, LABEL_NETWORK_REPAIR);
            },
            set(enabled) {
                setComposeLabel(this.service, LABEL_NETWORK_REPAIR, enabled ? "true" : null);
            },
        },

        ignoreServiceStatus: {
            get() {
                return composeLabelIsTrue(this.service.labels, LABEL_STATUS_IGNORE);
            },
            set(enabled) {
                setComposeLabel(this.service, LABEL_STATUS_IGNORE, enabled ? "true" : null);
            },
        },

        checkServiceImageUpdates: {
            get() {
                return !composeLabelIsFalse(this.service.labels, LABEL_IMAGEUPDATES_CHECK);
            },
            set(enabled) {
                setComposeLabel(this.service, LABEL_IMAGEUPDATES_CHECK, enabled ? null : "false");
            },
        },

        jsonObject() {
            return this.$parent.$parent.jsonConfig;
        },

        envsubstJSONConfig() {
            return this.$parent.$parent.envsubstJSONConfig;
        },

        envsubstService() {
            if (!this.envsubstJSONConfig.services[this.name]) {
                return {};
            }
            return this.envsubstJSONConfig.services[this.name];
        },

        imageName() {
            if (this.envsubstService.image) {
                return this.envsubstService.image.split(":")[0];
            } else {
                return "";
            }
        },

        imageTag() {
            if (this.envsubstService.image) {
                let tag = this.envsubstService.image.split(":")[1];

                if (tag) {
                    return tag;
                } else {
                    return "latest";
                }
            } else {
                return "";
            }
        },

        imageUpdateTitle() {
            if (!this.imageUpdate) {
                return "";
            }
            return `${this.imageUpdate.image}: ${this.$t("watcher.status.updateAvailable")}`;
        },

        registryUrl() {
            if (!this.envsubstService.image) {
                return null;
            }
            return imageRegistryUrl(this.envsubstService.image);
        },
    },
    watch: {
        healthcheckOpenRequest(request) {
            if (request > 0) {
                this.openHealthcheckConfig();
            }
        },
    },
    mounted() {
        if (this.first) {
            //this.showConfig = true;
        }
    },
    methods: {
        prepareRelay() {
            if (!this.rollingUpdateSupported || !window.confirm(this.$t("serviceRollout.relayConfirm"))) {
                return;
            }
            try {
                const next = addRolloutRelay(toRaw(this.jsonObject), this.name, Number(this.relayPort));
                this.jsonObject.services = next.services;
                this.jsonObject.volumes = next.volumes;
                this.jsonObject.networks = next.networks;
            } catch {
                window.alert(this.$t("serviceRollout.relayInvalid"));
            }
        },
        openHealthcheckConfig() {
            if (!this.showConfig) {
                this.openServiceConfig();
            }
            this.$nextTick(() => this.$refs.healthcheckPanel?.scrollIntoView({
                block: "center",
                behavior: "smooth",
            }));
        },
        openServiceConfig() {
            this.showConfig = !this.showConfig;
            if (this.showConfig && !this.healthcheckTarget) {
                this.useHealthcheckSuggestion();
            }
        },
        useHealthcheckSuggestion() {
            if (!this.healthcheckProposal) {
                return;
            }
            this.healthcheckMethod = this.healthcheckProposal.method;
            this.healthcheckTarget = this.healthcheckProposal.target;
        },
        applyServiceHealthcheck() {
            if (this.healthcheckPreview) {
                this.service.healthcheck = this.healthcheckPreview;
            }
        },
        removeServiceHealthcheck() {
            delete this.service.healthcheck;
        },
        instanceDetailsRoute(containerId) {
            return {
                name: this.endpoint ? "containerDetailsEndpoint" : "containerDetails",
                params: {
                    stackName: this.stackName,
                    containerId,
                    ...(this.endpoint ? { endpoint: this.endpoint } : {}),
                },
            };
        },
        changeAutoUpdateMode(event) {
            const mode = event.target.value;
            this.$emit("auto-update-change", {
                mode,
                time: mode === "scheduled" ? this.autoUpdate.time : undefined,
            });
        },
        runAction(action) {
            this.$emit("service-action", action);
        },
        changeAutoUpdateTime(event) {
            this.$emit("auto-update-change", {
                mode: "scheduled",
                time: event.target.value,
            });
        },
        parsePort(port) {
            const hostname = resolveEndpointHostname(this.endpoint, this.$root.agentList[this.endpoint]?.url, location.hostname, location.protocol, this.primaryHostname, this.portLinkAddressMode, this.portLinkIp);
            return parseDockerPortLink(port, hostname, this.portLinkAddressMode);
        },
        remove() {
            delete this.jsonObject.services[this.name];
        },
        openVolumeBrowser(destination = "") {
            this.$refs.volumeBrowser?.open(destination);
        },
        formatBytes(bytes) {
            if (bytes >= 1024 ** 4) {
                return (bytes / 1024 ** 4).toFixed(1) + " TB";
            }
            if (bytes >= 1024 ** 3) {
                return (bytes / 1024 ** 3).toFixed(1) + " GB";
            }
            if (bytes >= 1024 ** 2) {
                return Math.round(bytes / 1024 ** 2) + " MB";
            }
            if (bytes >= 1024) {
                return Math.round(bytes / 1024) + " KB";
            }
            return bytes + " B";
        },
        relativeTime(iso) {
            if (!iso) {
                return null;
            }
            const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
            if (diff < 60) {
                return this.$t("timeUnit.second", [ diff ]);
            }
            if (diff < 3600) {
                return this.$t("timeUnit.minute", [ Math.floor(diff / 60) ]);
            }
            if (diff < 86400) {
                return this.$t("timeUnit.hour", [ Math.floor(diff / 3600) ]);
            }
            return this.$t("timeUnit.day", [ Math.floor(diff / 86400) ]);
        },
    }
});
</script>

<style scoped lang="scss">
.container {
    .service-healthcheck-method {
        flex: 0 0 9rem;
        width: auto;
    }

    .service-healthcheck-target {
        flex: 1 1 14rem;
        min-width: 0;
    }

    .service-healthcheck-preview {
        display: block;
        max-width: 100%;
        padding: .5rem;
        border: 1px solid var(--border-color);
        border-radius: var(--radius-sm);
        overflow-wrap: anywhere;
        background: var(--bg-raised);
        color: var(--text-color);
    }

    .container-instances-heading {
        margin-bottom: .4rem;
        color: var(--text-muted);
        font-size: var(--fs-sm);
    }

    .container-instance-row {
        display: flex;
        width: fit-content;
        max-width: 100%;
        align-items: center;
        flex-wrap: wrap;
        gap: .5rem;
        padding: .4rem .55rem;
        border: 1px solid var(--border-color);
        border-radius: var(--radius-sm);
        color: var(--text-color);
        text-decoration: none;
        margin-top: .3rem;

        &:hover {
            border-color: var(--primary-strong);
        }

        code {
            color: var(--text-muted);
            font-size: var(--fs-xs);
        }
    }

    .container-instance-name {
        min-width: 0;
        overflow-wrap: anywhere;
        font-weight: 600;
    }

    .container-action-bar {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: .3rem;
        justify-content: flex-start;
    }

    .container-action {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 2.35rem;
        min-height: 2.15rem;
        gap: .2rem;

        span { display: none; }
    }

    .container-action-bar--labeled .container-action {
        flex-direction: column;
        min-width: 5rem;
        min-height: 3.5rem;
        padding: .3rem .45rem;

        span {
            display: block;
            max-width: 7rem;
            font-size: var(--fs-xs);
            line-height: 1.05;
            white-space: normal;
            text-align: center;
        }
    }

    .container-schedule {
        padding: 0 10px;
        border: 1px solid var(--border-color);
        border-radius: var(--radius-sm);
    }
    .image {
        font-size: var(--fs-sm);
        color: var(--text-muted);
        .tag {
            color: var(--text-muted);
        }
    }

    .image-registry-link {
        color: var(--text-muted);
        opacity: 0.65;
        text-decoration: none;
        font-size: var(--fs-xs);
        vertical-align: middle;

        &:hover {
            opacity: 1;
            color: var(--primary-strong);
        }
    }

    .container-image-update {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 2px 7px;
        border-radius: var(--radius-pill);
        font-size: var(--fs-xs);
        font-weight: 600;
        line-height: 1;
        color: var(--warning);
        background: var(--warning-soft);
        border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
        vertical-align: middle;
    }

    .container-auto-update {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
    }

    .container-auto-update-label,
    .container-auto-update-state {
        font-size: var(--fs-xs);
        color: var(--text-muted);
    }

    .container-auto-update-select {
        width: auto;
        min-width: 118px;
        padding-top: 2px;
        padding-bottom: 2px;
        font-size: var(--fs-xs);
    }

    .container-auto-update-time {
        width: 104px;
        padding-top: 2px;
        padding-bottom: 2px;
        font-size: var(--fs-xs);
    }

    .container-auto-update-state.pending {
        color: var(--warning);
    }

    .container-auto-update-state.updating {
        color: var(--primary-strong);
    }

    .container-volumes {
        display: grid;
        gap: 4px;
        max-width: 100%;
    }

    .container-volumes-title {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        color: var(--text-muted);
        font-size: var(--fs-xs);
        font-weight: 600;
    }

    .container-volume-refresh {
        padding: 0;
        line-height: 1;
        color: inherit;
        text-decoration: none;
    }

    .container-volume-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        width: fit-content;
        max-width: 100%;
        padding: 4px 8px;
        border: 1px solid var(--border-color);
        border-radius: var(--radius-sm);
        background: var(--bg-raised);
        color: inherit;
        font-size: var(--fs-xs);

        .container-volume-browse {
            flex: 0 0 auto;
            padding: 2px 8px;
            font-size: var(--fs-xs);
        }

        code {
            flex: 0 0 auto;
        }

        strong {
            flex: 0 0 auto;
            white-space: nowrap;
        }
    }

    @media (max-width: $bp-phone) {
        .container-action-bar { align-items: flex-start; }
    }
}

.container-started-at {
    font-size: var(--fs-xs);
    color: var(--text-muted);
    vertical-align: middle;
}
</style>
