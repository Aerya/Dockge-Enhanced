<template>
    <transition ref="tableContainer" name="slide-fade" appear>
        <WorkspaceHome
            v-if="$route.name === 'DashboardHome' && $root.customLayout && $route.query.view !== 'instances' && !$root.info.hubOnly"
            :counts="instanceOverview('')" :containers="instanceContainerCounts['']"
            :stats="instanceSystemStats['']?.data" :instances="workspaceInstances"
            @select-instance="selectInstanceStacks"
        >
            <div class="workspace-alerts">
                <router-link
                    v-for="card in visibleHomeCards" :key="card.kind" :to="'/watcher/' + card.tab"
                    class="view-panel" :class="localHomeValue(card.kind).state"
                >
                    <span><font-awesome-icon :icon="card.icon" />{{ $t(card.title) }}</span>
                    <b>{{ homeValueLabel(localHomeValue(card.kind), card.kind) }}</b>
                    <small v-if="agentOverviewList.length > 1">{{ globalHomeLabel(card.kind) }} · {{ $t('home.scope.global') }}</small>
                </router-link>
            </div>
        </WorkspaceHome>
        <div v-else-if="$route.name === 'DashboardHome'">
            <h1 class="mb-3">
                <router-link v-if="$root.customLayout && !$root.info.hubOnly" to="/" class="btn btn-normal me-2" :aria-label="$t('home')"><font-awesome-icon icon="chevron-left" /></router-link>
                {{ $t($root.customLayout && !$root.info.hubOnly ? "linkedInstances.title" : "home") }}
            </h1>

            <div class="row first-row">
                <!-- Left -->
                <div class="col-md-7">
                    <!-- Stats -->
                    <div class="shadow-box big-padding text-center mb-4">
                        <h2 class="overview-title">{{ $t("home.overview.stacks") }}</h2>
                        <p v-if="onlineAgentCount < agentOverviewList.length" class="text-warning small">{{ $t("home.scope.partial", { value: $t("home.scope.global"), n: agentOverviewList.length - onlineAgentCount }) }}</p>
                        <div class="row">
                            <div class="col">
                                <h3>{{ $t("home.stackState.active", activeNum) }}</h3>
                                <span class="num active">{{ activeNum }}</span>
                                <div class="scope-label">{{ $t("home.scope.instance") }}</div>
                                <div class="home-global">{{ getStatusNum("active") }} · {{ $t("home.scope.global") }}</div>
                            </div>
                            <div class="col">
                                <h3>{{ $t("home.stackState.stopped", exitedNum) }}</h3>
                                <span class="num exited">{{ exitedNum }}</span>
                                <div class="scope-label">{{ $t("home.scope.instance") }}</div>
                                <div class="home-global">{{ getStatusNum("exited") }} · {{ $t("home.scope.global") }}</div>
                            </div>
                            <div class="col">
                                <h3>{{ $t("home.stackState.inactive", inactiveNum) }}</h3>
                                <span class="num inactive">{{ inactiveNum }}</span>
                                <div class="scope-label">{{ $t("home.scope.instance") }}</div>
                                <div class="home-global">{{ getStatusNum("inactive") }} · {{ $t("home.scope.global") }}</div>
                            </div>
                            <div v-if="getStatusNum('paused') > 0" class="col">
                                <h3>{{ $t("paused") }}</h3>
                                <span class="num exited">{{ pausedNum }}</span>
                                <div class="scope-label">{{ $t("home.scope.instance") }}</div>
                                <div class="home-global">{{ getStatusNum("paused") }} · {{ $t("home.scope.global") }}</div>
                            </div>
                        </div>
                    </div>

                    <div class="shadow-box big-padding text-center mb-4">
                        <h2 class="overview-title">{{ $t("home.overview.containers") }}</h2>
                        <p v-if="missingContainerInstances" class="text-warning small">{{ $t("home.scope.partial", { value: $t("home.scope.global"), n: missingContainerInstances }) }}</p>
                        <div v-if="containerCountsKnown" class="row">
                            <div class="col">
                                <h3>{{ $t("home.containerState.running") }}</h3>
                                <span class="num active">{{ instanceContainerCounts['']?.running ?? "—" }}</span>
                                <div class="scope-label">{{ $t("home.scope.instance") }}</div>
                                <div class="home-global">{{ containerCounts.running }} · {{ $t("home.scope.global") }}</div>
                            </div>
                            <div class="col">
                                <h3>{{ $t("home.containerState.stopped") }}</h3>
                                <span class="num exited">{{ instanceContainerCounts['']?.stopped ?? "—" }}</span>
                                <div class="scope-label">{{ $t("home.scope.instance") }}</div>
                                <div class="home-global">{{ containerCounts.stopped }} · {{ $t("home.scope.global") }}</div>
                            </div>
                            <div v-if="containerCounts.paused > 0" class="col">
                                <h3>{{ $t("home.containerState.paused") }}</h3>
                                <span class="num inactive">{{ instanceContainerCounts['']?.paused ?? "—" }}</span>
                                <div class="scope-label">{{ $t("home.scope.instance") }}</div>
                                <div class="home-global">{{ containerCounts.paused }} · {{ $t("home.scope.global") }}</div>
                            </div>
                        </div>
                        <div v-else class="text-muted">{{ $t("home.containerState.unavailable") }}</div>
                    </div>

                    <!-- Local values first; federation totals never depend on sidebar filters. -->
                    <div class="row g-3 mb-4">
                        <div v-for="card in visibleHomeCards" :key="card.kind" class="col-12 col-sm-6">
                            <div class="shadow-box summary-card" :class="localHomeValue(card.kind).state">
                                <font-awesome-icon :icon="card.icon" class="summary-icon" />
                                <h3 class="summary-label">{{ $t(card.title) }}</h3>
                                <router-link :to="'/watcher?tab=' + card.tab" class="home-local-link">
                                    <div class="summary-value text">{{ homeValueLabel(localHomeValue(card.kind), card.kind) }}</div>
                                    <small>{{ $t('home.scope.instance') }}</small>
                                </router-link>
                                <div class="home-global" :class="globalHomeValue(card.kind).state">
                                    {{ globalHomeLabel(card.kind) }} · {{ $t('home.scope.global') }}
                                </div>
                                <details class="home-instance-details">
                                    <summary>{{ $t('home.scope.details') }}</summary>
                                    <div v-for="[endpoint, agent] in agentOverviewList" :key="endpoint" class="home-instance-row">
                                        <router-link v-if="endpoint === ''" :to="'/watcher?tab=' + card.tab">{{ agent.displayName || $t('home.scope.instance') }}</router-link>
                                        <a v-else-if="homeInstanceLink(agent.url, card.tab)" :href="homeInstanceLink(agent.url, card.tab)" target="_blank" rel="noopener noreferrer">{{ agent.displayName || endpoint }} ↗</a>
                                        <span v-else>{{ agent.displayName || endpoint }}</span>
                                        <span>{{ homeValueLabel(instanceHomeValue(endpoint, card.kind), card.kind) }}</span>
                                    </div>
                                </details>
                            </div>
                        </div>
                        <div v-if="$root.userAccess?.role === 'admin'" class="col-12 col-sm-6">
                            <div class="shadow-box summary-card external-card">
                                <button type="button" class="external-open" @click="externalOverview.open()">
                                    <font-awesome-icon icon="layer-group" class="summary-icon" />
                                    <span class="summary-label">{{ $t("externals.title") }}</span>
                                    <span v-if="!$root.info?.hubOnly" class="summary-value text" :class="{ populated: localExternals.projects || localExternals.containers }">
                                        {{ externalLabel(localExternals) }}
                                    </span>
                                    <small v-if="!$root.info?.hubOnly">{{ $t("home.scope.instance") }}</small>
                                    <span class="home-global" :class="{ warn: globalExternals.missing }">
                                        {{ externalLabel(globalExternals, true) }} · {{ $t("home.scope.global") }}
                                    </span>
                                </button>
                                <details class="home-instance-details">
                                    <summary>{{ $t('home.scope.details') }}</summary>
                                    <div v-for="endpoint in externalInstances" :key="endpoint" class="home-instance-row">
                                        <span>{{ $root.endpointDisplayFunction(endpoint) }}</span>
                                        <span>{{ externalLabel(externalFor(endpoint)) }}</span>
                                    </div>
                                </details>
                            </div>
                        </div>
                    </div>

                    <!-- Docker Run -->
                    <h2 class="mb-3">{{ $t("Docker Run") }}</h2>
                    <div class="mb-3">
                        <textarea id="name" v-model="dockerRunCommand" type="text" class="form-control docker-run shadow-box" required placeholder="docker run ..."></textarea>
                    </div>

                    <button class="btn-normal btn mb-4" @click="convertDockerRun">{{ $t("Convert to Compose") }}</button>
                </div>
                <!-- Right -->
                <div class="col-md-5">
                    <!-- Agent List -->
                    <div class="shadow-box big-padding">
                        <div class="linked-instances-heading mb-3">
                            <h4 class="mb-0">{{ $t("linkedInstances.title") }}</h4>
                            <small class="text-muted">{{ onlineAgentCount }} / {{ agentOverviewList.length }} {{ $t("linkedInstances.online") }}</small>
                        </div>

                        <ReverseAgentSetup />
                        <div v-for="(agent, endpoint) in $root.agentList" :key="endpoint" class="mb-3 agent">
                            <!-- Agent Status -->
                            <template v-if="$root.agentStatusList[endpoint]">
                                <span v-if="$root.agentStatusList[endpoint] === 'online'" class="badge bg-primary me-2">{{ $t("agentOnline") }}</span>
                                <span v-else-if="$root.agentStatusList[endpoint] === 'offline'" class="badge bg-danger me-2">{{ $t("agentOffline") }}</span>
                                <span v-else class="badge bg-secondary me-2">{{ $t($root.agentStatusList[endpoint]) }}</span>
                            </template>

                            <!-- Agent Display Name -->
                            <template v-if="editingAgentEndpoint === endpoint">
                                <input
                                    v-model="agentNameDraft" class="form-control form-control-sm agent-name-input"
                                    maxlength="100" :placeholder="$t('agentNamePlaceholder')"
                                    @keyup.enter="renameAgent(agent)" @keyup.esc="cancelRenameAgent"
                                />
                                <AgentColorPicker v-model="agentColorDraft" :endpoint="endpoint" />
                                <button
                                    class="btn btn-sm btn-link text-success p-1" :title="$t('saveAgentName')"
                                    @click="renameAgent(agent)"
                                >
                                    <font-awesome-icon icon="check" />
                                </button>
                                <button
                                    class="btn btn-sm btn-link text-secondary p-1" :title="$t('cancel')"
                                    @click="cancelRenameAgent"
                                >
                                    <font-awesome-icon icon="times" />
                                </button>
                            </template>
                            <template v-else>
                                <span class="agent-identity">
                                    <template v-if="endpoint === ''">
                                        <span>{{ agent.displayName || $t("currentEndpoint") }}</span>
                                        <span class="badge bg-info text-dark ms-2" :title="$t('localInstanceHint')">{{ $t("localInstance") }}</span>
                                    </template>
                                    <template v-else>
                                        <span class="agent-name-line">
                                            <span v-if="agent.reverse">{{ agent.displayName || endpoint }} <span class="badge bg-secondary">{{ $t("reverseAgent.badge") }}</span></span>
                                            <a v-else :href="agent.url" target="_blank" rel="noopener noreferrer">{{ agent.displayName || endpoint }}</a>
                                            <span
                                                v-if="agent.suppressOfflineAlerts"
                                                class="badge rounded-pill agent-intermittent-badge"
                                            >{{ $t("agentOfflineAlerts.badge") }}</span>
                                        </span>
                                        <small v-if="agent.displayName" class="text-muted d-block">{{ endpoint }}</small>
                                    </template>
                                </span>
                                <button
                                    class="btn btn-sm btn-link p-1 rename-agent" :title="$t('renameAgent')"
                                    @click="startRenameAgent(endpoint, agent)"
                                >
                                    <font-awesome-icon icon="pen" />
                                </button>
                            </template>

                            <button
                                v-if="endpoint !== '' && !agent.reverse && $root.agentStatusList[endpoint] === 'offline'"
                                class="btn btn-sm btn-link p-1 ms-1 reauthenticate-agent" :title="$t('reauthenticateAgent')"
                                @click="startReauthenticateAgent(agent)"
                            >
                                <font-awesome-icon icon="key" />
                            </button>

                            <button
                                v-if="endpoint !== ''"
                                type="button"
                                class="btn btn-sm btn-link p-1 ms-1 agent-offline-alert-toggle"
                                :class="{ active: Boolean(agent.suppressOfflineAlerts) }"
                                :title="$t(agent.suppressOfflineAlerts
                                    ? 'agentOfflineAlerts.restoreAlertsTooltip'
                                    : 'agentOfflineAlerts.markIntermittentTooltip')"
                                :aria-label="$t(agent.suppressOfflineAlerts
                                    ? 'agentOfflineAlerts.restoreAlertsTooltip'
                                    : 'agentOfflineAlerts.markIntermittentTooltip')"
                                @click="setAgentOfflineAlertSuppressed(agent, !Boolean(agent.suppressOfflineAlerts))"
                            >
                                <font-awesome-icon :icon="agent.suppressOfflineAlerts ? 'bell-slash' : 'bell'" />
                            </button>

                            <!-- Remove Button -->
                            <font-awesome-icon v-if="endpoint !== ''" class="ms-2 remove-agent" icon="trash" @click="showRemoveAgentDialog[agent.url] = !showRemoveAgentDialog[agent.url]" />

                            <AgentTagsEditor class="w-100" :endpoint="endpoint" :tags="agent.tags || []" />
                            <div
                                class="instance-overview-summary"
                                :class="{ selected: selectedOverviewEndpoint === endpoint }"
                                :style="instanceAgentStyle(endpoint)"
                            >
                                <button type="button" class="instance-overview-select" @click="selectInstanceStacks(endpoint)">
                                    <div class="instance-stack-summary">
                                        <span><strong>{{ instanceOverview(endpoint).total }}</strong> {{ $t("linkedInstances.stacks") }}</span>
                                        <span class="instance-state active"><strong>{{ instanceOverview(endpoint).active }}</strong> {{ $t("linkedInstances.active", instanceOverview(endpoint).active) }}</span>
                                        <span class="instance-state stopped"><strong>{{ instanceOverview(endpoint).stopped }}</strong> {{ $t("linkedInstances.stopped", instanceOverview(endpoint).stopped) }}</span>
                                        <span class="instance-state inactive"><strong>{{ instanceOverview(endpoint).inactive }}</strong> {{ $t("linkedInstances.inactive", instanceOverview(endpoint).inactive) }}</span>
                                        <span v-if="instanceOverview(endpoint).paused > 0" class="instance-state stopped"><strong>{{ instanceOverview(endpoint).paused }}</strong> {{ $t("paused") }}</span>
                                    </div>
                                </button>
                                <div class="instance-resource-summary">
                                    <button type="button" class="instance-resource-select" @click="selectInstanceStacks(endpoint)">
                                        <span><font-awesome-icon icon="microchip" /> {{ instanceSystemStats[endpoint]?.data ? `${instanceSystemStats[endpoint].data.cpu}%` : "—" }}</span>
                                        <span><font-awesome-icon icon="memory" /> {{ formatInstanceRam(instanceSystemStats[endpoint]?.data?.ram) }}</span>
                                        <span><font-awesome-icon icon="clock" /> {{ formatInstanceUptime(instanceSystemStats[endpoint]?.data?.host?.uptimeSeconds) }}</span>
                                    </button>
                                    <a
                                        v-if="instancePowerWatchUrl(endpoint, agent)" class="instance-powerwatch-link"
                                        :href="instancePowerWatchUrl(endpoint, agent)" target="_blank" rel="noopener noreferrer"
                                        :title="powerWatchTooltip(instanceSystemStats[endpoint].powerWatch, true)" :aria-label="powerWatchTooltip(instanceSystemStats[endpoint].powerWatch, true)"
                                    ><font-awesome-icon icon="bolt" /> {{ instancePower(instanceSystemStats[endpoint].powerWatch) }}</a>
                                    <button type="button" class="instance-resource-select" @click="selectInstanceStacks(endpoint)">
                                        <span><font-awesome-icon icon="thumbtack" /> {{ instancePins[endpoint]?.length ?? 0 }}</span>
                                    </button>
                                </div>
                            </div>

                            <!-- Remoe Agent Dialog -->
                            <button v-if="agent.oneWay && !agent.reverse" class="btn btn-normal btn-sm mt-2" @click="openConnectionShare(endpoint)">{{ $t('agentShare.open') }}</button>
                            <BModal v-model="showRemoveAgentDialog[agent.url]" :okTitle="$t('removeAgent')" okVariant="danger" @ok="removeAgent(agent.url)">
                                <p>{{ agent.url }}</p>
                                {{ $t("removeAgentMsg") }}
                            </BModal>
                        </div>

                        <button v-if="!showAgentForm" class="btn btn-normal" @click="showAgentForm = !showAgentForm">{{ $t("addAgent") }}</button>
                        <button class="btn btn-normal ms-2" @click="createFederationToken">{{ $t("agentSso.createToken") }}</button>
                        <div v-if="federationToken" class="mt-2">
                            <p class="small">{{ $t("agentSso.tokenWarning") }}</p>
                            <input :value="federationToken" class="form-control" type="password" readonly @focus="$event.target.select()">
                            <button class="btn btn-normal mt-1" @click="copyFederationToken">{{ $t("Copy") }}</button>
                            <button class="btn btn-normal mt-1" @click="federationToken = ''">{{ $t("Close") }}</button>
                        </div>

                        <!-- Add Agent Form -->
                        <form v-if="showAgentForm" @submit.prevent="addAgent">
                            <div class="mb-3">
                                <label for="agentDisplayName" class="form-label">{{ $t("agentName") }}</label>
                                <input
                                    id="agentDisplayName" v-model="agent.displayName" type="text" maxlength="100"
                                    class="form-control" :placeholder="$t('agentNamePlaceholder')"
                                >
                            </div>
                            <div class="mb-3">
                                <AgentColorPicker v-model="agent.color" :endpoint="agent.url" />
                            </div>
                            <div class="mb-3">
                                <label for="url" class="form-label">{{ $t("dockgeURL") }}</label>
                                <input id="url" v-model="agent.url" type="url" class="form-control" required placeholder="http://">
                            </div>

                            <div class="mb-3">
                                <label for="agentCredentialMode" class="form-label">{{ $t("agentSso.authentication") }}</label>
                                <select id="agentCredentialMode" v-model="useFederationToken" class="form-select" @change="agent.connectionOptions.oneWay = useFederationToken || agent.connectionOptions.oneWay">
                                    <option :value="false">{{ $t("Username") }} / {{ $t("Password") }}</option>
                                    <option :value="true">{{ $t("agentSso.token") }}</option>
                                </select>
                                <label v-if="!useFederationToken" for="username" class="form-label">{{ $t("Username") }}</label>
                                <input v-if="!useFederationToken" id="username" v-model="agent.username" type="text" class="form-control" required>
                                <p class="small text-muted">{{ $t("agentSso.tokenHint") }}</p>
                            </div>

                            <div class="mb-3">
                                <label for="password" class="form-label">{{ $t(useFederationToken ? "agentSso.token" : "Password") }}</label>
                                <input id="password" v-model="agent.password" type="password" class="form-control" required autocomplete="new-password">
                            </div>

                            <div class="form-check my-3">
                                <input id="agentOneWay" v-model="agent.connectionOptions.oneWay" type="checkbox" class="form-check-input">
                                <label for="agentOneWay" class="form-check-label">{{ $t("agentShare.noReturn") }}</label>
                                <p class="small text-muted">{{ $t("agentShare.afterAdd") }}</p>
                            </div>
                            <fieldset v-if="agent.connectionOptions.oneWay" class="mb-3">
                                <legend class="fs-6">{{ $t("agentSso.proxy") }}</legend>
                                <label for="proxyUsername">{{ $t("Username") }}</label>
                                <input id="proxyUsername" v-model="agent.connectionOptions.proxyUsername" class="form-control" autocomplete="off">
                                <label for="proxyPassword">{{ $t("Password") }}</label>
                                <input id="proxyPassword" v-model="agent.connectionOptions.proxyPassword" class="form-control" type="password" autocomplete="new-password">
                                <p class="small text-muted">{{ $t("agentSso.proxyHint") }}</p>
                            </fieldset>
                            <button type="submit" class="btn btn-primary" :disabled="connectingAgent">
                                <template v-if="connectingAgent">{{ $t("connecting") }}</template>
                                <template v-else>{{ $t("connect") }}</template>
                            </button>
                        </form>

                        <p class="small text-muted mt-3 mb-0">{{ $t("agentFederation.hint") }}</p>
                    </div>
                </div>
            </div>

            <BModal
                v-model="showConnectionShare" :title="$t('agentShare.open')"
                :cancelTitle="$t('cancel')"
                :okTitle="$t('agentShare.send')" :okDisabled="sharingConnection || !shareConfirmed || !shareTargets.length"
                @ok.prevent="shareConnection"
            >
                <p>{{ shareEndpoint }}</p>
                <p>{{ $t('agentShare.help') }}</p>
                <div v-for="recipient in connectionShareRecipients" :key="recipient.endpoint" class="form-check">
                    <input :id="'share-' + recipient.endpoint" v-model="shareTargets" type="checkbox" :value="recipient.endpoint" class="form-check-input" :disabled="sharingConnection">
                    <label :for="'share-' + recipient.endpoint" class="form-check-label">{{ recipient.displayName || recipient.endpoint }}</label>
                </div>
                <p v-if="!connectionShareRecipients.length">{{ $t('agentShare.empty') }}</p>
                <div class="form-check mt-3">
                    <input id="shareConfirmed" v-model="shareConfirmed" type="checkbox" class="form-check-input" :disabled="sharingConnection">
                    <label for="shareConfirmed" class="form-check-label">{{ $t('agentShare.confirm') }}</label>
                </div>
                <p v-if="sharingConnection" role="status">{{ $t('connecting') }}</p>
                <ul v-if="shareResults.length" class="mt-3">
                    <li v-for="result in shareResults" :key="result.endpoint" :class="result.ok ? 'text-success' : 'text-danger'">{{ $root.agentList[result.endpoint]?.displayName || result.endpoint }} : {{ $t(result.message) }}</li>
                </ul>
            </BModal>

            <BModal
                v-model="showReauthenticateAgentDialog" :title="$t('reauthenticateAgent')"
                :okTitle="$t('reauthenticateAgent')" okVariant="primary" :okDisabled="reauthenticatingAgent"
                @ok.prevent="reauthenticateAgent"
            >
                <p class="small text-muted">{{ reauthenticateAgentForm.url }}</p>
                <div class="mb-3">
                    <label for="reauthCredentialMode" class="form-label">{{ $t("agentSso.authentication") }}</label>
                    <select id="reauthCredentialMode" v-model="reauthUseToken" class="form-select">
                        <option :value="false">{{ $t("Username") }} / {{ $t("Password") }}</option>
                        <option :value="true">{{ $t("agentSso.token") }}</option>
                    </select>
                    <label v-if="!reauthUseToken" for="reauthAgentUsername" class="form-label">{{ $t("Username") }}</label>
                    <input
                        v-if="!reauthUseToken"
                        id="reauthAgentUsername" v-model="reauthenticateAgentForm.username" type="text"
                        class="form-control" required autocomplete="username"
                    >
                </div>
                <div class="mb-3">
                    <label for="reauthAgentPassword" class="form-label">{{ $t(reauthUseToken ? "agentSso.token" : "Password") }}</label>
                    <input
                        id="reauthAgentPassword" v-model="reauthenticateAgentForm.password" type="password"
                        class="form-control" required autocomplete="current-password"
                    >
                </div>
                <fieldset v-if="reauthenticateAgentForm.connectionOptions?.oneWay">
                    <legend class="fs-6">{{ $t("agentSso.proxy") }}</legend>
                    <label for="reauthProxyUsername">{{ $t("Username") }}</label>
                    <input id="reauthProxyUsername" v-model="reauthenticateAgentForm.connectionOptions.proxyUsername" class="form-control" autocomplete="off">
                    <label for="reauthProxyPassword">{{ $t("Password") }}</label>
                    <input id="reauthProxyPassword" v-model="reauthenticateAgentForm.connectionOptions.proxyPassword" class="form-control" type="password" autocomplete="new-password">
                    <p class="small">{{ $t("agentSso.replaceProxy") }}</p>
                </fieldset>
                <p class="small text-muted mb-0">{{ $t("reauthenticateAgentHint") }}</p>
            </BModal>
        </div>
    </transition>
    <router-view ref="child" />
</template>

<script>
import { defineAsyncComponent } from "vue";
import { agentPalette } from "../../../common/agent-colors";
import AgentColorPicker from "../components/AgentColorPicker.vue";
import ReverseAgentSetup from "../components/ReverseAgentSetup.vue";
import AgentTagsEditor from "../components/AgentTagsEditor.vue";
import { externalTotals } from "../external-overview";
import { aggregateHomeValues, homeSummaryValue, homeInstanceLink, instanceUsage, instanceDisks } from "../home-summary";
import { statusNameShort } from "../../../common/util-common";
import { formatPowerWatts, resolvePowerWatchWebUrl } from "../powerwatch";

export default {
    components: {
        WorkspaceHome: defineAsyncComponent(() => import("./WorkspaceHome.vue")),
        AgentColorPicker,
        AgentTagsEditor,
        ReverseAgentSetup,

    },
    inject: [ "externalOverview" ],
    props: {
        calculatedHeight: {
            type: Number,
            default: 0
        }
    },
    data() {
        return {
            page: 1,
            perPage: 25,
            initialPerPage: 25,
            paginationConfig: {
                hideCount: true,
                chunksNavigation: "scroll",
            },
            importantHeartBeatListLength: 0,
            displayedRecords: [],
            dockerRunCommand: "",
            showAgentForm: false,
            showRemoveAgentDialog: {},
            editingAgentEndpoint: null,
            agentNameDraft: "",
            agentColorDraft: "",
            connectingAgent: false,
            reauthenticatingAgent: false,
            showReauthenticateAgentDialog: false,
            reauthenticateAgentForm: {
                url: "",
                username: "",
                password: "",
            },
            federationMigrationAttempted: false,
            instanceSystemStats: {},
            instancePins: {},
            selectedOverviewEndpoint: null,
            instanceOverviewTimer: null,
            instanceContainerCounts: {},
            instanceHomeSummaries: {},
            refreshingHome: false,
            homeCards: [
                { kind: "hosts",
                    tab: "hosts",
                    icon: "server",
                    title: "hosts.title" },
                { kind: "images",
                    tab: "images",
                    icon: "sync-alt",
                    title: "home.summary.images.title" },
                { kind: "backup",
                    tab: "backup",
                    icon: "database",
                    title: "home.summary.backup.title" },
                { kind: "containers",
                    tab: "monitoring",
                    icon: "heartbeat",
                    title: "home.summary.monitoring.title" },
                { kind: "trivy",
                    tab: "trivy",
                    icon: "shield-alt",
                    title: "home.summary.trivy.title" },
            ],
            federationToken: "",
            showConnectionShare: false,
            shareEndpoint: "",
            shareTargets: [],
            shareConfirmed: false,
            shareResults: [],
            sharingConnection: false,
            useFederationToken: false,
            reauthUseToken: false,
            agent: {
                connectionOptions: { oneWay: false,
                    proxyUsername: "",
                    proxyPassword: "" },
                url: "http://",
                username: "",
                password: "",
                displayName: "",
                color: "",
            },
        };
    },

    computed: {
        connectionShareRecipients() {
            return Object.entries(this.$root.agentList).filter(([ endpoint, agent ]) => endpoint && endpoint !== this.shareEndpoint && !agent.reverse && !agent.oneWay)
                .map(([ endpoint, agent ]) => ({ ...agent,
                    endpoint }));
        },
        activeNum() {
            return this.getStatusNum("active", "");
        },
        inactiveNum() {
            return this.getStatusNum("inactive", "");
        },
        exitedNum() {
            return this.getStatusNum("exited", "");
        },
        pausedNum() {
            return this.getStatusNum("paused", "");
        },
        containerCounts() {
            const counts = {
                running: 0,
                stopped: 0,
                paused: 0,
            };
            for (const [ endpoint, value ] of Object.entries(this.instanceContainerCounts)) {
                if (this.$root.agentStatusList?.[endpoint] !== "online" || !value) {
                    continue;
                }
                for (const state of Object.keys(counts)) {
                    counts[state] += value[state] || 0;
                }
            }
            return counts;
        },
        missingContainerInstances() {
            return this.agentOverviewList.filter(([ endpoint ]) => this.$root.agentStatusList?.[endpoint] !== "online" || !this.instanceContainerCounts[endpoint]).length;
        },
        containerCountsKnown() {
            return Object.entries(this.instanceContainerCounts).some(([ endpoint, value ]) => this.$root.agentStatusList?.[endpoint] === "online" && value);
        },
        externalInstances() {
            return this.agentOverviewList.map(([ endpoint ]) => endpoint).filter(ep => ep || !this.$root.info?.hubOnly);
        },
        localExternals() {
            return this.externalFor("");
        },
        globalExternals() {
            return externalTotals(this.externalOverview.snapshots, this.externalInstances);
        },
        agentOverviewList() {
            return Object.entries(this.$root.agentList || {});
        },
        visibleHomeCards() {
            return this.homeCards.filter(card => card.kind !== "hosts" || Object.values(this.instanceHomeSummaries).some(s => s?.hosts?.enabled && s.hosts.hosts > 0));
        },
        workspaceInstances() {
            return this.agentOverviewList.map(([ endpoint, agent ]) => {
                const online = this.$root.agentStatusList?.[endpoint] === "online";
                const stats = online ? this.instanceSystemStats[endpoint] : null;
                const data = stats?.data;
                const power = stats?.powerWatch;
                const powerUrl = online ? this.instancePowerWatchUrl(endpoint, agent) : null;
                return {
                    endpoint,
                    name: agent.displayName || endpoint || this.$t("currentEndpoint"),
                    href: endpoint && !agent.reverse ? homeInstanceLink(agent.url) : null,
                    online,
                    counts: online ? this.instanceOverview(endpoint) : null,
                    pins: online ? this.instancePins[endpoint]?.length : null,
                    cpu: data?.cpu,
                    ram: instanceUsage(data?.ram, this.$i18n.locale),
                    disks: instanceDisks(data, this.$i18n.locale),
                    uptime: data?.host ? this.formatInstanceUptime(data.host.uptimeSeconds) : null,
                    power: power?.enabled ? {
                        href: powerUrl,
                        value: this.instancePower(power),
                        title: this.powerWatchTooltip(power, Boolean(powerUrl)),
                    } : null,
                };
            });
        },
        onlineAgentCount() {
            return this.agentOverviewList.filter(([ endpoint ]) => this.$root.agentStatusList?.[endpoint] === "online").length;
        },
    },

    watch: {
        perPage() {
            this.$nextTick(() => {
                this.getImportantHeartbeatListPaged();
            });
        },

        page() {
            this.getImportantHeartbeatListPaged();
        },
    },

    mounted() {
        this.initialPerPage = this.perPage;

        this.$watch(() => this.$root.agentCount, (count) => {
            if (count > 1 && Object.values(this.$root.agentList).some(agent => agent.url && !agent.reverse) && !this.federationMigrationAttempted) {
                this.federationMigrationAttempted = true;
                this.migrateFederation();
            }
            this.$nextTick(() => this.refreshInstanceOverviews());
        }, { immediate: true });

        window.addEventListener("resize", this.updatePerPage);
        this.updatePerPage();

        this.refreshInstanceOverviews();
        this.instanceOverviewTimer = window.setInterval(() => {
            this.refreshInstanceOverviews();
        }, 15000);
    },

    beforeUnmount() {
        this.federationToken = "";
        window.removeEventListener("resize", this.updatePerPage);
        if (this.instanceOverviewTimer) {
            window.clearInterval(this.instanceOverviewTimer);
            this.instanceOverviewTimer = null;
        }
    },

    methods: {
        homeInstanceLink,
        externalFor(endpoint) {
            return externalTotals(this.externalOverview.snapshots, [ endpoint ]);
        },
        externalLabel(counts, global = false) {
            const value = counts.known ? this.$t("externals.projects", counts.projects) + " · " + this.$t("externals.containers", counts.containers)
                : this.$t("home.scope.unavailable");
            return global && counts.missing ? this.$t("home.scope.partial", { value,
                n: counts.missing }) : value;
        },
        instanceHomeValue(endpoint, kind) {
            if (this.$root.agentStatusList?.[endpoint] !== "online") {
                return { state: "unavailable" };
            }
            return homeSummaryValue(this.instanceHomeSummaries[endpoint]?.[kind], kind);
        },
        localHomeValue(kind) {
            return this.instanceHomeValue("", kind);
        },
        globalHomeValue(kind) {
            return aggregateHomeValues(this.agentOverviewList.map(([ endpoint ]) => this.instanceHomeValue(endpoint, kind)), kind === "backup");
        },
        homeValueLabel(value, kind) {
            if (value.state === "unavailable") {
                return this.$t("home.scope.unavailable");
            }
            if (value.state === "disabled") {
                return this.$t("home.summary.state.disabled");
            }
            if (kind === "backup") {
                return value.ageMs === null ? this.$t("home.summary.backup.never") : this.formatBackupAge(value.ageMs);
            }
            return value.count || this.$t("home.summary.state.ok");
        },
        globalHomeLabel(kind) {
            const value = this.globalHomeValue(kind);
            let label = kind === "backup" && value.enabled ? this.$t("home.scope.backups", { n: value.healthy,
                total: value.enabled })
                : value.enabled ? (value.count || this.$t("home.summary.state.ok")) : this.$t("home.summary.state.disabled");
            if (value.missing) {
                label = this.$t("home.scope.partial", { value: value.enabled ? label : "—",
                    n: value.missing });
            }
            if (value.disabled) {
                label += " · " + this.$t("home.scope.disabled", { n: value.disabled });
            }
            return label;
        },

        instanceOverview(endpoint) {
            const overview = { total: 0,
                active: 0,
                stopped: 0,
                inactive: 0,
                paused: 0 };
            for (const stack of Object.values(this.$root.completeStackList || {})) {
                if ((stack.isManagedByDockge === false && !stack.isExternal) || (stack.endpoint || "") !== endpoint) {
                    continue;
                }
                overview.total += 1;
                const status = statusNameShort(stack.status);
                if (status === "paused") {
                    overview.paused += 1;
                    continue;
                }
                if (status === "active") {
                    overview.active += 1;
                } else if (status === "exited") {
                    overview.stopped += 1;
                } else {
                    overview.inactive += 1;
                }
            }
            return overview;
        },

        instanceAgentStyle(endpoint) {
            const colors = agentPalette(endpoint || "", this.$root.agentList?.[endpoint || ""]?.color);
            return { "--instance-color": colors.light,
                "--instance-color-dark": colors.dark };
        },

        selectInstanceStacks(endpoint) {
            const next = this.selectedOverviewEndpoint === endpoint ? null : endpoint;
            this.selectedOverviewEndpoint = next;
            window.dispatchEvent(new CustomEvent("dockge-agent-filter", { detail: { endpoint: next } }));
        },

        requestInstanceAgent(endpoint, eventName) {
            return new Promise((resolve) => {
                let settled = false;
                const timer = window.setTimeout(() => {
                    if (!settled) {
                        settled = true; resolve(null);
                    }
                }, 8000);
                try {
                    this.$root.emitAgent(endpoint, eventName, (response) => {
                        if (settled) {
                            return;
                        }
                        settled = true;
                        window.clearTimeout(timer);
                        resolve(response?.ok ? response : null);
                    });
                } catch {
                    settled = true;
                    window.clearTimeout(timer);
                    resolve(null);
                }
            });
        },

        async refreshInstanceOverviews() {
            if (this.refreshingHome) {
                return;
            }
            this.refreshingHome = true;
            try {
                const endpoints = Object.keys(this.$root.agentList || {});
                const results = await Promise.all(endpoints.map(async (endpoint) => {
                    const [ stats, pins, containers, home ] = await Promise.all([
                        this.requestInstanceAgent(endpoint, "instanceSystemStatsGet"),
                        this.requestInstanceAgent(endpoint, "stackPinsGet"),
                        this.requestInstanceAgent(endpoint, "instanceContainerCountsGet"),
                        this.requestInstanceAgent(endpoint, "instanceHomeSummaryGet"),
                    ]);
                    return { endpoint,
                        stats,
                        pins,
                        containers,
                        home };
                }));
                for (const { endpoint, stats, pins, containers, home } of results) {
                    this.instanceHomeSummaries[endpoint] = home?.data ?? null;
                    if (stats) {
                        this.instanceSystemStats = { ...this.instanceSystemStats,
                            [endpoint]: stats };
                    }
                    if (pins && Array.isArray(pins.pinnedStacks)) {
                        this.instancePins = { ...this.instancePins,
                            [endpoint]: pins.pinnedStacks };
                    }
                    if (containers?.data && Number.isFinite(containers.data.total)) {
                        this.instanceContainerCounts = { ...this.instanceContainerCounts,
                            [endpoint]: containers.data };
                    } else {
                        this.instanceContainerCounts = { ...this.instanceContainerCounts,
                            [endpoint]: null };
                    }
                }
            } finally {
                this.refreshingHome = false;
            }
        },

        formatInstanceRam(ram) {
            if (!ram || !Number.isFinite(ram.used) || !Number.isFinite(ram.total) || ram.total <= 0) {
                return "—";
            }
            const gib = 1024 ** 3;
            const used = (ram.used / gib).toFixed(ram.used >= 10 * gib ? 0 : 1);
            const total = (ram.total / gib).toFixed(ram.total >= 10 * gib ? 0 : 1);
            return `${used}/${total} Go`;
        },

        formatInstanceUptime(seconds) {
            if (!Number.isFinite(seconds) || seconds < 0) {
                return "—";
            }
            const days = Math.floor(seconds / 86400);
            const hours = Math.floor((seconds % 86400) / 3600);
            if (days > 0) {
                return `${days} j ${hours} h`;
            }
            const minutes = Math.floor((seconds % 3600) / 60);
            return `${hours} h ${minutes} min`;
        },

        instancePower(snapshot) {
            return snapshot?.reachable ? formatPowerWatts(snapshot.totalWatts, this.$i18n.locale) : "—";
        },

        powerWatchTooltip(snapshot, includeOpenAction = false) {
            const open = includeOpenAction ? this.$t("watcher.powerwatch.open") : "";
            if (!snapshot?.reachable) {
                return open || this.$t("watcher.powerwatch.unavailable");
            }
            if (snapshot.confidence === "Measured") {
                return open ? `${open} — ${this.$t("watcher.powerwatch.measured")}` : this.$t("watcher.powerwatch.measured");
            }
            if (snapshot.confidence === "Estimated") {
                return open ? `${open} — ${this.$t("watcher.powerwatch.estimated")}` : this.$t("watcher.powerwatch.estimated");
            }
            return open;
        },

        instancePowerWatchUrl(endpoint, agent) {
            const snapshot = this.instanceSystemStats[endpoint]?.powerWatch;
            if (!snapshot?.enabled) {
                return null;
            }
            const agentUrl = endpoint === "" ? "" : agent?.reverse ? null : homeInstanceLink(agent?.url);
            return resolvePowerWatchWebUrl(snapshot.webUrl, window.location.hostname, agentUrl);
        },

        /**
         * Formats the elapsed time since the latest successful backup.
         * @param {number} ageMs - Backup age in milliseconds
         * @returns {string} localized age
         */
        formatBackupAge(ageMs) {
            const minutes = Math.floor(ageMs / 60_000);
            if (minutes < 60) {
                return this.$t("home.summary.time.minutesAgo", { n: Math.max(1, minutes) });
            }
            const hours = Math.floor(minutes / 60);
            if (hours < 48) {
                return this.$t("home.summary.time.hoursAgo", { n: hours });
            }
            return this.$t("home.summary.time.daysAgo", { n: Math.floor(hours / 24) });
        },

        migrateFederation() {
            this.$root.getSocket().emit("repairAgentMesh", {
                self: this.federationSelf(),
            }, (res) => {
                if (!res.ok) {
                    this.$root.toastRes(res);
                }
            });
        },

        createFederationToken() {
            this.$root.getSocket().emit("createAgentFederationToken", {}, res => {
                if (res.ok) {
                    this.federationToken = res.token;
                } else {
                    this.$root.toastRes(res);
                }
            });
        },

        async copyFederationToken() {
            try {
                await navigator.clipboard.writeText(this.federationToken);
            } catch {
                this.$root.toastRes({ ok: false,
                    msg: this.$t("agentSso.copyFailed") });
            }
        },

        openConnectionShare(endpoint) {
            this.shareEndpoint = endpoint;
            this.shareTargets = [];
            this.shareConfirmed = false;
            this.shareResults = [];
            this.showConnectionShare = true;
        },

        shareConnection() {
            if (this.sharingConnection || !this.shareConfirmed || !this.shareTargets.length) {
                return;
            }
            this.sharingConnection = true;
            this.$root.getSocket().timeout(600000).emit("shareAgentConnection", {
                endpoint: this.shareEndpoint,
                targets: this.shareTargets,
                confirmed: this.shareConfirmed,
            }, (error, res) => {
                this.sharingConnection = false;
                if (error || !res?.ok) {
                    this.$root.toastRes({ ok: false,
                        msg: this.$t("agentShare.failed") });
                    return;
                }
                this.shareResults = res.results;
            });
        },

        addAgent() {
            this.connectingAgent = true;
            this.$root.getSocket().emit("addAgent", {
                ...this.agent,
                username: this.useFederationToken ? "__dockge_federation_token__" : this.agent.username,
                connectionOptions: this.agent.connectionOptions.oneWay ? this.agent.connectionOptions : undefined,
                self: this.federationSelf(),
            }, (res) => {
                this.$root.toastRes(res);

                if (res.ok) {
                    if (this.agent.connectionOptions.oneWay) {
                        this.openConnectionShare(new URL(this.agent.url).host);
                    }
                    this.showAgentForm = false;
                    this.agent = {
                        connectionOptions: { oneWay: false,
                            proxyUsername: "",
                            proxyPassword: "" },
                        url: "http://",
                        username: "",
                        password: "",
                        displayName: "",
                        color: "",
                    };
                }

                this.connectingAgent = false;
            });
        },

        federationSelf() {
            return {
                url: window.location.origin,
                displayName: this.$root.agentList?.[""]?.displayName || window.location.hostname,
            };
        },

        startReauthenticateAgent(agent) {
            this.reauthUseToken = agent.username === "__dockge_federation_token__";
            this.reauthenticateAgentForm = {
                connectionOptions: agent.oneWay ? { oneWay: true,
                    proxyUsername: "",
                    proxyPassword: "" } : undefined,
                url: agent.url,
                username: "",
                password: "",
            };
            this.showReauthenticateAgentDialog = true;
        },

        reauthenticateAgent(event) {
            event?.preventDefault?.();
            if ((!this.reauthUseToken && !this.reauthenticateAgentForm.username) || !this.reauthenticateAgentForm.password) {
                return;
            }
            this.reauthenticatingAgent = true;
            this.$root.getSocket().emit("reauthenticateAgent", {
                ...this.reauthenticateAgentForm,
                username: this.reauthUseToken ? "__dockge_federation_token__" : this.reauthenticateAgentForm.username,
                self: this.federationSelf(),
            }, (res) => {
                this.$root.toastRes(res);
                this.reauthenticatingAgent = false;
                if (res.ok) {
                    this.showReauthenticateAgentDialog = false;
                    this.reauthenticateAgentForm.password = "";
                }
            });
        },

        setAgentOfflineAlertSuppressed(agent, suppressOfflineAlerts) {
            this.$root.getSocket().emit("setAgentOfflineAlertSuppressed", {
                url: agent.url,
                suppressOfflineAlerts,
            }, (res) => {
                this.$root.toastRes(res);
            });
        },

        startRenameAgent(endpoint, agent) {
            this.editingAgentEndpoint = endpoint;
            this.agentNameDraft = agent.displayName || "";
            this.agentColorDraft = agent.color || "";
            this.$nextTick(() => document.querySelector(".agent-name-input")?.focus());
        },

        cancelRenameAgent() {
            this.editingAgentEndpoint = null;
            this.agentNameDraft = "";
        },

        renameAgent(agent) {
            this.$root.getSocket().emit("renameAgent", {
                url: agent.url,
                displayName: this.agentNameDraft,
                color: this.agentColorDraft,
            }, (res) => {
                this.$root.toastRes(res);
                if (res.ok) {
                    this.cancelRenameAgent();
                }
            });
        },

        removeAgent(url) {
            this.$root.getSocket().emit("removeAgent", { url,
                self: this.federationSelf() }, (res) => {
                if (res.ok) {
                    this.$root.toastRes(res);

                    let urlObj = new URL(url);
                    let endpoint = urlObj.host;

                    // Remove the stack list and status list of the removed agent
                    delete this.$root.allAgentStackList[endpoint];
                }
            });
        },

        getStatusNum(statusName, endpoint = null) {
            let num = 0;

            for (let stackName in this.$root.completeStackList) {
                const stack = this.$root.completeStackList[stackName];
                if (stack.isManagedByDockge === false && !stack.isExternal) {
                    continue;
                }
                if (this.$root.agentStatusList?.[stack.endpoint || ""] !== "online") {
                    continue;
                }
                if (endpoint !== null && (stack.endpoint || "") !== endpoint) {
                    continue;
                }
                if (statusNameShort(stack.status) === statusName) {
                    num += 1;
                }
            }
            return num;
        },

        convertDockerRun() {
            if (this.dockerRunCommand.trim() === "docker run") {
                throw new Error("Please enter a docker run command");
            }

            // composerize is working in dev, but after "vite build", it is not working
            // So pass to backend to do the conversion
            this.$root.getSocket().emit("composerize", this.dockerRunCommand, (res) => {
                if (res.ok) {
                    this.$root.composeTemplate = res.composeTemplate;
                    this.$router.push("/compose");
                } else {
                    this.$root.toastRes(res);
                }
            });
        },

        /**
         * Updates the displayed records when a new important heartbeat arrives.
         * @param {object} heartbeat - The heartbeat object received.
         * @returns {void}
         */
        onNewImportantHeartbeat(heartbeat) {
            if (this.page === 1) {
                this.displayedRecords.unshift(heartbeat);
                if (this.displayedRecords.length > this.perPage) {
                    this.displayedRecords.pop();
                }
                this.importantHeartBeatListLength += 1;
            }
        },

        /**
         * Retrieves the length of the important heartbeat list for all monitors.
         * @returns {void}
         */
        getImportantHeartbeatListLength() {
            this.$root.getSocket().emit("monitorImportantHeartbeatListCount", null, (res) => {
                if (res.ok) {
                    this.importantHeartBeatListLength = res.count;
                    this.getImportantHeartbeatListPaged();
                }
            });
        },

        /**
         * Retrieves the important heartbeat list for the current page.
         * @returns {void}
         */
        getImportantHeartbeatListPaged() {
            const offset = (this.page - 1) * this.perPage;
            this.$root.getSocket().emit("monitorImportantHeartbeatListPaged", null, offset, this.perPage, (res) => {
                if (res.ok) {
                    this.displayedRecords = res.data;
                }
            });
        },

        /**
         * Updates the number of items shown per page based on the available height.
         * @returns {void}
         */
        updatePerPage() {
            const tableContainer = this.$refs.tableContainer;
            const tableContainerHeight = tableContainer.offsetHeight;
            const availableHeight = window.innerHeight - tableContainerHeight;
            const additionalPerPage = Math.floor(availableHeight / 58);

            if (additionalPerPage > 0) {
                this.perPage = Math.max(this.initialPerPage, this.perPage + additionalPerPage);
            } else {
                this.perPage = this.initialPerPage;
            }

        },
    },
};
</script>

<style lang="scss" scoped>

.num {
    font-size: var(--fs-2xl);

    font-weight: bold;
    display: block;

    &.active {
        color: var(--primary-strong);
    }

    &.exited {
        color: var(--danger);
    }
}

.overview-title {
    margin-bottom: var(--space-3);
    color: var(--text-muted);
    font-size: var(--fs-base);
    font-weight: 600;
    text-align: left;
}

.shadow-box {
    padding: 20px;
}

table {
    font-size: var(--fs-md);

    tr {
        transition: all ease-in-out 0.2ms;
    }

    @media (max-width: $bp-phone) {
        table-layout: fixed;
        overflow-wrap: break-word;
    }
}

.docker-run {
    border: none;
    font-family: var(--font-mono);
    font-size: var(--fs-base);
}

.first-row .shadow-box {

}

.remove-agent {
    cursor: pointer;
    color: var(--text-muted);
}

.linked-instances-heading {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
}

.agent {
    flex-wrap: wrap;
    align-items: center;
    padding: 8px;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    background: var(--bg-raised);
}

.instance-overview-summary {
    --instance-color: #1d4ed8;
    --instance-color-dark: #60a5fa;
    display: block;
    width: 100%;
    margin-top: 7px;
    padding: 7px 8px;
    border: 0;
    border-left: 3px solid var(--instance-color);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    transition: background-color .15s ease;

    .dark & { border-left-color: var(--instance-color-dark); }
    &:hover, &.selected { background: var(--primary-soft); }
    &.selected {
        box-shadow: inset 0 0 0 1px var(--instance-color);
        .dark & { box-shadow: inset 0 0 0 1px var(--instance-color-dark); }
    }
}

.instance-overview-select {
    display: block;
    width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--text-color);
    text-align: left;
    cursor: pointer;
}

.instance-resource-select {
    display: inline-flex;
    align-items: center;
    gap: 6px 10px;
    flex-wrap: wrap;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
}

.instance-stack-summary,
.instance-resource-summary {
    display: flex;
    align-items: center;
    gap: 6px 10px;
    flex-wrap: wrap;
}
.instance-powerwatch-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0;
    color: var(--primary-strong);
    font-size: var(--fs-xs);
    text-decoration: none;
    &:hover,
    &:focus-visible {
        color: var(--primary-hover);
        text-decoration: underline;
    }
}
.instance-stack-summary { font-size: var(--fs-xs); }
.instance-state.active { color: var(--success); }
.instance-state.stopped { color: var(--warning); }
.instance-state.inactive { color: var(--text-muted); }
.instance-resource-summary {
    margin-top: 5px;
    color: var(--text-muted);
    font-size: var(--fs-xs);
    span { display: inline-flex; align-items: center; gap: 4px; }
}

.agent {
    display: flex;
    align-items: center;
    gap: .25rem;

    a {
        text-decoration: none;
    }
}

.agent-identity {
    min-width: 0;
    flex: 1;
    overflow-wrap: anywhere;
}

.agent-name-line {
    display: flex;
    align-items: center;
    gap: .4rem;
    min-width: 0;
}

.agent-intermittent-badge {
    padding: .2em .5em;
    border: 1px solid var(--border-color);
    background: var(--bg-surface);
    color: var(--text-muted);
    font-size: var(--fs-xs);
    font-weight: 500;
}

.agent-name-input {
    width: min(220px, 100%);
}

.rename-agent {
    color: var(--text-muted);
}

.reauthenticate-agent {
    color: var(--warning);
}

.agent-offline-alert-toggle {
    color: var(--text-muted);
    opacity: .72;
    transition: color .15s ease, opacity .15s ease;

    &:hover,
    &:focus-visible {
        color: var(--text-color);
        opacity: 1;
    }

    &.active {
        color: var(--warning);
        opacity: 1;
    }
}

.summary-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    height: 100%;
    padding: 16px 10px;
    text-align: center;
    color: var(--text-muted);
    transition: transform 0.15s ease, box-shadow 0.15s ease;

    &:hover {
        transform: translateY(-2px);
    }

    .summary-icon {
        font-size: var(--fs-lg);
    }

    .summary-value {
        font-size: var(--fs-lg);
        font-weight: bold;
        color: var(--text-color);

        &.text {
            font-size: var(--fs-base);
        }
    }

    .summary-label {
        font-size: var(--fs-sm);
    }

    &.warn,
    &.warning {
        .summary-icon, .summary-value {
            color: var(--warning);
        }
    }

    &.danger {
        .summary-icon, .summary-value {
            color: var(--danger);
        }
    }

    &.ok {
        .summary-icon, .summary-value {
            color: var(--success);
        }
    }

    &.disabled {
        opacity: .75;

        .summary-icon, .summary-value {
            color: var(--text-muted);
        }
    }
}

</style>

<style scoped lang="scss">
.external-card .external-open {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    background: transparent;
    border: 0;
    color: inherit;
    width: 100%;
    padding: 0;
    .summary-value { color: var(--text-muted); }
    .summary-icon, .populated { color: #3595a9; }
    .dark & .summary-icon, .dark & .populated { color: #9ccfd8; }
    &:hover .summary-label { text-decoration: underline; }
}
.home-local-link { color: inherit; text-decoration: none; }
.home-local-link:hover { text-decoration: underline; }
.home-global, .scope-label { font-size: var(--fs-sm); color: var(--text-muted); }
.home-global { margin-top: 8px; }
.home-global.unavailable, .home-global.warn { color: var(--bs-warning); }
.home-instance-details { width: 100%; margin-top: 10px; font-size: var(--fs-sm); }
.home-instance-details summary { cursor: pointer; }
.home-instance-row { display: flex; justify-content: space-between; gap: 12px; padding-top: 8px; text-align: start; overflow-wrap: anywhere; }
</style>
