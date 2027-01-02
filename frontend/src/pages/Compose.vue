<template>
    <transition name="slide-fade" appear>
        <div class="compose-page" :class="{ 'logs-fullscreen-active': logsFullscreen, 'compact-workspace': $root.compactInterface && !isEditMode }">
            <router-link to="/" class="back-link">
                <font-awesome-icon icon="chevron-left" /> {{ $t("back") }}
            </router-link>
            <h1 v-if="isAdd" class="mb-3 compose-tight">{{ $t("compose") }}</h1>
            <h1 v-else class="mb-3 compose-tight">
                <Uptime :stack="globalStack" :pill="true" /> {{ stackDisplayName }}
                <StackStatsBadge
                    v-if="$root.customLayout && stack.name && !isEditMode"
                    :key="endpoint + '/' + stack.name" class="view-stack-meters"
                    :stack-name="stack.name" :stats-name="stack.externalProject || stack.name" :endpoint="endpoint"
                />
                <small v-if="stack.displayName" class="stack-technical-name">({{ stack.name }})</small>
                <button
                    v-if="stack.isManagedByDockge"
                    type="button"
                    class="btn btn-sm btn-link stack-display-name-edit"
                    :title="$t('stackDisplayName.edit')"
                    :aria-label="$t('stackDisplayName.edit')"
                    @click="openDisplayNameDialog"
                >
                    <font-awesome-icon icon="pen" />
                </button>
                <span v-if="stack.isExternal" class="external-stack-badge ms-2"><font-awesome-icon icon="external-link-square-alt" class="me-1" />{{ $t("externalStacks.external") }}</span>
                <span v-if="$root.agentCount > 1" class="agent-name">
                    (<a
                        v-if="remoteStackUrl"
                        :href="remoteStackUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                    >{{ endpointDisplay }}</a><template v-else>{{ endpointDisplay }}</template>)
                </span>
                <RemoteInstanceLinks
                    v-if="endpoint && !isAdd"
                    class="stack-remote-link"
                    :agents="$root.agentList"
                    :endpoint="endpoint"
                    :path="`/compose/${encodeURIComponent(stack.name)}`"
                />
                <div v-if="lastUpdated || lastStartedAt" class="stack-meta-bar">
                    <span v-if="lastUpdated" class="stack-meta-item" :title="`${new Date(lastUpdated).toLocaleString()} — ${$t('stack.lastOperationHint')}`">
                        <font-awesome-icon icon="clock" class="me-1" />{{ $t('stack.lastOperation') }} {{ relativeTime(lastUpdated) }}
                    </span>
                    <span v-if="lastStartedAt" class="stack-meta-item" :title="new Date(lastStartedAt).toLocaleString()">
                        <font-awesome-icon icon="rotate" class="me-1" />{{ $t('restartedAt') }} {{ relativeTime(lastStartedAt) }}
                    </span>
                </div>
            </h1>

            <ComposeDiagnostics
                v-if="stack.isManagedByDockge"
                :key="`${endpoint}/${stack.name}`"
                ref="composeDiagnostics"
                :endpoint="endpoint"
                :external="stack.isExternal"
                :draft="{ name: stack.name, compose: stack.composeYAML, env: stack.composeENV || '', override: stack.composeOverrideYAML || '', isAdd }"
                @sync="prepareComposeImageSync"
                @busy="composeDiagnosticsBusy = $event"
            />
            <StackReplicationStatus
                v-if="!isAdd && stack.isManagedByDockge && !stack.isExternal && $root.agentCount > 1"
                ref="stackReplicationStatus"
                :source-endpoint="endpoint"
                :source-stack-name="stack.name"
                @edit="openStackReplication"
            />
            <PendingStackMoveStatus
                v-if="!isAdd && stack.isManagedByDockge && !stack.isExternal"
                ref="pendingStackMoveStatus"
                :source-endpoint="endpoint"
                :source-stack-name="stack.name"
            />

            <div v-if="stack.isManagedByDockge" class="mb-3 compose-tight">
                <div class="stack-action-toolbar" :class="{ 'stack-action-toolbar--labeled': stackActionLabels }" role="toolbar" :aria-label="$t('stackActions')">
                    <div class="stack-action-group stack-action-group--operations">
                        <button v-if="isEditMode" class="btn btn-primary stack-action" :title="$t('stackActionHelp.deploy')" :aria-label="$t('deployStack')" :disabled="processing || ($root.info.hubOnly && !endpoint)" @click="deployStack">
                            <font-awesome-icon icon="rocket" />
                            <span class="stack-action-label">{{ $t("deployStack") }}</span>
                        </button>
                        <button v-if="isEditMode" class="btn btn-normal stack-action" :title="$t('saveStackDraft')" :aria-label="$t('saveStackDraft')" :disabled="processing || ($root.info.hubOnly && !endpoint)" @click="saveStack">
                            <font-awesome-icon icon="save" />
                            <span class="stack-action-label">{{ $t("saveStackDraft") }}</span>
                        </button>
                        <button v-if="isEditMode && !isAdd" class="btn btn-normal stack-action" :title="$t('discardStack')" :aria-label="$t('discardStack')" :disabled="processing" @click="discardStack">
                            <font-awesome-icon icon="undo" />
                            <span class="stack-action-label">{{ $t("discardStack") }}</span>
                        </button>
                        <button v-if="isEditMode" type="button" class="btn btn-normal stack-action stack-action--healthcheck" :title="$t('serviceHealthcheck.configure')" :aria-label="$t('serviceHealthcheck.configure')" :disabled="containerCount === 0" @click="openStackHealthcheckAction">
                            <font-awesome-icon icon="heartbeat" />
                            <span class="stack-action-label">{{ $t("serviceHealthcheck.action") }}</span>
                        </button>
                        <button v-if="isEditMode" type="button" class="btn btn-normal stack-action" :title="$t('stackTimezone.title')" :aria-label="$t('stackTimezone.title')" @click="openStackTimezone">
                            <font-awesome-icon icon="calendar-days" />
                            <span class="stack-action-label">{{ $t("stackTimezone.title") }}</span>
                        </button>
                        <button v-if="!isEditMode" class="btn btn-secondary stack-action" :title="$t('editStack')" :aria-label="$t('editStack')" :disabled="processing" @click="enableEditMode">
                            <font-awesome-icon icon="pen" />
                            <span class="stack-action-label">{{ $t("editStack") }}</span>
                        </button>
                        <button v-if="!isEditMode && !active && !isPaused" class="btn btn-primary stack-action" :title="$t('stackActionHelp.start')" :aria-label="$t('startStack')" :disabled="processing" @click="startStack">
                            <font-awesome-icon icon="play" />
                            <span class="stack-action-label">{{ $t("startStack") }}</span>
                        </button>
                        <button v-if="!isEditMode && active" class="btn btn-normal stack-action" :title="$t('stackActionHelp.restart')" :aria-label="$t('restartStack')" :disabled="processing" @click="restartStack">
                            <font-awesome-icon icon="arrows-rotate" />
                            <span class="stack-action-label">{{ $t("restartStack") }}</span>
                        </button>
                        <button v-if="!isEditMode && active" class="btn btn-normal stack-action" :title="$t('networkRestart.title')" :aria-label="$t('networkRestart.title')" :disabled="processing" @click="showNetworkRestart = true">
                            <font-awesome-icon icon="network-wired" />
                            <span class="stack-action-label">{{ $t("networkRestart.title") }}</span>
                        </button>
                        <BDropdown v-if="!isEditMode && stack.gitBuildPlan" variant="normal" :disabled="processing" :text="$t('updateStack') + ' · Git'">
                            <BDropdownItem v-if="stack.gitBuildPlan.images.length" @click="updateGitBuild('all')">{{ $t("gitBuild.all") }}</BDropdownItem>
                            <BDropdownItem @click="updateGitBuild('git')">{{ $t("gitBuild.git") }}</BDropdownItem>
                            <BDropdownItem v-if="stack.gitBuildPlan.images.length" @click="updateGitBuild('images')">{{ $t("gitBuild.images") }}</BDropdownItem>
                        </BDropdown>
                        <button v-else-if="!isEditMode" class="btn btn-normal stack-action" :title="$t('stackActionHelp.update')" :aria-label="$t('updateStack')" :disabled="processing" @click="updateStack">
                            <font-awesome-icon icon="cloud-arrow-down" />
                            <span class="stack-action-label">{{ $t("updateStack") }}</span>
                        </button>
                        <button v-if="!isEditMode && active" class="btn btn-normal stack-action" :title="$t('stackActionHelp.stop')" :aria-label="$t('stopStack')" :disabled="processing" @click="stopStack">
                            <font-awesome-icon icon="stop" />
                            <span class="stack-action-label">{{ $t("stopStack") }}</span>
                        </button>
                        <button v-if="!isEditMode" class="btn btn-normal stack-action" :title="$t('stackActionHelp.recreate')" :aria-label="$t('recreateStack')" :disabled="processing" @click="recreateStack">
                            <font-awesome-icon icon="recycle" />
                            <span class="stack-action-label">{{ $t("recreateStack") }}</span>
                        </button>
                        <button v-if="!isEditMode && buildServices.length > 0" class="btn btn-normal stack-action" :title="$t('stackActionHelp.build')" :aria-label="$t('buildAndRecreateStack')" :disabled="processing" @click="buildAndRecreateStack">
                            <font-awesome-icon icon="hammer" />
                            <span class="stack-action-label">{{ $t("buildAndRecreateStack") }}</span>
                        </button>
                        <button v-if="!isEditMode && active" class="btn btn-normal stack-action" :title="$t('stackActionHelp.pause')" :aria-label="$t('stackActionHelp.pauseAction')" :disabled="processing" @click="setStackPaused(true)">
                            <font-awesome-icon icon="pause" />
                            <span class="stack-action-label">{{ $t("stackActionHelp.pauseAction") }}</span>
                        </button>
                        <button v-if="!isEditMode && isPaused" class="btn btn-primary stack-action" :title="$t('stackActionHelp.unpause')" :aria-label="$t('stackActionHelp.unpauseAction')" :disabled="processing" @click="setStackPaused(false)">
                            <font-awesome-icon icon="play" />
                            <span class="stack-action-label">{{ $t("stackActionHelp.unpauseAction") }}</span>
                        </button>
                        <button v-if="$root.agentCount > 1 && !isEditMode && !stack.isExternal" class="btn btn-normal stack-action" :title="$t($root.agentList[endpoint]?.reverse ? 'reverseAgent.directRequired' : 'stackTransfer.copyAction')" :aria-label="$t('stackTransfer.copyAction')" :disabled="processing || $root.agentList[endpoint]?.reverse" @click="openStackTransfer('copy')">
                            <font-awesome-icon icon="copy" />
                            <span class="stack-action-label">{{ $t("stackTransfer.copyAction") }}</span>
                        </button>
                        <button v-if="$root.agentCount > 1 && !isEditMode && !stack.isExternal" class="btn btn-normal stack-action" :title="$t($root.agentList[endpoint]?.reverse ? 'reverseAgent.directRequired' : 'stackTransfer.moveAction')" :aria-label="$t('stackTransfer.moveAction')" :disabled="processing || $root.agentList[endpoint]?.reverse" @click="openStackTransfer('move')">
                            <font-awesome-icon icon="clone" />
                            <span class="stack-action-label">{{ $t("stackTransfer.moveAction") }}</span>
                        </button>
                    </div>
                    <div v-if="!isEditMode" class="stack-action-group stack-action-group--automation">
                        <button v-if="!isEditMode && !isAdd && stack.name" type="button" class="btn stack-action" :class="showStackAutoUpdate ? 'btn-primary' : 'btn-normal'" :title="$t('stackBulk.title')" :aria-label="$t('stackBulk.title')" :aria-expanded="showStackAutoUpdate" :disabled="processing" @click="showStackAutoUpdate = true">
                            <font-awesome-icon icon="sync-alt" />
                            <span class="stack-action-label">{{ $t("watcher.status.autoUpdate") }}</span>
                        </button>
                        <button v-if="!isEditMode && !isAdd && !endpoint" type="button" class="btn stack-action" :class="showStackSchedule ? 'btn-primary' : 'btn-normal'" :title="$t('stackScheduler.action')" :aria-label="$t('stackScheduler.action')" @click="showStackSchedule = !showStackSchedule">
                            <font-awesome-icon icon="calendar-days" />
                            <span class="stack-action-label">{{ $t("stackScheduler.action") }}</span>
                        </button>
                        <button v-if="$root.agentCount > 1 && !isEditMode && !stack.isExternal" class="btn btn-normal stack-action" :title="$t('stackReplication.configure')" :aria-label="$t('stackReplication.configure')" :disabled="processing" @click="openStackReplication()">
                            <font-awesome-icon icon="database" />
                            <span class="stack-action-label">{{ $t("stackReplication.configure") }}</span>
                        </button>
                        <button v-if="!isEditMode && !isAdd && stack.isManagedByDockge" type="button" class="btn stack-action" :class="showStartGuard ? 'btn-primary' : 'btn-normal'" :title="$t('startGuard.action')" :aria-label="$t('startGuard.action')" @click="showStartGuard = !showStartGuard">
                            <font-awesome-icon icon="shield-alt" />
                            <span class="stack-action-label">{{ $t("startGuard.action") }}</span>
                        </button>
                        <button v-if="!isEditMode && !isAdd" type="button" class="btn btn-normal stack-action" :title="$t('configTools.title')" @click="showConfigurationTools = !showConfigurationTools">
                            <font-awesome-icon icon="history" /><span class="stack-action-label">{{ $t('configTools.title') }}</span>
                        </button>
                        <button v-if="!endpoint" type="button" class="btn stack-action" :class="showStackGit ? 'btn-primary' : 'btn-normal'" :title="$t('showStackGit')" :aria-label="$t('showStackGit')" @click="showStackGit = !showStackGit">
                            <font-awesome-icon icon="code-branch" />
                            <span class="stack-action-label">{{ $t("showStackGit") }}</span>
                        </button>
                    </div>
                    <div class="stack-action-group stack-action-group--information">
                        <button class="btn btn-normal stack-action" :title="$t(composeDiagnosticsBusy ? 'composeDiagnostics.loading' : 'composeDiagnostics.title')" :aria-label="$t('composeDiagnostics.title')" :aria-busy="composeDiagnosticsBusy" :disabled="processing || composeDiagnosticsBusy" @click="$refs.composeDiagnostics.scan()">
                            <font-awesome-icon icon="search" />
                            <span class="stack-action-label">{{ $t('composeDiagnostics.title') }}</span>
                        </button>
                        <button v-if="!isAdd && !isEditMode" type="button" class="btn stack-action" :class="showStackResourceHistory ? 'btn-primary' : 'btn-normal'" :title="$t('stackHistory.actionHint')" :aria-label="$t('stackHistory.action')" :aria-expanded="showStackResourceHistory" @click="showStackResourceHistory = !showStackResourceHistory">
                            <font-awesome-icon icon="chart-line" />
                            <span class="stack-action-label">{{ $t('stackHistory.action') }}</span>
                        </button>
                        <button type="button" class="btn btn-normal stack-action" :title="$t('stackActionHelp.title')" :aria-label="$t('stackActionHelp.title')" @click="openStackActionHelp">
                            <font-awesome-icon icon="info-circle" />
                            <span class="stack-action-label">{{ $t('stackActionHelp.title') }}</span>
                        </button>
                        <button v-if="!isAdd && !stack.isExternal" type="button" class="btn stack-action" :class="showStackReadme ? 'btn-primary' : 'btn-normal'" :title="$t('stackReadme.heading')" :aria-label="$t('stackReadme.heading')" :aria-expanded="showStackReadme" @click="showStackReadme = !showStackReadme">
                            <font-awesome-icon icon="book" />
                            <span class="stack-action-label">{{ $t('stackReadme.heading') }}</span>
                        </button>
                        <button type="button" class="btn stack-action" :class="showStackNote ? 'btn-primary' : 'btn-normal'" :title="$t('showStackNote')" :aria-label="$t('showStackNote')" @click="showStackNote = !showStackNote">
                            <font-awesome-icon icon="note-sticky" />
                            <span class="stack-action-label">{{ $t("showStackNote") }}</span>
                        </button>
                    </div>
                    <div v-if="!isEditMode" class="stack-action-group stack-action-group--danger">
                        <button v-if="!isEditMode" class="btn btn-normal stack-action stack-action--danger" :title="$t('stackActionHelp.down')" :aria-label="$t('downStack')" :disabled="processing" @click="downStack">
                            <font-awesome-icon icon="ban" />
                            <span class="stack-action-label">{{ $t("downStack") }}</span>
                        </button>
                        <button v-if="!isEditMode" class="btn btn-danger stack-action stack-action--danger" :title="$t('deleteStack')" :aria-label="$t('deleteStack')" :disabled="processing" @click="openDeleteDialog">
                            <font-awesome-icon icon="trash" />
                            <span class="stack-action-label">{{ $t("deleteStack") }}</span>
                        </button>
                    </div>
                    <div class="stack-action-group stack-action-group--display">
                        <button type="button" class="btn stack-action" :class="stackActionLabels ? 'btn-primary' : 'btn-normal'" :title="$t('stackActionLabels')" :aria-label="$t('stackActionLabels')" @click="stackActionLabels = !stackActionLabels">
                            <font-awesome-icon icon="list" />
                            <span class="stack-action-label">{{ $t("stackActionLabels") }}</span>
                        </button>
                    </div>
                </div>
                <div v-if="isEditMode && showStackTimezone" class="shadow-box p-3 mb-3">
                    <h3 class="h6">{{ $t("stackTimezone.title") }} <span v-if="stackTimezone">— {{ stackTimezone }}</span></h3>
                    <p class="small">{{ $t("stackTimezone.help") }}</p>
                    <div class="form-check mb-2">
                        <input id="apply-stack-timezone" v-model="stackTimezoneEnabled" type="checkbox" class="form-check-input" :disabled="!stackTimezone" />
                        <label for="apply-stack-timezone" class="form-check-label">{{ $t("stackTimezone.enable") }}</label>
                    </div>
                    <button type="button" class="btn btn-sm btn-primary" :disabled="!stackTimezoneEnabled || !stackTimezone || processing" @click="applyStackTimezone">{{ $t("stackTimezone.apply") }}</button>
                </div>
                <div v-if="isEditMode && showHealthcheckPicker" class="shadow-box big-padding mb-3 compose-tight">
                    <label class="form-label" for="healthcheck-service-select">{{ $t("serviceHealthcheck.chooseService") }}</label>
                    <div class="d-flex flex-wrap gap-2">
                        <select id="healthcheck-service-select" v-model="selectedHealthcheckService" class="form-select w-auto">
                            <option v-for="serviceName in Object.keys(jsonConfig.services ?? {})" :key="serviceName" :value="serviceName">{{ serviceName }}</option>
                        </select>
                        <button type="button" class="btn btn-primary" :disabled="!selectedHealthcheckService" @click="openSelectedHealthcheckService">{{ $t("serviceHealthcheck.configure") }}</button>
                    </div>
                </div>
                <div v-if="showStackSchedule && schedulerEnabled && !isEditMode && !isAdd && !endpoint" class="stack-scheduler-inline mt-3">
                    <div class="stack-scheduler-inline-title">
                        <font-awesome-icon icon="calendar-days" class="me-1" />{{ $t("stackScheduler.heading") }}
                    </div>
                    <StackScheduleEditor :stack-name="stack.name" compact :show-heading="false" />
                </div>
            </div>

            <!-- URLs -->
            <div v-if="!isEditMode && stack.stackUrls?.unavailable" class="alert alert-warning" role="status">
                {{ $t('configTools.configUnavailable') }}
            </div>
            <div v-if="urls.length > 0" class="mb-3 compose-tight">
                <a v-for="(url, index) in urls" :key="index" target="_blank" rel="noopener noreferrer" :href="url.url">
                    <span class="badge bg-secondary me-2">{{ url.display }}</span>
                </a>
            </div>

            <div v-if="showStackNote && !isAdd && stack.isManagedByDockge" class="shadow-box stack-note-panel mb-3 compose-tight">
                <button
                    class="stack-note-toggle"
                    type="button"
                    :aria-expanded="noteExpanded"
                    @click="noteExpanded = !noteExpanded"
                >
                    <span class="settings-subheading mb-0">
                        <font-awesome-icon icon="note-sticky" class="me-2" />{{ $t("stackNote.heading") }}
                    </span>
                    <font-awesome-icon icon="chevron-down" class="stack-note-chevron" :class="{ 'is-expanded': noteExpanded }" />
                </button>
                <div v-show="noteExpanded" class="stack-note-content">
                    <textarea
                        v-model="stack.note"
                        class="form-control stack-note-input"
                        rows="4"
                        maxlength="10000"
                        :placeholder="$t('stackNote.placeholder')"
                    />
                    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-2">
                        <div class="form-text text-warning mt-0">{{ $t("stackNote.secretWarning") }}</div>
                        <button class="btn btn-sm btn-primary" type="button" :disabled="noteSaving" @click="saveStackNote">
                            <font-awesome-icon :icon="noteSaving ? 'spinner' : 'save'" :spin="noteSaving" class="me-1" />{{ $t("Save") }}
                        </button>
                    </div>
                </div>
            </div>

            <div v-if="showStackReadme && !isAdd && stack.isManagedByDockge && !stack.isExternal" class="shadow-box stack-note-panel mb-3 compose-tight">
                <div class="stack-note-content">
                    <p v-if="stack.readmeUnavailable" class="text-warning mb-0">{{ $t("stackReadme.unavailable") }}</p>
                    <template v-if="readmeEditing">
                        <textarea v-model="readmeDraft" class="form-control stack-readme-input" :aria-label="$t('stackReadme.heading')" />
                        <div class="d-flex justify-content-end gap-2 mt-2">
                            <button class="btn btn-sm btn-normal" type="button" :disabled="readmeSaving" @click="readmeEditing = false">{{ $t("stackReadme.cancel") }}</button>
                            <button class="btn btn-sm btn-primary" type="button" :disabled="readmeSaving" @click="saveStackReadme">{{ $t("Save") }}</button>
                        </div>
                    </template>
                    <template v-else-if="!stack.readmeUnavailable">
                        <!-- Raw HTML is disabled in the Markdown renderer. -->
                        <!-- eslint-disable-next-line vue/no-v-html -->
                        <div v-if="stack.readme" class="stack-readme-preview" v-html="renderedReadme"></div>
                        <p v-else class="text-muted mb-2">{{ $t("stackReadme.empty") }}</p>
                        <button class="btn btn-sm btn-normal mt-2" type="button" @click="editStackReadme">{{ $t("Edit") }}</button>
                    </template>
                </div>
            </div>

            <div v-if="showStartGuard && !isAdd && stack.isManagedByDockge" class="shadow-box start-guard-panel mb-3">
                <div class="settings-subheading mb-2"><font-awesome-icon icon="shield-alt" class="me-2" />{{ $t("startGuard.heading") }}</div>
                <label class="form-check form-switch mb-3">
                    <input v-model="startGuard.enabled" class="form-check-input" type="checkbox">
                    <span class="form-check-label">{{ $t("startGuard.enabled") }}</span>
                </label>
                <div v-for="(condition, index) in startGuard.conditions" :key="index" class="start-guard-condition mb-2">
                    <select v-model="condition.type" class="form-select form-select-sm" :aria-label="$t('startGuard.type')">
                        <option value="mount">{{ $t("startGuard.mount") }}</option>
                        <option value="systemd">{{ $t("startGuard.systemd") }}</option>
                    </select>
                    <input v-model="condition.target" class="form-control form-control-sm" :placeholder="condition.type === 'mount' ? '/mnt/torrent' : 'rclone-synology.service'" :aria-label="$t('startGuard.target')">
                    <button type="button" class="btn btn-sm btn-outline-danger" :title="$t('startGuard.remove')" :aria-label="$t('startGuard.remove')" @click="removeStartGuardCondition(index)"><font-awesome-icon icon="trash" /></button>
                    <span v-if="condition.type === 'mount'" class="small text-muted start-guard-status">{{ $t("startGuard.mountHelp") }}<template v-if="condition.mountPoint"> {{ $t("startGuard.mountDetected", { mountPoint: condition.mountPoint }) }}</template></span>
                    <span v-if="startGuardStatus?.conditions?.[index]" class="small start-guard-status" :class="startGuardStatus.conditions[index].ok ? 'text-success' : 'text-danger'">
                        {{ startGuardStatus.conditions[index].ok ? '✓' : '✗' }} {{ startGuardStatus.conditions[index].message }}
                    </span>
                </div>
                <div v-if="startGuard.conditions.length === 0" class="text-muted small mb-2">{{ $t("startGuard.empty") }}</div>
                <div v-if="startGuard.enabled && startGuard.conditions.length > 0" class="start-guard-watch mt-3 pt-3">
                    <label class="form-check form-switch mb-3">
                        <input v-model="startGuard.watch" class="form-check-input" type="checkbox">
                        <span class="form-check-label">{{ $t("startGuard.watch") }}</span>
                    </label>
                    <div v-if="startGuard.watch" class="start-guard-watch-options">
                        <label class="small fw-bold">{{ $t("startGuard.onFailure") }}</label>
                        <select v-model="startGuard.onFailure" class="form-select form-select-sm"><option value="stop">{{ $t("startGuard.stop") }}</option><option value="none">{{ $t("startGuard.nothing") }}</option></select>
                        <label class="small fw-bold">{{ $t("startGuard.failureDelay") }}</label>
                        <div class="input-group input-group-sm"><input v-model.number="startGuard.failureDelaySeconds" class="form-control" type="number" min="0" max="3600"><span class="input-group-text">{{ $t("startGuard.seconds") }}</span></div>
                        <label class="small fw-bold">{{ $t("startGuard.onRecovery") }}</label>
                        <select v-model="startGuard.onRecovery" class="form-select form-select-sm"><option value="start">{{ $t("startGuard.start") }}</option><option value="none">{{ $t("startGuard.nothing") }}</option></select>
                        <label class="small fw-bold">{{ $t("startGuard.recoveryDelay") }}</label>
                        <div class="input-group input-group-sm"><input v-model.number="startGuard.recoveryDelaySeconds" class="form-control" type="number" min="0" max="3600"><span class="input-group-text">{{ $t("startGuard.seconds") }}</span></div>
                    </div>
                </div>
                <div class="d-flex flex-wrap gap-2 mt-3">
                    <button type="button" class="btn btn-sm btn-normal" :disabled="startGuard.conditions.length >= 20" @click="addStartGuardCondition"><font-awesome-icon icon="plus" class="me-1" />{{ $t("startGuard.add") }}</button>
                    <button type="button" class="btn btn-sm btn-normal" :disabled="startGuardTesting" @click="testStartGuard"><font-awesome-icon :icon="startGuardTesting ? 'spinner' : 'check'" :spin="startGuardTesting" class="me-1" />{{ $t("startGuard.test") }}</button>
                    <button type="button" class="btn btn-sm btn-primary" :disabled="startGuardSaving" @click="saveStartGuard"><font-awesome-icon :icon="startGuardSaving ? 'spinner' : 'save'" :spin="startGuardSaving" class="me-1" />{{ $t("Save") }}</button>
                </div>
            </div>

            <ConfigurationTools v-if="showConfigurationTools && !isAdd && !isEditMode && stack.isManagedByDockge" :stack-name="stack.name" :endpoint="endpoint" @restored="loadStack" />
            <StackGitPanel
                v-if="showStackGit && !isAdd && stack.isManagedByDockge && !endpoint"
                :stack-name="stack.name"
            />

            <StackSecrets
                v-if="!isAdd && stack.isManagedByDockge && $root.userAccess?.role === 'admin'"
                :key="`secrets:${endpoint}:${stack.name}`"
                :stack-name="stack.name"
                :endpoint="endpoint"
            />

            <!-- Progress Terminal -->
            <DeploymentProgress v-if="stack.name && $root.userAccess?.role === 'admin'" :stack-name="stack.name" :endpoint="endpoint" />
            <transition name="slide-fade" appear>
                <Terminal
                    v-show="showProgressTerminal"
                    ref="progressTerminal"
                    class="mb-3 compose-tight terminal progress-terminal"
                    :name="terminalName"
                    :endpoint="endpoint"
                    :rows="progressTerminalRows"
                    @has-data="showProgressTerminal = true; submitted = true;"
                ></Terminal>
            </transition>

            <div v-if="!isAdd && !stack.isManagedByDockge" class="stack-action-bar mb-3" role="toolbar" :aria-label="$t('stackActions')">
                <button type="button" class="btn btn-sm resource-history-action d-inline-flex align-items-center gap-2" :class="showStackResourceHistory ? 'btn-primary' : 'btn-normal'" :title="$t('stackHistory.actionHint')" :aria-label="$t('stackHistory.action')" :aria-expanded="showStackResourceHistory" @click="showStackResourceHistory = !showStackResourceHistory">
                    <font-awesome-icon icon="chart-line" />
                    <span>{{ $t('stackHistory.action') }}</span>
                </button>
            </div>
            <StackResourceHistory
                v-if="showStackResourceHistory && !isAdd && !isEditMode"
                :key="`${endpoint}:${stack.name}`"
                :stack-name="stack.externalProject || stack.name"
                :endpoint="endpoint"
                @close="showStackResourceHistory = false"
            />

            <div
                v-if="stack.isManagedByDockge"
                ref="composeWorkspace"
                class="compose-workspace"
                :class="{ 'compose-collapsed': composeEffectivelyCollapsed }"
                :style="composeWorkspaceStyle"
            >
                <div class="compose-runtime-pane">
                    <!-- General -->
                    <div v-if="isAdd">
                        <h4 class="mb-3 compose-tight">{{ $t("general") }}</h4>
                        <div class="shadow-box big-padding mb-3 compose-tight compose-box">
                            <!-- Stack Name -->
                            <div>
                                <label for="name" class="form-label">{{ $t("stackName") }}</label>
                                <input id="name" v-model="stack.name" type="text" class="form-control" required @blur="stackNameToLowercase">
                                <div class="form-text">{{ $t("Lowercase only") }}</div>
                            </div>

                            <!-- Endpoint -->
                            <div class="mt-3">
                                <label for="name" class="form-label">{{ $t("dockgeAgent") }}</label>
                                <select v-model="stack.endpoint" class="form-select">
                                    <option v-if="$root.info.hubOnly" disabled value="">{{ $t("hubOnly.chooseAgent") }}</option>
                                    <option v-for="(agent, endpoint) in $root.agentList" :key="endpoint" :value="endpoint" :disabled="$root.agentStatusList[endpoint] != 'online'">
                                        {{ agentOptionLabel(endpoint) }}
                                    </option>
                                </select>
                            </div>
                        </div>
                    </div>

                    <!-- Containers -->
                    <button
                        type="button"
                        class="containers-toggle mb-3 compose-tight"
                        :aria-expanded="containersExpanded"
                        :aria-label="$t(containersExpanded ? 'collapseContainers' : 'expandContainers')"
                        aria-controls="stack-containers"
                        :title="$t(containersExpanded ? 'collapseContainers' : 'expandContainers')"
                        @click="toggleContainers"
                    >
                        <span class="containers-toggle-title">
                            {{ $t("container", 2) }}
                            <span class="containers-count">{{ containerCount }}</span>
                        </span>
                        <span class="containers-toggle-status">
                            <span
                                v-for="item in containerStatusSummary"
                                :key="item.state"
                                class="container-status-summary"
                                :class="containerStatusClass(item.state)"
                            >
                                {{ item.count }} {{ $t(item.labelKey, item.count) }}
                            </span>
                            <font-awesome-icon :icon="containersExpanded ? 'chevron-down' : 'chevron-right'" />
                        </span>
                    </button>

                    <div v-show="containersExpanded" id="stack-containers">
                        <label v-if="!isEditMode" class="form-check mb-2">
                            <input v-model="hideStoppedContainers" type="checkbox" class="form-check-input" />
                            <span class="form-check-label">{{ $t("hideStoppedContainers") }}</span>
                            <span v-if="hideStoppedContainers" class="ms-1" aria-live="polite">({{ containerView.instances.length }}/{{ containerInstances.length }})</span>
                        </label>
                        <ContainerSelection
                            v-if="!isEditMode && stack.name && $root.userAccess?.role === 'admin'"
                            :key="JSON.stringify([endpoint, stack.name])"
                            :stack-name="stack.name"
                            :endpoint="endpoint"
                            :instances="containerView.instances"
                            @refresh="loadContainerInstances"
                        />
                        <div v-if="$root.compactInterface && !isEditMode" class="compact-service-head" aria-hidden="true">
                            <span>{{ $t('interfaceDensity.service') }}</span>
                            <span>{{ $t('interfaceDensity.image') }}</span>
                            <span>{{ $t('interfaceDensity.state') }}</span>
                            <span>{{ $t('watcher.status.autoUpdate') }}</span>
                            <span>{{ $t('interfaceDensity.actions') }}</span>
                        </div>
                        <PostUpdateOptions v-if="isEditMode" id="stack-post-update" :services="jsonConfig.services ?? {}" bulk :supported="stack.supportsPostUpdateCleanup === true || (isAdd && !endpoint)" />
                        <div v-if="isEditMode" class="input-group mb-3 compose-tight">
                            <input
                                v-model="newContainerName"
                                :placeholder="$t(`New Container Name...`)"
                                class="form-control"
                                @keyup.enter="addContainer"
                            />
                            <button class="btn btn-primary" @click="addContainer">
                                {{ $t("addContainer") }}
                            </button>
                        </div>

                        <div ref="containerList">
                            <Container
                                v-for="(service, name) in jsonConfig.services"
                                v-show="!containerView.hiddenServices.has(name)"
                                :key="name"
                                :name="name"
                                :is-edit-mode="isEditMode"
                                :first="name === Object.keys(jsonConfig.services)[0]"
                                :status="serviceStatusList[name]?.state"
                                :instances="containerView.instances.filter((instance) => instance.service === name)"
                                :ports="serviceStatusList[name]?.ports"
                                :started-at="serviceStatusList[name]?.startedAt ?? null"
                                :image-update="imageUpdateForService(name)"
                                :preview-image="imagePreviewForService(name)"
                                :auto-update="autoUpdateForService(name)"
                                :auto-update-saving="autoUpdateSaving[name] === true"
                                :volume-usage="volumeUsageForService(name)"
                                :volume-loading="volumeUsageLoading"
                                :action-processing="serviceActionProcessing[name] === true"
                                :stack-name="stack.name"
                                :stats-stack-name="stack.externalProject || stack.name"
                                :endpoint="endpoint"
                                :primary-hostname="stack.configuredPrimaryHostname"
                                :port-link-address-mode="stack.portLinkAddressMode"
                                :port-link-ip="stack.portLinkIp"
                                :show-resource-stats="!endpoint"
                                :dozzle-url="dozzleUrl"
                                :container-action-labels="containerActionLabels"
                                :healthcheck-open-request="healthcheckTargetService === name ? healthcheckEditRequest : 0"
                                @container-action-labels-change="containerActionLabels = $event"
                                @edit-healthcheck="editServiceHealthcheck(name)"
                                @auto-update-change="setServiceAutoUpdate(name, $event)"
                                @refresh-volume-usage="loadVolumeUsage"
                                @service-action="runServiceAction(name, $event)"
                            />
                            <div v-if="unmatchedContainerInstances.length && !isEditMode" class="shadow-box big-padding mb-3">
                                <h4>{{ $t("containerInstance.includedServices") }}</h4>
                                <router-link
                                    v-for="instance in unmatchedContainerInstances"
                                    :key="instance.id"
                                    :to="instanceDetailsRoute(instance.id)"
                                    class="d-flex flex-wrap align-items-center gap-2 py-1"
                                >
                                    <span>{{ instance.service }} / {{ instance.name }}</span>
                                    <span class="badge" :class="instance.health === 'unhealthy' ? 'bg-danger' : instance.state === 'running' ? 'bg-primary' : 'bg-secondary'">{{ instance.health || instance.state }}</span>
                                </router-link>
                            </div>
                        </div>
                    </div>

                    <button v-if="false && isEditMode && jsonConfig.services && Object.keys(jsonConfig.services).length > 0" class="btn btn-normal mb-3 compose-tight" @click="addContainer">{{ $t("addContainer") }}</button>

                    <!-- General -->
                    <div v-if="isEditMode">
                        <h4 class="mb-3 compose-tight">{{ $t("extra") }}</h4>
                        <div class="shadow-box big-padding mb-3 compose-tight compose-box">
                            <!-- URLs -->
                            <div class="mb-4">
                                <label class="form-label">
                                    {{ $t("url", 2) }}
                                </label>
                                <StackURLsInput :model-value="jsonConfig['x-dockge']?.urls" @update:model-value="setStackURLs" />
                            </div>
                        </div>
                    </div>

                    <!-- Combined Terminal Output -->
                    <div v-show="!isEditMode" class="logs-panel" :class="{ 'logs-fullscreen': logsFullscreen }">
                        <ContainerLogTabs :key="`${endpoint}:${stack.name}`" :stack-name="stack.name || ''" :endpoint="endpoint" :containers="containerInstances" :enabled="!isEditMode" @selection="containerLogSelected = $event" />
                        <div v-show="!containerLogSelected" class="terminal-toolbar mb-3 compose-tight">
                            <h4 class="mb-0">{{ $t("stackLogs") }}</h4>
                            <div class="terminal-toolbar-right">
                                <div class="terminal-log-filters">
                                    <div class="terminal-log-since">
                                        <select
                                            id="log-since-select"
                                            v-model="selectedLogSince"
                                            class="form-select form-select-sm"
                                            :aria-label="$t('logSince')"
                                            @change="joinSelectedLogTerminal"
                                        >
                                            <option value="">{{ $t("logSinceTail") }}</option>
                                            <option value="restart">{{ $t("logSinceRestart") }}</option>
                                            <option value="24h">{{ $t("logSince24h") }}</option>
                                            <option value="72h">{{ $t("logSince3d") }}</option>
                                            <option value="168h">{{ $t("logSince7d") }}</option>
                                            <option value="336h">{{ $t("logSince14d") }}</option>
                                        </select>
                                    </div>
                                    <div class="terminal-log-since">
                                        <select id="terminal-scale-select" v-model="terminalScale" class="form-select form-select-sm" :aria-label="$t('logPanelSize')" @change="resizeCombinedTerminal">
                                            <option value="1">x1</option>
                                            <option value="1.5">x1,5</option>
                                            <option value="2">x2</option>
                                        </select>
                                    </div>
                                    <div v-if="logServiceOptions.length > 0" class="terminal-service-filter">
                                        <select
                                            id="log-service-select"
                                            v-model="selectedLogService"
                                            class="form-select form-select-sm"
                                            :aria-label="$t('logService')"
                                            @change="joinSelectedLogTerminal"
                                        >
                                            <option value="">{{ $t("logServiceAll") }}</option>
                                            <option v-for="service in logServiceOptions" :key="service" :value="service">
                                                {{ service }}
                                            </option>
                                        </select>
                                    </div>
                                </div>
                                <div class="terminal-log-actions" role="toolbar" :aria-label="$t('logActions')">
                                    <button
                                        class="btn btn-sm log-toggle-btn"
                                        :class="logTimestamps ? 'btn-primary' : 'btn-normal'"
                                        :title="$t('logTimestampsToggle')"
                                        @click="toggleLogTimestamps"
                                    >
                                        <font-awesome-icon icon="clock" class="me-1" />{{ $t('logTimestamps') }}
                                    </button>
                                    <button
                                        class="btn btn-sm log-toggle-btn"
                                        :class="logLineWrap ? 'btn-primary' : 'btn-normal'"
                                        :title="$t('logLineWrapToggle')"
                                        @click="toggleLogLineWrap"
                                    >
                                        <font-awesome-icon icon="stream" class="me-1" />{{ $t(logLineWrap ? 'logLineWrapOn' : 'logLineWrapOff') }}
                                    </button>
                                    <button
                                        class="btn btn-sm"
                                        :class="logFollowOutput ? 'btn-primary' : 'btn-normal'"
                                        :title="$t(logFollowOutput ? 'logFollowPauseTitle' : 'logFollowResumeTitle')"
                                        style="font-size:0.78rem; padding: 2px 8px;"
                                        @click="toggleLogFollow"
                                    >
                                        <font-awesome-icon :icon="logFollowOutput ? 'pause' : 'play'" class="me-1" />
                                        {{ $t(logFollowOutput ? 'logFollowPause' : 'logFollowResume') }}
                                    </button>
                                    <button type="button" class="btn btn-sm btn-normal" :title="$t('logClearHint')" @click="clearLogDisplay">
                                        {{ $t("logClearDisplay") }}
                                    </button>
                                    <div class="dropdown">
                                        <button
                                            class="btn btn-sm btn-normal dropdown-toggle"
                                            type="button"
                                            data-bs-toggle="dropdown"
                                            aria-expanded="false"
                                            :title="$t('logCopy')"
                                        >
                                            <font-awesome-icon icon="copy" class="me-1" />{{ $t('logCopy') }}
                                        </button>
                                        <ul class="dropdown-menu dropdown-menu-end">
                                            <li><button class="dropdown-item" type="button" @click="copyLogLines(50)">{{ $t('logCopy50') }}</button></li>
                                            <li><button class="dropdown-item" type="button" @click="copyLogLines(100)">{{ $t('logCopy100') }}</button></li>
                                            <li><button class="dropdown-item" type="button" @click="copyLogLines(150)">{{ $t('logCopy150') }}</button></li>
                                            <li><hr class="dropdown-divider" /></li>
                                            <li><button class="dropdown-item" type="button" @click="copyLogLines(null)">{{ $t('logCopyAll') }}</button></li>
                                        </ul>
                                    </div>
                                    <button
                                        class="btn btn-sm btn-normal"
                                        :title="$t(logsFullscreen ? 'logsExitFullscreen' : 'logsFullscreen')"
                                        @click="toggleLogsFullscreen"
                                    >
                                        <font-awesome-icon :icon="logsFullscreen ? 'compress' : 'expand'" />
                                    </button>
                                    <button
                                        class="btn btn-sm btn-normal"
                                        :title="$t(composeCollapsed ? 'composeRestore' : 'composeCollapse')"
                                        @click="toggleComposeCollapsed"
                                    >
                                        <font-awesome-icon :icon="composeCollapsed ? 'chevron-left' : 'chevron-right'" />
                                    </button>
                                </div>
                                <div class="terminal-log-search input-group input-group-sm">
                                    <span class="input-group-text"><font-awesome-icon icon="search" /></span>
                                    <input
                                        v-model="logSearch"
                                        type="search"
                                        class="form-control"
                                        :aria-label="$t('logSearchPlaceholder')"
                                        :placeholder="$t('logSearchPlaceholder')"
                                        @input="scheduleLogSearch"
                                        @keyup.enter="searchLogs(false)"
                                    />
                                    <button class="btn btn-normal" :title="$t('logSearchPrevious')" :aria-label="$t('logSearchPrevious')" @click="searchLogs(true)">
                                        <font-awesome-icon icon="chevron-up" />
                                    </button>
                                    <button class="btn btn-normal" :title="$t('logSearchNext')" :aria-label="$t('logSearchNext')" @click="searchLogs(false)">
                                        <font-awesome-icon icon="chevron-down" />
                                    </button>
                                </div>
                            </div>
                        </div>
                        <div v-if="!containerLogSelected && logStartLabel" class="small border-top pt-1 mb-1" role="status">
                            {{ $t("logStartMarker", { time: logStartLabel }) }}
                        </div>
                        <Terminal
                            v-show="!containerLogSelected"
                            :key="selectedLogTerminalName"
                            ref="combinedTerminal"
                            class="mb-3 compose-tight terminal combined-terminal"
                            :class="{ 'logs-expanded': !containersExpanded, 'logs-no-wrap': !logLineWrap }"
                            :name="selectedLogTerminalName"
                            :endpoint="endpoint"
                            :rows="combinedTerminalRows"
                            :cols="combinedTerminalCols"
                            :wrap-lines="logLineWrap"
                            :follow-output="logFollowOutput"
                            :style="{ height: `${(containersExpanded ? 315 : 420) * Number(terminalScale)}px` }"
                        ></Terminal>
                    </div>
                </div>
                <div
                    v-if="!composeEffectivelyCollapsed"
                    class="compose-resize-handle"
                    role="separator"
                    aria-orientation="vertical"
                    :aria-label="$t('composeResize')"
                    aria-valuemin="25"
                    aria-valuemax="75"
                    :aria-valuenow="composePaneWidth"
                    tabindex="0"
                    @pointerdown="startComposeResize"
                    @keydown.left.prevent="resizeComposeBy(5)"
                    @keydown.right.prevent="resizeComposeBy(-5)"
                >
                    <span></span>
                </div>
                <div v-show="!composeEffectivelyCollapsed" class="compose-editor-pane">
                    <div class="editor-header mb-3 compose-tight">
                        <h4 class="mb-0">{{ stack.composeFileName }}</h4>
                        <div class="editor-header-actions">
                            <button type="button" class="btn btn-sm btn-normal editor-fullscreen-btn" :title="$t('copyRawCompose')" @click="copyRawCompose">
                                <font-awesome-icon icon="copy" />
                            </button>
                            <button v-if="isEditMode" type="button" class="btn btn-sm btn-normal editor-fullscreen-btn" :title="$t('formatComposeYaml')" @click="formatComposeYaml">
                                <font-awesome-icon icon="indent" />
                            </button>
                            <button v-if="!isEditMode" type="button" class="btn btn-sm btn-normal editor-fullscreen-btn" :title="$t('composeCollapse')" @click="toggleComposeCollapsed">
                                <font-awesome-icon icon="chevron-right" />
                            </button>
                            <button type="button" class="btn btn-sm btn-normal editor-fullscreen-btn" :title="$t('toggleFullscreen')" @click="toggleFullscreen('yaml')">
                                <font-awesome-icon :icon="fullscreenEditor === 'yaml' ? 'compress' : 'expand'" />
                            </button>
                        </div>
                    </div>

                    <PersonalTemplates
                        v-if="$root.userAccess?.role === 'admin' && stack.composeYAML != null"
                        :key="JSON.stringify([$root.username, isAdd, isAdd ? '' : stack.name, endpoint])"
                        :compose="stack.composeYAML"
                        :is-add="isAdd"
                        :processing="processing"
                        @apply="applyPersonalTemplate"
                    />

                    <!-- YAML editor -->
                    <div class="shadow-box mb-3 compose-tight compose-box editor-box" :class="{'edit-mode' : isEditMode, 'editor-fullscreen': fullscreenEditor === 'yaml'}">
                        <button v-if="fullscreenEditor === 'yaml'" type="button" class="btn btn-sm btn-normal editor-fullscreen-close" :title="$t('toggleFullscreen')" @click="toggleFullscreen('yaml')">
                            <font-awesome-icon icon="compress" />
                        </button>
                        <code-mirror
                            ref="yamlEditor"
                            v-model="stack.composeYAML"
                            :extensions="extensions"
                            minimal
                            wrap="true"
                            :dark="$root.isDark"
                            tab="true"
                            :disabled="!isEditMode"
                            :hasFocus="editorFocus"
                            :scroll-into-view="false"
                            preserve-scroll-position
                            @change="yamlCodeChange"
                        />
                    </div>
                    <div v-if="isEditMode" class="mb-3 compose-tight">
                        {{ yamlError }}
                    </div>

                    <!-- External projects preserve their discovered multi-file `-f` chain. -->
                    <!-- Do not expose Dockge's implicit compose.override.yaml editor for them. -->
                    <div v-if="!stack.isExternal && (isEditMode || globalSearchFocusSource === 'override')">
                        <div class="editor-header mb-3 compose-tight">
                            <h4 class="mb-0">{{ stack.composeOverrideFileName || "compose.override.yaml" }}</h4>
                            <button type="button" class="btn btn-sm btn-normal editor-fullscreen-btn" :title="$t('toggleFullscreen')" @click="toggleFullscreen('override')">
                                <font-awesome-icon :icon="fullscreenEditor === 'override' ? 'compress' : 'expand'" />
                            </button>
                        </div>
                        <div class="form-text mb-2">{{ $t("composeOverrideHint") }}</div>
                        <div v-if="stack.multipleOverrides" class="alert alert-warning">{{ $t("multipleOverridesHint") }}</div>
                        <div class="shadow-box mb-3 compose-tight compose-box editor-box" :class="{'edit-mode' : isEditMode, 'editor-fullscreen': fullscreenEditor === 'override'}">
                            <button v-if="fullscreenEditor === 'override'" type="button" class="btn btn-sm btn-normal editor-fullscreen-close" :title="$t('toggleFullscreen')" @click="toggleFullscreen('override')">
                                <font-awesome-icon icon="compress" />
                            </button>
                            <code-mirror
                                ref="overrideEditor"
                                v-model="stack.composeOverrideYAML"
                                :extensions="extensions"
                                minimal
                                wrap="true"
                                :dark="$root.isDark"
                                tab="true"
                                :disabled="!isEditMode"
                                :hasFocus="editorFocus"
                                :scroll-into-view="false"
                                preserve-scroll-position
                            />
                        </div>
                    </div>

                    <ComposeProfiles
                        v-if="isEditMode && !stack.isExternal"
                        :key="JSON.stringify([endpoint, stack.name])"
                        v-model="stack.composeENV"
                        :endpoint="endpoint"
                        :name="stack.name || ''"
                        :compose="stack.composeYAML"
                        :override="stack.composeOverrideYAML || ''"
                        :is-add="isAdd"
                    />

                    <!-- ENV editor -->
                    <div v-if="isEditMode || globalSearchFocusSource === 'env'">
                        <div class="editor-header mb-3 compose-tight">
                            <h4 class="mb-0">.env</h4>
                            <button type="button" class="btn btn-sm btn-normal editor-fullscreen-btn" :title="$t('toggleFullscreen')" @click="toggleFullscreen('env')">
                                <font-awesome-icon :icon="fullscreenEditor === 'env' ? 'compress' : 'expand'" />
                            </button>
                        </div>
                        <div class="shadow-box mb-3 compose-tight compose-box editor-box" :class="{'edit-mode' : isEditMode, 'editor-fullscreen': fullscreenEditor === 'env'}">
                            <button v-if="fullscreenEditor === 'env'" type="button" class="btn btn-sm btn-normal editor-fullscreen-close" :title="$t('toggleFullscreen')" @click="toggleFullscreen('env')">
                                <font-awesome-icon icon="compress" />
                            </button>
                            <EnvForm v-model="stack.composeENV" :disabled="!isEditMode">
                                <code-mirror
                                    ref="envEditor"
                                    v-model="stack.composeENV"
                                    :extensions="extensionsEnv"
                                    minimal
                                    wrap="true"
                                    :dark="$root.isDark"
                                    tab="true"
                                    :disabled="!isEditMode"
                                    :hasFocus="editorFocus"
                                    :scroll-into-view="false"
                                    preserve-scroll-position
                                    @change="yamlCodeChange"
                                />
                            </EnvForm>
                        </div>
                    </div>

                    <div v-if="isEditMode">
                        <PlugNPiNLabelAssistant
                            v-if="plugNPiNEnabled && !endpoint && logServiceOptions.length > 0"
                            :services="logServiceOptions"
                            @apply="applyPlugNPiNLabels"
                        />

                        <!-- Volumes -->
                        <div v-if="false">
                            <h4 class="mb-3 compose-tight">{{ $t("volume", 2) }}</h4>
                            <div class="shadow-box big-padding mb-3 compose-tight compose-box">
                            </div>
                        </div>

                        <!-- Networks -->
                        <h4 class="mb-3 compose-tight">{{ $t("network", 2) }}</h4>
                        <div class="shadow-box big-padding mb-3 compose-tight compose-box">
                            <NetworkInput />
                        </div>
                    </div>

                    <!-- <div class="shadow-box big-padding mb-3">
                        <div class="mb-3">
                            <label for="name" class="form-label"> Search Templates</label>
                            <input id="name" v-model="name" type="text" class="form-control" placeholder="Search..." required>
                        </div>

                        <prism-editor v-if="false" v-model="yamlConfig" class="yaml-editor" :highlight="highlighter" line-numbers @input="yamlCodeChange"></prism-editor>
                    </div>-->
                </div>
            </div>

            <div v-if="!stack.isManagedByDockge && !processing">
                {{ $t("stackNotManagedByDockgeMsg") }}
            </div>

            <!-- Stack transfer -->
            <StackTransferModal
                v-if="!isAdd && stack.name"
                ref="stackTransferModal"
                :stack="stack"
                :endpoint="endpoint"
                @completed="stackTransferCompleted"
            />

            <BModal v-if="!isAdd && stack.isManagedByDockge && stack.name" v-model="showStackAutoUpdate" :title="$t('stackBulk.title')" no-footer size="lg">
                <StackAutoUpdateBulk
                    v-if="showStackAutoUpdate && (endpoint ? remoteAutoUpdateLoaded : autoUpdateLoaded)"
                    :key="`${endpoint || 'local'}::${stack.name}`"
                    :stack-name="stack.name"
                    :endpoint="endpoint || ''"
                    :default-time="endpoint ? remoteAutoUpdateState.defaultScheduledTime : defaultScheduledTime"
                    @applied="onStackAutoUpdateBulkApplied"
                />
                <p v-else class="text-muted" role="status">{{ $t("stackBulk.loading") }}</p>
            </BModal>

            <NetworkRestartDialog v-if="showNetworkRestart" :key="endpoint + stack.name" :endpoint="endpoint" :stack-name="stack.name" @close="showNetworkRestart = false" @completed="loadStack" />
            <BModal v-model="showDisplayNameDialog" :title="$t('stackDisplayName.edit')" no-footer>
                <form @submit.prevent="saveStackDisplayName">
                    <label for="stack-display-name" class="form-label">{{ $t('stackDisplayName.label') }}</label>
                    <input id="stack-display-name" v-model="displayNameDraft" type="text" class="form-control" maxlength="80" :disabled="displayNameSaving">
                    <div class="form-text">{{ $t('stackDisplayName.hint', { name: stack.name }) }}</div>
                    <div class="d-flex justify-content-end gap-2 mt-3">
                        <button type="button" class="btn btn-normal" :disabled="displayNameSaving" @click="showDisplayNameDialog = false">{{ $t('cancel') }}</button>
                        <button type="submit" class="btn btn-primary" :disabled="displayNameSaving">{{ $t('Save') }}</button>
                    </div>
                </form>
            </BModal>

            <BModal v-model="showStackActionHelp" :title="$t('stackActionHelp.title')" no-footer size="lg">
                <p class="text-muted">{{ $t('stackActionHelp.intro') }}</p>
                <p v-if="isAdd" class="text-muted">{{ $t('stackActionHelp.newStack') }}</p>
                <p v-else-if="stackActionHelpLoading" class="text-muted">{{ $t('stackActionHelp.loading') }}</p>
                <p v-else-if="stackActionHelpError" class="text-warning">{{ stackActionHelpError }}</p>
                <p v-else class="text-muted"><strong>{{ $t('stackActionHelp.cwd') }}:</strong> <code>{{ stackActionHelpCwd }}</code></p>
                <div v-for="action in stackActionHelpItems" :key="action.id" class="stack-action-help-item">
                    <strong>{{ $t(action.label) }}</strong>
                    <p class="mb-1">{{ $t(`stackActionHelp.${action.id}`) }}</p>
                    <template v-if="stackActionHelpCommands[action.id]?.length">
                        <pre v-for="command in stackActionHelpCommands[action.id]" :key="command"><code>{{ command }}</code></pre>
                    </template>
                    <a :href="action.docs" target="_blank" rel="noopener noreferrer">{{ $t('stackActionHelp.docs') }}</a>
                </div>
                <p class="text-muted mb-0">{{ $t('stackActionHelp.dataNotice') }}</p>
            </BModal>

            <!-- Protection des modifications non enregistrées pendant un self-update automatique -->
            <BModal
                v-model="showSelfUpdateEditDialog"
                :title="$t('selfUpdate.editor.title')"
                hide-footer
                @hidden="onSelfUpdateEditDialogHidden"
            >
                <p class="mb-2">{{ $t("selfUpdate.editor.body", { stack: stack.name || $t("compose"), instance: endpointDisplay }) }}</p>
                <p class="form-text mb-3">{{ $t("selfUpdate.editor.hint") }}</p>
                <div class="d-flex flex-wrap gap-2">
                    <button type="button" class="btn btn-primary" :disabled="processing || editLeaseActionPending" @click="saveStackAndResumeSelfUpdate">
                        <font-awesome-icon icon="save" class="me-1" />{{ $t("selfUpdate.editor.saveAndUpdate") }}
                    </button>
                    <button type="button" class="btn btn-warning" :disabled="editLeaseActionPending" @click="deferSelfUpdateForEdit(30)">
                        {{ $t("selfUpdate.editor.defer30") }}
                    </button>
                    <button type="button" class="btn btn-warning" :disabled="editLeaseActionPending" @click="deferSelfUpdateForEdit(60)">
                        {{ $t("selfUpdate.editor.defer60") }}
                    </button>
                    <button type="button" class="btn btn-normal" :disabled="editLeaseActionPending" @click="continueEditingDuringSelfUpdate">
                        {{ $t("selfUpdate.editor.continueEditing") }}
                    </button>
                </div>
            </BModal>

            <!-- Delete Dialog -->
            <BModal
                v-model="showDeleteDialog"
                :cancelTitle="$t('cancel')"
                :okTitle="stack.isExternal && !deleteRemoveFiles ? $t('externalStacks.unregisterAction') : $t('deleteStack')"
                okVariant="danger"
                :okDisabled="!canConfirmDeletion"
                @ok="deleteDialog"
            >
                <template v-if="stack.isExternal">
                    <div class="external-delete-notice">
                        <div class="external-delete-notice__icon"><font-awesome-icon icon="shield-alt" /></div>
                        <div>
                            <strong>{{ $t("externalStacks.deleteTitle") }}</strong>
                            <div class="form-text mt-1">{{ $t("externalStacks.deleteUnregisterHint") }}</div>
                            <code class="external-delete-path">{{ stack.externalPath }}</code>
                        </div>
                    </div>
                    <div class="form-check mt-3">
                        <input id="delete-remove-external-files" v-model="deleteRemoveFiles" type="checkbox" class="form-check-input">
                        <label class="form-check-label text-danger fw-semibold" for="delete-remove-external-files">
                            {{ $t("externalStacks.deleteSourceFiles") }}
                        </label>
                        <div class="form-text">{{ $t("externalStacks.deleteSourceFilesHint") }}</div>
                    </div>
                    <div v-if="deleteRemoveFiles" class="form-check mt-3 external-delete-confirm">
                        <input id="delete-external-confirm" v-model="deleteExternalConfirmed" type="checkbox" class="form-check-input">
                        <label class="form-check-label" for="delete-external-confirm">
                            {{ $t("externalStacks.deleteSourceConfirm", { path: stack.externalPath }) }}
                        </label>
                    </div>
                </template>
                <template v-else>
                    <p>{{ $t("deleteStackMsg") }}</p>
                    <div class="form-check mt-3">
                        <input id="delete-remove-files" v-model="deleteRemoveFiles" type="checkbox" class="form-check-input">
                        <label class="form-check-label" for="delete-remove-files">
                            {{ $t("deleteStackRemoveFiles") }}
                        </label>
                        <div class="form-text">{{ $t("deleteStackRemoveFilesHint") }}</div>
                    </div>
                </template>
                <div class="form-check mt-3">
                    <input id="delete-force" v-model="deleteForce" type="checkbox" class="form-check-input">
                    <label class="form-check-label" for="delete-force">{{ $t("deleteStackForce") }}</label>
                    <div class="form-text">{{ $t("deleteStackForceHint") }}</div>
                </div>
                <section class="mt-3 border-top pt-2 text-break" aria-live="polite">
                    <strong>{{ stack.name }} · {{ endpoint || $t("localInstance") }}</strong>
                    <div class="text-danger fw-semibold mt-2">{{ $t("stackDelete.removed") }}</div>
                    <ul class="mb-2">
                        <li v-for="key in deleteSummary.removed" :key="key">{{ $t(key) }}</li>
                    </ul>
                    <div class="fw-semibold">{{ $t("stackDelete.kept") }}</div>
                    <ul class="mb-2">
                        <li v-for="key in deleteSummary.kept" :key="key">{{ $t(key) }}</li>
                    </ul>
                </section>
                <div v-if="deleteSummary.requiresName">
                    <label class="form-label text-break" for="delete-stack-name">{{ $t("stackDelete.type", { name: stack.name }) }}</label>
                    <input id="delete-stack-name" v-model="deleteTypedName" class="form-control" autocomplete="off" autocapitalize="off" spellcheck="false">
                </div>
            </BModal>
        </div>
    </transition>
</template>

<script>
import StackURLsInput from "../components/StackURLsInput.vue";
import { deletionSummary, deletionTarget } from "../../../common/stack-delete";
import { stackURLLinks } from "../../../common/stack-urls";
import { applyComposeTemplates, DEFAULT_COMPOSE_ENV } from "../../../common/compose-templates";
import CodeMirror from "vue-codemirror6";
import { containerVisibility } from "../container-visibility";
import ContainerLogTabs from "../components/ContainerLogTabs.vue";
import { prepareComposeTimezone } from "../../../common/compose-timezone";
import { yaml } from "@codemirror/lang-yaml";
import { python } from "@codemirror/lang-python";
import { dracula, tomorrow } from "thememirror";
import { lineNumbers, EditorView, keymap } from "@codemirror/view";
import { foldGutter, foldKeymap } from "@codemirror/language";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { parseDocument } from "yaml";
import { editComposeYAML } from "../compose-yaml-edit";
import { repairAndFormatComposeYAML } from "../compose-yaml-format";
import { yamlVariableHighlight, setDefinedVars } from "../composables/codemirrorVariables";

import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import {
    COMBINED_TERMINAL_COLS,
    COMBINED_TERMINAL_ROWS,
    envsubstYAML,
    getCombinedTerminalName,
    getComposeTerminalName,
    getStackLogsTerminalName,
    PROGRESS_TERMINAL_ROWS,
    PAUSED,
    RUNNING
} from "../../../common/util-common";
import { BModal } from "bootstrap-vue-next";
import NetworkInput from "../components/NetworkInput.vue";
import NetworkRestartDialog from "../components/NetworkRestartDialog.vue";
import DeploymentProgress from "../components/DeploymentProgress.vue";
import StackAutoUpdateBulk from "../components/StackAutoUpdateBulk.vue";
import dotenv from "dotenv";
import { renderStackReadme } from "../stack-readme";
import { computed, getCurrentInstance, ref } from "vue";
import { setLowPower, POLL, isVisible } from "../composables/useLowPower";
import { useImageStatus } from "../composables/useImageStatus";
import { DEFAULT_SCHEDULED_TIME } from "../../../common/image-update-time";
import StackScheduleEditor from "../components/StackScheduleEditor.vue";
import StackTransferModal from "../components/StackTransferModal.vue";
import StackReplicationStatus from "../components/StackReplicationStatus.vue";
import PendingStackMoveStatus from "../components/PendingStackMoveStatus.vue";
import RemoteInstanceLinks from "../components/RemoteInstanceLinks.vue";
import PlugNPiNLabelAssistant from "../components/PlugNPiNLabelAssistant.vue";
import StackSecrets from "../components/StackSecrets.vue";
import StackGitPanel from "../components/StackGitPanel.vue";
import ConfigurationTools from "../components/ConfigurationTools.vue";
import EnvForm from "../components/EnvForm.vue";
import StackStatsBadge from "../components/StackStatsBadge.vue";
import StackResourceHistory from "../components/StackResourceHistory.vue";
import ComposeDiagnostics from "../components/ComposeDiagnostics.vue";
import PostUpdateOptions from "../components/PostUpdateOptions.vue";
import { prepareImageSync } from "../compose-drift";
import { applyPlugNPiNLabelsToCompose, PlugNPiNSequenceLabelsError } from "../plugnpin-labels";
import { useStackSchedules } from "../composables/useStackSchedules";

const template = `
services:
  nginx:
    image: nginx:latest
    restart: unless-stopped
    ports:
      - "8080:80"
`;
const envDefault = DEFAULT_COMPOSE_ENV;

let yamlErrorTimeout = null;

let serviceStatusTimeout = null;

export default {
    components: {
        ContainerLogTabs,
        DeploymentProgress,
        NetworkRestartDialog,
        PostUpdateOptions,
        StackURLsInput,
        ComposeDiagnostics,
        NetworkInput,
        StackAutoUpdateBulk,
        FontAwesomeIcon,
        CodeMirror,
        BModal,
        StackScheduleEditor,
        StackTransferModal,
        StackReplicationStatus,
        PendingStackMoveStatus,
        RemoteInstanceLinks,
        PlugNPiNLabelAssistant,
        StackGitPanel,
        StackSecrets,
        ConfigurationTools,
        EnvForm,
        StackStatsBadge,
        StackResourceHistory,
    },
    beforeRouteUpdate(to, from, next) {
        this.showNetworkRestart = false;
        this.containersExpanded = true;
        this.hideStoppedContainers = false;
        this.showStackResourceHistory = false;
        this.exitConfirm(next);
    },
    beforeRouteLeave(to, from, next) {
        this.exitConfirm(next);
    },
    setup() {
        const { enabled: schedulerEnabled } = useStackSchedules();
        const editorFocus = ref(false);
        const {
            statusCache: imageStatuses,
            statusForStack: previewStatusForStack,
            registerRemoteEndpoint,
            unregisterRemoteEndpoint,
            autoUpdateFor,
            setAutoUpdateMode: saveAutoUpdateMode,
            refreshImageStatus,
            defaultScheduledTime,
            autoUpdateLoaded,
        } = useImageStatus();

        const focusEffectHandler = (state, focusing) => {
            editorFocus.value = focusing;
            return null;
        };

        // Extensions communes : repli de code, recherche, auto-fermeture des
        // crochets, mise en évidence des sélections.
        const commonEditing = [
            foldGutter(),
            closeBrackets(),
            highlightSelectionMatches(),
            keymap.of([ ...closeBracketsKeymap, ...searchKeymap, ...foldKeymap ]),
        ];

        // The editor theme follows the app theme (dracula in dark mode,
        // tomorrow in light mode); computed so toggling the theme
        // reconfigures live editors via vue-codemirror6's extension watcher.
        const root = getCurrentInstance().proxy.$root;
        const buildExtensions = (lang) => [
            ...(root.isDark ? [ dracula ] : [ tomorrow ]),
            lang,
            lineNumbers(),
            ...commonEditing,
            yamlVariableHighlight,
            EditorView.focusChangeEffect.of(focusEffectHandler)
        ];

        const extensions = computed(() => buildExtensions(yaml()));
        const extensionsEnv = computed(() => buildExtensions(python()));

        return { extensions,
            extensionsEnv,
            editorFocus,
            imageStatuses,
            previewStatusForStack,
            registerRemoteEndpoint,
            unregisterRemoteEndpoint,
            autoUpdateFor,
            saveAutoUpdateMode,
            refreshImageStatus,
            defaultScheduledTime,
            autoUpdateLoaded,
            schedulerEnabled };
    },
    yamlDoc: null,  // For keeping the yaml comments
    data() {
        return {
            composeDiagnosticsBusy: false,
            jsonConfig: {},
            envsubstJSONConfig: {},
            yamlError: "",
            processing: true,
            showProgressTerminal: false,
            progressTerminalRows: PROGRESS_TERMINAL_ROWS,
            combinedTerminalRows: COMBINED_TERMINAL_ROWS,
            combinedTerminalCols: COMBINED_TERMINAL_COLS,
            stack: {

            },
            serviceStatusList: {},
            containerInstances: [],
            containerLogSelected: false,
            lastContainerInstancesFetchAt: 0,
            containerInstancesLoading: false,
            containerInstancesRequestTimeout: null,
            lastUpdated: null,
            lastStartedAt: null,
            logTimestamps: localStorage.getItem("logTimestampsDefault") === "true",
            logLineWrap: localStorage.getItem("logLineWrap") !== "false",
            logFollowOutput: true,
            isEditMode: false,
            submitted: false,
            personalTemplateApplied: false,
            showDeleteDialog: false,
            deleteTarget: "",
            deleteTypedName: "",
            showNetworkRestart: false,
            showDisplayNameDialog: false,
            showStackActionHelp: false,
            stackActionHelpLoading: false,
            stackActionHelpError: "",
            stackActionHelpCwd: "",
            stackActionHelpCommands: {},
            stackActionHelpTimeout: null,
            stackActionHelpRequestId: 0,
            displayNameDraft: "",
            displayNameSaving: false,
            displayNameSaveTimeout: null,
            deleteRemoveFiles: false,
            deleteForce: false,
            deleteExternalConfirmed: false,
            fullscreenEditor: null,
            newContainerName: "",
            healthcheckTargetService: "",
            healthcheckEditRequest: 0,
            showHealthcheckPicker: false,
            showStackTimezone: false,
            stackTimezoneEnabled: false,
            stackTimezone: "",
            selectedHealthcheckService: "",
            stopServiceStatusTimeout: false,
            selectedLogService: "",
            joinedLogService: "",
            selectedLogSince: "",
            joinedLogSince: "",
            joinedLogTimestamps: false,
            logTerminalJoinRequest: 0,
            terminalScale: localStorage.getItem("terminalScale") || "1",
            containerActionLabels: localStorage.getItem("containerActionLabels") === "1",
            logSearch: "",
            logSearchTimer: null,
            volumeUsage: [],
            volumeUsageLoading: false,
            containersExpanded: true,
            hideStoppedContainers: false,
            autoUpdateSaving: {},
            remoteAutoUpdateLoaded: false,
            remoteAutoUpdateState: {
                defaultAutoUpdateMode: "off",
                defaultScheduledTime: DEFAULT_SCHEDULED_TIME,
                autoUpdateConfig: {},
                pendingAutoUpdates: [],
                updatingImages: [],
            },
            serviceActionProcessing: {},
            stackActionLabels: localStorage.getItem("stackActionLabels") === "1",
            showStackNote: localStorage.getItem("showStackNote") === "1",
            showStackGit: localStorage.getItem("showStackGit") === "1",
            showConfigurationTools: false,
            showStackAutoUpdate: false,
            showStackSchedule: false,
            dozzleUrl: "",
            plugNPiNEnabled: false,
            noteSaving: false,
            noteExpanded: false,
            readmeSaving: false,
            showStackReadme: false,
            showStackResourceHistory: false,
            readmeEditing: false,
            readmeDraft: "",
            showStartGuard: false,
            startGuard: { enabled: false,
                conditions: [],
                watch: false,
                onFailure: "stop",
                onRecovery: "start",
                failureDelaySeconds: 10,
                recoveryDelaySeconds: 5 },
            startGuardStatus: null,
            startGuardSaving: false,
            startGuardTesting: false,
            composePaneWidth: Math.min(75, Math.max(25, Number(localStorage.getItem("composePaneWidth")) || 50)),
            composeCollapsed: localStorage.getItem("composeCollapsed") === "1",
            logsFullscreen: false,
            composeResizing: false,
            composeEditBaseline: null,
            editLeaseSessionId: "",
            editLeaseTimer: null,
            editLeaseActionPending: false,
            showSelfUpdateEditDialog: false,
            selfUpdateEditPromptPending: false,
            selfUpdateEditTarget: "",
            selfUpdateEditDismissedTarget: "",
            selfUpdateEditDeferUntil: 0,
        };
    },
    computed: {
        currentDeleteTarget() {
            return deletionTarget(this.stack, this.endpoint);
        },
        deleteSummary() {
            return deletionSummary(this.stack, this.deleteRemoveFiles, this.deleteForce);
        },
        canConfirmDeletion() {
            return this.showDeleteDialog && !!this.stack.name && this.deleteTarget === this.currentDeleteTarget
                && (!this.deleteSummary.requiresName || this.deleteTypedName === this.stack.name)
                && (!this.deleteSummary.requiresPath || (this.deleteExternalConfirmed && !!this.stack.externalPath));
        },
        stackActionHelpItems() {
            const base = "https://docs.docker.com/reference/cli/docker/compose/";
            return [
                { id: "deploy",
                    label: "deployStack",
                    docs: `${base}up/` },
                { id: "start",
                    label: "startStack",
                    docs: `${base}up/` },
                { id: "restart",
                    label: "restartStack",
                    docs: `${base}restart/` },
                { id: "update",
                    label: "updateStack",
                    docs: `${base}pull/` },
                { id: "recreate",
                    label: "recreateStack",
                    docs: `${base}up/` },
                ...(this.buildServices.length > 0 ? [{ id: "build",
                    label: "buildAndRecreateStack",
                    docs: `${base}build/` }] : []),
                { id: "stop",
                    label: "stopStack",
                    docs: `${base}stop/` },
                { id: "pause",
                    label: "stackActionHelp.pauseAction",
                    docs: `${base}pause/` },
                { id: "unpause",
                    label: "stackActionHelp.unpauseAction",
                    docs: `${base}unpause/` },
                { id: "down",
                    label: "downStack",
                    docs: `${base}down/` },
            ];
        },
        stackDisplayName() {
            return this.stack.displayName || this.stack.name;
        },
        containerView() {
            return containerVisibility(this.containerInstances, this.hideStoppedContainers, this.isEditMode);
        },
        unmatchedContainerInstances() {
            const services = this.jsonConfig.services || {};
            return this.containerView.instances.filter((instance) => !Object.prototype.hasOwnProperty.call(services, instance.service));
        },
        renderedReadme() {
            return renderStackReadme(this.stack.readme || "");
        },
        composeWorkspaceStyle() {
            if (this.composeEffectivelyCollapsed) {
                return { gridTemplateColumns: "minmax(0, 1fr)" };
            }
            return {
                gridTemplateColumns: `minmax(0, ${100 - this.composePaneWidth}fr) 10px minmax(0, ${this.composePaneWidth}fr)`,
            };
        },
        composeEffectivelyCollapsed() {
            return this.composeCollapsed && !this.isEditMode;
        },
        globalSearchFocusSource() {
            const source = this.$route.query?.gsSource;
            return source === "compose" || source === "override" || source === "env" ? source : "";
        },
        hasUnsavedComposeChanges() {
            if (!this.isEditMode || !this.composeEditBaseline) {
                return false;
            }
            return (this.stack.composeYAML ?? "") !== this.composeEditBaseline.composeYAML
                || (this.stack.composeENV ?? "") !== this.composeEditBaseline.composeENV
                || (this.stack.composeOverrideYAML ?? "") !== this.composeEditBaseline.composeOverrideYAML;
        },
        endpointDisplay() {
            return this.$root.endpointDisplayFunction(this.endpoint);
        },
        remoteStackUrl() {
            const agentUrl = this.$root.agentList[this.endpoint]?.url;
            if (!this.endpoint || !agentUrl || !/^https?:/.test(agentUrl) || !this.stack.name) {
                return "";
            }
            return new URL(`compose/${encodeURIComponent(this.stack.name)}`, agentUrl.replace(/\/?$/, "/")).toString();
        },

        urls() {
            if (!this.isEditMode && this.stack.stackUrls) {
                return stackURLLinks(this.stack.stackUrls.links);
            }
            return stackURLLinks(this.envsubstJSONConfig["x-dockge"]?.urls);
        },

        isAdd() {
            return this.$route.path === "/compose" && !this.submitted;
        },

        /**
         * Get the stack from the global stack list, because it may contain more real-time data like status
         * @return {*}
         */
        globalStack() {
            return this.$root.completeStackList[this.stack.name + "_" + this.endpoint];
        },

        status() {
            return this.globalStack?.status;
        },

        active() {
            return this.status === RUNNING;
        },
        isPaused() {
            return this.status === PAUSED;
        },

        buildServices() {
            const services = this.jsonConfig?.services;
            if (!services || Array.isArray(services) || typeof services !== "object") {
                return this.stack.buildServices ?? [];
            }
            return Object.entries(services)
                .filter(([ , service ]) => service && typeof service === "object" && Object.prototype.hasOwnProperty.call(service, "build") && service.build !== null)
                .map(([ name ]) => name)
                .sort();
        },

        terminalName() {
            if (!this.stack.name) {
                return "";
            }
            return getComposeTerminalName(this.endpoint, this.stack.name);
        },

        combinedTerminalName() {
            if (!this.stack.name) {
                return "";
            }
            return getCombinedTerminalName(this.endpoint, this.stack.name);
        },

        logStartLabel() {
            const start = this.selectedLogService ? this.serviceStatusList[this.selectedLogService]?.startedAt : this.lastStartedAt;
            const time = Date.parse(start ?? "");
            return Number.isFinite(time) ? new Date(time).toLocaleString() : "";
        },

        effectiveSelectedLogSince() {
            if (this.selectedLogSince !== "restart") {
                return this.selectedLogSince;
            }

            const serviceStartedAt = this.selectedLogService
                ? this.serviceStatusList[this.selectedLogService]?.startedAt
                : null;
            if (serviceStartedAt) {
                const parsed = Date.parse(serviceStartedAt);
                return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
            }

            const startedTimes = Object.values(this.serviceStatusList ?? {})
                .map((service) => Date.parse(service?.startedAt ?? ""))
                .filter((value) => Number.isFinite(value));
            if (startedTimes.length > 0) {
                const earliest = Math.min(...startedTimes);
                const latest = Math.max(...startedTimes);
                // A full compose restart normally starts every service close together.
                // If starts are spread over more than five minutes, prefer the most
                // recent service restart instead of replaying logs from an old service.
                const selected = latest - earliest <= 5 * 60 * 1000 ? earliest : latest;
                return new Date(selected).toISOString();
            }

            const fallback = Date.parse(this.lastStartedAt ?? "");
            return Number.isFinite(fallback) ? new Date(fallback).toISOString() : "";
        },

        selectedLogTerminalName() {
            if (!this.stack.name) {
                return "";
            }
            const base = getStackLogsTerminalName(this.endpoint, this.stack.name, this.selectedLogService);
            const effectiveSince = this.effectiveSelectedLogSince;
            const since = effectiveSince ? "-since-" + effectiveSince.replace(/[^a-zA-Z0-9_-]/g, "") : "";
            return this.logTimestamps ? base + since + "_ts" : base + since;
        },

        logServiceOptions() {
            if (!this.jsonConfig.services || typeof this.jsonConfig.services !== "object") {
                return [];
            }
            return Object.keys(this.jsonConfig.services);
        },

        containerCount() {
            return Object.keys(this.jsonConfig.services ?? {}).length;
        },

        containerStatusSummary() {
            const counts = {};
            for (const serviceName of Object.keys(this.jsonConfig.services ?? {})) {
                const state = this.serviceStatusList[serviceName]?.state ?? "unknown";
                const category = {
                    healthy: "healthy",
                    running: "noHealthcheck",
                    unhealthy: "unhealthy",
                    starting: "starting",
                    restarting: "restarting",
                    exited: "stopped",
                    dead: "stopped",
                    created: "stopped",
                    paused: "paused",
                }[state] ?? "unknown";
                counts[category] = (counts[category] ?? 0) + 1;
            }

            const categories = [
                [ "healthy", "containerStatusHealthy" ],
                [ "noHealthcheck", "containerStatusNoHealthcheck" ],
                [ "unhealthy", "containerStatusUnhealthy" ],
                [ "starting", "containerStatusStarting" ],
                [ "restarting", "containerStatusRestarting" ],
                [ "stopped", "containerStatusStopped" ],
                [ "paused", "containerStatusPaused" ],
                [ "unknown", "containerStatusUnknown" ],
            ];
            return categories
                .filter(([ state ]) => counts[state])
                .map(([ state, labelKey ]) => ({
                    state,
                    labelKey,
                    count: counts[state],
                }));
        },

        networks() {
            return this.jsonConfig.networks;
        },

        endpoint() {
            return this.stack.endpoint || this.$route.params.endpoint || "";
        },

        url() {
            if (this.stack.endpoint) {
                return `/compose/${this.stack.name}/${this.stack.endpoint}`;
            } else {
                return `/compose/${this.stack.name}`;
            }
        },
    },
    watch: {
        currentDeleteTarget() {
            this.showDeleteDialog = false;
        },
        deleteRemoveFiles() {
            this.deleteTypedName = "";
            this.deleteExternalConfirmed = false;
        },
        deleteForce() {
            this.deleteTypedName = "";
        },
        endpoint: {
            immediate: true,
            handler(value, previous) {
                if (previous) {
                    this.unregisterRemoteEndpoint(previous);
                }
                if (value) {
                    this.registerRemoteEndpoint(value, (endpoint, callback) =>
                        this.$root.emitAgent(endpoint, "watcherImageStatusGet", callback)
                    );
                }
            },
        },
        effectiveSelectedLogSince(value, previousValue) {
            if (this.selectedLogSince === "restart" && previousValue && value && value !== previousValue) {
                this.joinSelectedLogTerminal();
            }
        },
        stackActionLabels(value) {
            localStorage.setItem("stackActionLabels", value ? "1" : "0");
        },
        showStackNote(value) {
            localStorage.setItem("showStackNote", value ? "1" : "0");
        },
        showStackGit(value) {
            localStorage.setItem("showStackGit", value ? "1" : "0");
        },
        containerActionLabels(value) {
            localStorage.setItem("containerActionLabels", value ? "1" : "0");
        },
        hasUnsavedComposeChanges(dirty) {
            if (dirty) {
                this.startComposeEditLease();
            } else {
                this.stopComposeEditLeaseHeartbeat();
                this.releaseComposeEditLease({ clearHold: false,
                    resume: false });
            }
        },
        "stack.composeYAML": {
            handler() {
                if (this.editorFocus) {
                    console.debug("yaml code changed");
                    this.yamlCodeChange();
                }
            },
            deep: true,
        },

        "stack.composeENV": {
            handler() {
                if (this.editorFocus) {
                    console.debug("env code changed");
                    this.yamlCodeChange();
                }
            },
            deep: true,
        },

        jsonConfig: {
            handler() {
                if (!this.editorFocus) {
                    console.debug("jsonConfig changed");

                    try {
                        this.stack.composeYAML = editComposeYAML(this.stack.composeYAML, this.jsonConfig);
                        this.yamlDoc = parseDocument(this.stack.composeYAML);
                        this.yamlError = "";
                    } catch (error) {
                        // Never save a partially rewritten file or leave the form out of sync.
                        this.yamlCodeChange();
                        this.$root.toastError(this.$t("composeVisualEditUnsafe"));
                    }
                }
            },
            deep: true,
        },

        $route(to, from) {
            if (to.query?.gsLine !== from.query?.gsLine || to.query?.gsSource !== from.query?.gsSource || to.query?.gsTerm !== from.query?.gsTerm) {
                this.$nextTick(() => this.focusGlobalSearchResult());
            }
        }
    },
    mounted() {
        this.ensureComposeEditLeaseSession();
        this.loadPlugNPiNIntegrationStatus();
        this.loadDozzleStatus();
        if (this.isAdd) {
            this.processing = false;
            this.isEditMode = true;

            let composeYAML;
            let composeENV;

            const useConfiguredTemplate = !this.$root.composeTemplate;
            if (!useConfiguredTemplate) {
                composeYAML = this.$root.composeTemplate;
                this.$root.composeTemplate = "";
            } else {
                composeYAML = template;
            }
            const useConfiguredEnv = useConfiguredTemplate && !this.$root.envTemplate;
            if (this.$root.envTemplate) {
                composeENV = this.$root.envTemplate;
                this.$root.envTemplate = "";
            } else {
                composeENV = envDefault;
            }

            // Default Values
            this.stack = {
                name: "",
                composeYAML,
                composeENV,
                composeOverrideYAML: "",
                note: "",
                isManagedByDockge: true,
                endpoint: "",
            };
            this.captureComposeEditBaseline();

            this.yamlCodeChange();

            if (useConfiguredTemplate || useConfiguredEnv) {
                // The visual editor first normalizes YAML (including networks).
                // Take the baseline after that render, before accepting user input.
                this.$nextTick(() => {
                    const draft = this.stack;
                    const initial = { composeYAML: draft.composeYAML,
                        composeENV: draft.composeENV };
                    this.captureComposeEditBaseline();
                    this.$root.getSocket().emit("getSettings", (res) => {
                        if (!res?.ok || !this.isAdd || this.personalTemplateApplied || this.stack !== draft) {
                            return;
                        }
                        const wasUntouched = !this.hasUnsavedComposeChanges;
                        applyComposeTemplates(this.stack, initial, res.data || {}, useConfiguredTemplate, useConfiguredEnv);
                        this.yamlCodeChange();
                        if (wasUntouched) {
                            this.$nextTick(() => this.captureComposeEditBaseline());
                        }
                    });
                });
            }

        } else {
            this.stack.name = this.$route.params.stackName;
            this.loadStack();
        }

        this.requestServiceStatus();
        document.addEventListener("visibilitychange", this.onVisibilityServiceStatus);
        window.addEventListener("keydown", this.handleWorkspaceEscape);
    },
    unmounted() {
        if (this.endpoint) {
            this.unregisterRemoteEndpoint(this.endpoint);
        }
        clearTimeout(this.stackActionHelpTimeout);
        clearTimeout(this.displayNameSaveTimeout);
        clearTimeout(this.containerInstancesRequestTimeout);
        this.stopComposeEditLeaseHeartbeat();
        this.releaseComposeEditLease({ clearHold: false,
            resume: false });
        document.removeEventListener("visibilitychange", this.onVisibilityServiceStatus);
        window.removeEventListener("keydown", this.handleWorkspaceEscape);
        this.stopComposeResize();
        clearTimeout(serviceStatusTimeout);
        if (this.logSearchTimer) {
            clearTimeout(this.logSearchTimer);
        }
    },
    methods: {
        setStackURLs(urls) {
            if (!this.jsonConfig["x-dockge"]) {
                this.jsonConfig["x-dockge"] = {};
            }
            this.jsonConfig["x-dockge"].urls = urls;
        },
        openStackActionHelp() {
            clearTimeout(this.stackActionHelpTimeout);
            const requestId = ++this.stackActionHelpRequestId;
            this.showStackActionHelp = true;
            this.stackActionHelpCommands = {};
            this.stackActionHelpCwd = "";
            this.stackActionHelpError = "";
            if (this.isAdd) {
                this.stackActionHelpLoading = false;
                return;
            }

            this.stackActionHelpLoading = true;
            this.stackActionHelpTimeout = setTimeout(() => {
                if (requestId !== this.stackActionHelpRequestId) {
                    return;
                }
                this.stackActionHelpLoading = false;
                this.stackActionHelpError = this.$t("stackActionHelp.unavailable");
            }, 12000);
            this.$root.emitAgent(this.endpoint, "stackActionCommandPreview", this.stack.name, (res) => {
                if (requestId !== this.stackActionHelpRequestId) {
                    return;
                }
                clearTimeout(this.stackActionHelpTimeout);
                this.stackActionHelpLoading = false;
                if (res.ok) {
                    this.stackActionHelpCommands = res.commands;
                    this.stackActionHelpCwd = res.cwd;
                } else {
                    this.stackActionHelpError = res.msg || this.$t("stackActionHelp.unavailable");
                }
            });
        },
        openDisplayNameDialog() {
            this.displayNameDraft = this.stack.displayName || "";
            this.showDisplayNameDialog = true;
        },
        saveStackDisplayName() {
            if (this.displayNameSaving) {
                return;
            }
            this.displayNameSaving = true;
            let settled = false;
            this.displayNameSaveTimeout = setTimeout(() => {
                if (settled) {
                    return;
                }
                settled = true;
                this.displayNameSaving = false;
                this.$root.toastRes({
                    ok: false,
                    msg: "stackDisplayName.unavailable",
                    msgi18n: true,
                });
            }, 15000);
            this.$root.emitAgent(this.endpoint, "saveStackDisplayName", this.stack.name, this.displayNameDraft, (res) => {
                if (settled) {
                    return;
                }
                settled = true;
                clearTimeout(this.displayNameSaveTimeout);
                this.displayNameSaving = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.stack.displayName = res.displayName;
                    this.showDisplayNameDialog = false;
                }
            });
        },
        instanceDetailsRoute(containerId) {
            return {
                name: this.endpoint ? "containerDetailsEndpoint" : "containerDetails",
                params: {
                    stackName: this.stack.name,
                    containerId,
                    ...(this.endpoint ? { endpoint: this.endpoint } : {}),
                },
            };
        },
        toggleLogsFullscreen() {
            this.logsFullscreen = !this.logsFullscreen;
            this.$nextTick(this.resizeCombinedTerminal);
        },
        toggleComposeCollapsed() {
            this.composeCollapsed = !this.composeCollapsed;
            localStorage.setItem("composeCollapsed", this.composeCollapsed ? "1" : "0");
            this.$nextTick(this.resizeCombinedTerminal);
        },
        handleWorkspaceEscape(event) {
            if (event.key !== "Escape") {
                return;
            }
            if (this.logsFullscreen) {
                this.logsFullscreen = false;
                this.$nextTick(this.resizeCombinedTerminal);
            }
        },
        startComposeResize(event) {
            if (this.$root.windowWidth < 992) {
                return;
            }
            event.preventDefault();
            this.composeResizing = true;
            document.body.classList.add("compose-resizing");
            window.addEventListener("pointermove", this.moveComposeResize);
            window.addEventListener("pointerup", this.stopComposeResize, { once: true });
        },
        moveComposeResize(event) {
            if (!this.composeResizing) {
                return;
            }
            const bounds = this.$refs.composeWorkspace?.getBoundingClientRect();
            if (!bounds?.width) {
                return;
            }
            const editorWidth = ((bounds.right - event.clientX) / bounds.width) * 100;
            this.composePaneWidth = Math.min(75, Math.max(25, Math.round(editorWidth)));
            this.resizeCombinedTerminal();
        },
        stopComposeResize() {
            if (this.composeResizing) {
                localStorage.setItem("composePaneWidth", String(this.composePaneWidth));
            }
            this.composeResizing = false;
            document.body.classList.remove("compose-resizing");
            window.removeEventListener("pointermove", this.moveComposeResize);
            window.removeEventListener("pointerup", this.stopComposeResize);
        },
        resizeComposeBy(delta) {
            this.composePaneWidth = Math.min(75, Math.max(25, this.composePaneWidth + delta));
            localStorage.setItem("composePaneWidth", String(this.composePaneWidth));
            this.$nextTick(this.resizeCombinedTerminal);
        },
        async copyRawCompose() {
            const content = this.stack.composeYAML || "";
            try {
                await navigator.clipboard.writeText(content);
            } catch {
                const textarea = document.createElement("textarea");
                textarea.value = content;
                textarea.style.position = "fixed";
                textarea.style.opacity = "0";
                document.body.appendChild(textarea);
                textarea.select();
                document.execCommand("copy");
                textarea.remove();
            }
            this.$root.toastSuccess(this.$t("rawComposeCopied"));
        },
        async loadDozzleStatus() {
            try {
                const token = this.$root.getAuthToken();
                const [ settingsResponse, statusResponse ] = await Promise.all([
                    fetch("/api/watcher/dozzle/settings", { headers: { "Authorization": `Bearer ${token}` } }),
                    fetch("/api/watcher/dozzle/status", { headers: { "Authorization": `Bearer ${token}` } }),
                ]);
                const settings = await settingsResponse.json();
                const status = await statusResponse.json();
                if (settings.data?.enabled && status.status === "running") {
                    this.dozzleUrl = settings.data.customUrl?.trim() || `http://${window.location.hostname}:${settings.data.port}`;
                }
            } catch {
                this.dozzleUrl = "";
            }
        },
        async loadPlugNPiNIntegrationStatus() {
            try {
                const token = this.$root.getAuthToken();
                const response = await fetch("/api/integrations/plugnpin/settings", {
                    headers: { "Authorization": `Bearer ${token}` },
                });
                if (!response.ok) {
                    return;
                }
                const payload = await response.json();
                this.plugNPiNEnabled = payload.ok === true && payload.data?.enabled === true;
            } catch {
                // The optional integration must never affect the Compose page.
                this.plugNPiNEnabled = false;
            }
        },

        applyPlugNPiNLabels({ service, labels }) {
            try {
                this.stack.composeYAML = applyPlugNPiNLabelsToCompose(this.stack.composeYAML, service, labels);
                this.yamlCodeChange();
                this.$root.toastSuccess(this.$t("plugnpin.labels.applied"));
            } catch (error) {
                if (error instanceof PlugNPiNSequenceLabelsError) {
                    this.$root.toastError(this.$t("plugnpin.labels.sequenceUnsupported"));
                    return;
                }
                this.$root.toastError(error instanceof Error ? error.message : String(error));
            }
        },

        agentOptionLabel(endpoint) {
            const name = this.$root.endpointDisplayFunction(endpoint);
            const status = this.$root.agentStatusList[endpoint];
            const statusLabel = status === "online"
                ? this.$t("agentOnline")
                : status === "offline"
                    ? this.$t("agentOffline")
                    : status ? this.$t(status) : "";
            const technical = endpoint
                ? name !== endpoint ? endpoint : ""
                : this.$t("localInstance");
            return [ name, technical, statusLabel ].filter(Boolean).join(" — ");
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

        startServiceStatusTimeout() {
            clearTimeout(serviceStatusTimeout);
            // Cadence selon le mode low-power (5 s / 30 s)
            serviceStatusTimeout = setTimeout(async () => {
                this.requestServiceStatus();
            }, POLL.service());
        },

        requestServiceStatus() {
            // Do not request if it is add mode
            if (this.isAdd) {
                return;
            }

            // Onglet caché : on ne sollicite pas docker (pause), on se contente
            // de re-planifier ; le retour de visibilité forcera un refresh.
            if (!isVisible()) {
                if (!this.stopServiceStatusTimeout) {
                    this.startServiceStatusTimeout();
                }
                return;
            }

            this.$root.emitAgent(this.endpoint, "serviceStatusList", this.stack.name, (res) => {
                if (res.ok) {
                    this.serviceStatusList = res.serviceStatusList;
                    this.lastUpdated = res.lastUpdated ?? null;
                    this.lastStartedAt = res.lastStartedAt ?? null;
                    setLowPower(res.lowPowerMode);
                }
                if (!this.stopServiceStatusTimeout) {
                    this.startServiceStatusTimeout();
                }
            });
            if (!this.isEditMode && Date.now() - this.lastContainerInstancesFetchAt >= 15000) {
                this.loadContainerInstances();
            }
        },

        loadContainerInstances() {
            if (this.containerInstancesLoading || !this.stack.name) {
                return;
            }
            this.containerInstancesLoading = true;
            this.lastContainerInstancesFetchAt = Date.now();
            const stackName = this.stack.name;
            const endpoint = this.endpoint;
            this.containerInstancesRequestTimeout = setTimeout(() => {
                this.containerInstancesLoading = false;
            }, 10000);
            this.$root.emitAgent(this.endpoint, "containerInstances", stackName, (res) => {
                clearTimeout(this.containerInstancesRequestTimeout);
                this.containerInstancesLoading = false;
                if (res.ok && this.stack.name === stackName && this.endpoint === endpoint) {
                    this.containerInstances = res.instances;
                }
            });
        },

        onVisibilityServiceStatus() {
            // Retour de visibilité : refresh immédiat
            if (isVisible() && !this.stopServiceStatusTimeout && !this.isAdd) {
                this.requestServiceStatus();
            }
        },

        ensureComposeEditLeaseSession() {
            if (this.editLeaseSessionId) {
                return this.editLeaseSessionId;
            }

            const cryptoApi = window.crypto;
            if (!cryptoApi?.getRandomValues) {
                throw new Error("Secure random generator unavailable");
            }

            const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
            const randomPart = Array.from(
                bytes,
                (byte) => byte.toString(16).padStart(2, "0")
            ).join("");
            this.editLeaseSessionId = `compose-${randomPart}`;
            return this.editLeaseSessionId;
        },

        captureComposeEditBaseline() {
            this.composeEditBaseline = {
                composeYAML: this.stack.composeYAML ?? "",
                composeENV: this.stack.composeENV ?? "",
                composeOverrideYAML: this.stack.composeOverrideYAML ?? "",
            };
        },

        startComposeEditLease() {
            if (!this.hasUnsavedComposeChanges) {
                return;
            }
            this.ensureComposeEditLeaseSession();
            this.syncComposeEditLease();
            if (!this.editLeaseTimer) {
                this.editLeaseTimer = window.setInterval(() => this.syncComposeEditLease(), 20_000);
            }
        },

        stopComposeEditLeaseHeartbeat() {
            if (this.editLeaseTimer) {
                window.clearInterval(this.editLeaseTimer);
                this.editLeaseTimer = null;
            }
        },

        syncComposeEditLease(holdMinutes) {
            if (!this.hasUnsavedComposeChanges && !holdMinutes) {
                return;
            }
            const payload = {
                sessionId: this.ensureComposeEditLeaseSession(),
                stackName: this.stack.name || "new-stack",
                dirty: this.hasUnsavedComposeChanges,
                ...(holdMinutes ? { holdMinutes } : {}),
            };
            this.$root.emitAgent(this.endpoint, "composeEditLeaseUpdate", payload, (res) => {
                if (res?.ok) {
                    this.applyComposeEditLeaseStatus(res.data);
                }
            });
        },

        applyComposeEditLeaseStatus(data) {
            const operation = data?.operation ?? {};
            const blockedByEditor = operation.state === "scheduled" && operation.deferredBy === "active-editor";
            this.selfUpdateEditPromptPending = blockedByEditor;
            if (!blockedByEditor) {
                return;
            }

            const target = operation.targetImage || data?.remoteDigest || "pending-update";
            this.selfUpdateEditTarget = target;
            if (
                this.hasUnsavedComposeChanges
                && Date.now() >= this.selfUpdateEditDeferUntil
                && this.selfUpdateEditDismissedTarget !== target
            ) {
                this.showSelfUpdateEditDialog = true;
            }
        },

        releaseComposeEditLease({ clearHold = false, resume = false } = {}) {
            if (!this.editLeaseSessionId) {
                return;
            }
            this.$root.emitAgent(this.endpoint, "composeEditLeaseRelease", {
                sessionId: this.editLeaseSessionId,
                clearHold,
                resume,
            }, () => {});
        },

        deferSelfUpdateForEdit(minutes) {
            this.editLeaseActionPending = true;
            this.selfUpdateEditDeferUntil = Date.now() + minutes * 60_000;
            this.selfUpdateEditDismissedTarget = "";
            this.showSelfUpdateEditDialog = false;
            const payload = {
                sessionId: this.ensureComposeEditLeaseSession(),
                stackName: this.stack.name || "new-stack",
                dirty: this.hasUnsavedComposeChanges,
                holdMinutes: minutes,
            };
            this.$root.emitAgent(this.endpoint, "composeEditLeaseUpdate", payload, (res) => {
                this.editLeaseActionPending = false;
                if (res?.ok) {
                    this.applyComposeEditLeaseStatus(res.data);
                    this.$root.toastSuccess(this.$t("selfUpdate.editor.deferred", { minutes }));
                } else {
                    this.$root.toastRes(res);
                }
            });
        },

        continueEditingDuringSelfUpdate() {
            this.selfUpdateEditDismissedTarget = this.selfUpdateEditTarget || "pending-update";
            this.showSelfUpdateEditDialog = false;
        },

        onSelfUpdateEditDialogHidden() {
            if (
                this.selfUpdateEditPromptPending
                && Date.now() >= this.selfUpdateEditDeferUntil
                && this.selfUpdateEditTarget
            ) {
                this.selfUpdateEditDismissedTarget = this.selfUpdateEditTarget;
            }
        },

        saveStackAndResumeSelfUpdate() {
            this.saveStackInternal(true);
        },

        exitConfirm(next) {
            if (this.isEditMode) {
                if (confirm(this.$t("confirmLeaveStack"))) {
                    this.exitAction();
                    next();
                } else {
                    next(false);
                }
            } else {
                this.exitAction();
                next();
            }
        },

        exitAction() {
            console.log("exitAction");
            this.stopComposeEditLeaseHeartbeat();
            this.releaseComposeEditLease({ clearHold: false,
                resume: false });
            this.stopServiceStatusTimeout = true;
            clearTimeout(serviceStatusTimeout);

            // Leave Combined Terminal
            console.debug("leaveCombinedTerminal", this.endpoint, this.stack.name);
            this.$root.emitAgent(this.endpoint, "leaveCombinedTerminal", this.stack.name, () => {});
            if (this.joinedLogService !== undefined) {
                this.$root.emitAgent(this.endpoint, "leaveStackLogsTerminal", this.stack.name, this.joinedLogService, this.logTimestamps, this.joinedLogSince, () => {});
            }
        },

        bindTerminal() {
            this.$refs.progressTerminal?.bind(this.endpoint, this.terminalName);
            // Rejoint le bon terminal logs (avec ou sans timestamps selon l'état actuel)
            this.joinSelectedLogTerminal();
        },

        joinSelectedLogTerminal() {
            if (!this.stack.name) {
                return;
            }

            const requestId = ++this.logTerminalJoinRequest;
            const previousService = this.joinedLogService;
            const previousSince = this.joinedLogSince;
            const previousTimestamps = this.joinedLogTimestamps;
            const nextService = this.selectedLogService;
            const nextSince = this.effectiveSelectedLogSince;
            const nextTimestamps = this.logTimestamps;
            const nextTerminalName = this.selectedLogTerminalName;

            const joinNextTerminal = () => {
                if (requestId !== this.logTerminalJoinRequest) {
                    return;
                }

                this.$root.emitAgent(this.endpoint, "joinStackLogsTerminal", this.stack.name, nextService, nextTimestamps, nextSince, (res) => {
                    if (requestId !== this.logTerminalJoinRequest) {
                        return;
                    }

                    if (res.ok) {
                        this.joinedLogService = nextService;
                        this.joinedLogSince = nextSince;
                        this.joinedLogTimestamps = nextTimestamps;
                        this.$nextTick(() => {
                            if (requestId === this.logTerminalJoinRequest) {
                                this.$refs.combinedTerminal?.bind(this.endpoint, nextTerminalName);
                            }
                        });
                    } else {
                        this.$root.toastRes(res);
                    }
                });
            };

            if (previousService !== undefined) {
                this.$root.emitAgent(
                    this.endpoint,
                    "leaveStackLogsTerminal",
                    this.stack.name,
                    previousService,
                    previousTimestamps,
                    previousSince,
                    () => joinNextTerminal()
                );
            } else {
                joinNextTerminal();
            }
        },

        refreshSelectedLogTerminal() {
            this.joinSelectedLogTerminal();
        },

        toggleLogTimestamps() {
            this.logTimestamps = !this.logTimestamps;
            this.joinSelectedLogTerminal();
        },

        toggleLogLineWrap() {
            this.logLineWrap = !this.logLineWrap;
            localStorage.setItem("logLineWrap", String(this.logLineWrap));
        },

        toggleLogFollow() {
            this.logFollowOutput = !this.logFollowOutput;
        },

        clearLogDisplay() {
            clearTimeout(this.logSearchTimer);
            this.logSearchTimer = null;
            this.logSearch = "";
            this.$refs.combinedTerminal?.clearLogDisplay();
        },

        async copyLogLines(limit) {
            const lines = this.$refs.combinedTerminal?.getCapturedLogLines(limit) ?? [];
            if (lines.length === 0) {
                this.$root.toastError(this.$t("logCopyEmpty"));
                return;
            }

            const content = lines.join("\n");
            try {
                await navigator.clipboard.writeText(content);
            } catch {
                const textarea = document.createElement("textarea");
                textarea.value = content;
                textarea.style.position = "fixed";
                textarea.style.opacity = "0";
                document.body.appendChild(textarea);
                textarea.select();
                document.execCommand("copy");
                textarea.remove();
            }
            this.$root.toastSuccess(this.$t("logCopied", { count: lines.length }));
        },

        searchLogs(previous) {
            const found = this.$refs.combinedTerminal?.search(this.logSearch, previous);
            if (this.logSearch && found === false) {
                this.$root.toastError(this.$t("logSearchNoMatch"));
            }
        },

        scheduleLogSearch() {
            if (this.logSearchTimer) {
                clearTimeout(this.logSearchTimer);
            }
            this.logSearchTimer = setTimeout(() => {
                this.logSearchTimer = null;
                this.$refs.combinedTerminal?.search(this.logSearch, false);
            }, 250);
        },

        loadVolumeUsage() {
            if (!this.stack.name) {
                return;
            }
            this.volumeUsageLoading = true;
            this.$root.emitAgent(this.endpoint, "getStackVolumeUsage", this.stack.name, (res) => {
                this.volumeUsageLoading = false;
                if (res.ok) {
                    this.volumeUsage = res.data ?? [];
                } else {
                    this.$root.toastRes(res);
                }
            });
        },

        volumeUsageForService(serviceName) {
            return this.volumeUsage
                .filter((item) => item.service === serviceName)
                .flatMap((item) => item.mounts ?? []);
        },

        toggleContainers() {
            this.containersExpanded = !this.containersExpanded;
            this.$nextTick(() => {
                this.$refs.combinedTerminal?.updateTerminalSize();
            });
        },

        containerStatusClass(state) {
            if (state === "healthy" || state === "noHealthcheck") {
                return "status-ok";
            }
            if (state === "unhealthy" || state === "stopped") {
                return "status-error";
            }
            if (state === "starting" || state === "restarting") {
                return "status-warning";
            }
            return "status-neutral";
        },

        normalizeLogServiceSelection() {
            if (this.selectedLogService && !this.logServiceOptions.includes(this.selectedLogService)) {
                this.selectedLogService = "";
                this.joinSelectedLogTerminal();
            }
        },

        imagePreviewForService(serviceName) {
            const image = this.envsubstJSONConfig?.services?.[serviceName]?.image;
            return this.previewStatusForStack(this.stack.name, this.endpoint).find(status =>
                status.image === image
            )?.image ?? "";
        },
        imageUpdateForService(serviceName) {
            const image = this.envsubstJSONConfig?.services?.[serviceName]?.image;
            if (!image || !this.stack.name) {
                return null;
            }

            return this.imageStatuses.find((status) =>
                status.stack === this.stack.name
                && status.image === image
                && status.hasUpdate
                && !status.error
            ) ?? null;
        },

        autoUpdateForService(serviceName) {
            const image = this.envsubstJSONConfig?.services?.[serviceName]?.image;
            if (!image || !this.stack.name) {
                return null;
            }
            if (!this.endpoint) {
                return this.autoUpdateLoaded ? this.autoUpdateFor(this.stack.name, image) : null;
            }
            if (!this.remoteAutoUpdateLoaded) {
                return null;
            }

            const key = `${this.stack.name}::${image}`;
            const config = this.remoteAutoUpdateState.autoUpdateConfig?.[key];
            return {
                mode: config?.mode ?? "inherit",
                defaultMode: this.remoteAutoUpdateState.defaultAutoUpdateMode,
                time: config?.time ?? this.remoteAutoUpdateState.defaultScheduledTime,
                pending: this.remoteAutoUpdateState.pendingAutoUpdates?.includes(key) ?? false,
                updating: this.remoteAutoUpdateState.updatingImages?.includes(key) ?? false,
            };
        },

        loadRemoteAutoUpdateState() {
            if (!this.endpoint) {
                this.remoteAutoUpdateLoaded = false;
                return;
            }
            this.$root.emitAgent(this.endpoint, "watcherImageAutoUpdateGet", (res) => {
                if (res?.ok) {
                    this.remoteAutoUpdateState = {
                        defaultAutoUpdateMode: res.data?.defaultAutoUpdateMode ?? "off",
                        defaultScheduledTime: res.data?.defaultScheduledTime ?? DEFAULT_SCHEDULED_TIME,
                        autoUpdateConfig: res.data?.autoUpdateConfig ?? {},
                        pendingAutoUpdates: res.data?.pendingAutoUpdates ?? [],
                        updatingImages: res.data?.updatingImages ?? [],
                    };
                    this.remoteAutoUpdateLoaded = true;
                } else {
                    this.remoteAutoUpdateLoaded = false;
                }
            });
        },

        async onStackAutoUpdateBulkApplied() {
            this.showStackAutoUpdate = false;
            if (this.endpoint) {
                this.loadRemoteAutoUpdateState();
            } else {
                await this.refreshImageStatus();
            }
            this.$root.toastRes({ ok: true,
                msg: this.$t("stackBulk.saved") });
        },

        async setServiceAutoUpdate(serviceName, { mode, time }) {
            const image = this.envsubstJSONConfig?.services?.[serviceName]?.image;
            if (!image || !this.stack.name) {
                return;
            }

            this.autoUpdateSaving[serviceName] = true;
            let result;
            if (this.endpoint) {
                const key = `${this.stack.name}::${image}`;
                result = await new Promise((resolve) => {
                    this.$root.emitAgent(
                        this.endpoint,
                        "watcherImageAutoUpdateSet",
                        { key,
                            mode,
                            ...(mode === "scheduled" && time !== undefined ? { time } : {}) },
                        (res) => resolve({
                            ok: res?.ok === true,
                            message: res?.msg ?? res?.message,
                            data: res?.data,
                        })
                    );
                });
                if (result.ok && result.data) {
                    this.remoteAutoUpdateState = {
                        defaultAutoUpdateMode: result.data.defaultAutoUpdateMode ?? "off",
                        defaultScheduledTime: result.data.defaultScheduledTime ?? DEFAULT_SCHEDULED_TIME,
                        autoUpdateConfig: result.data.autoUpdateConfig ?? {},
                        pendingAutoUpdates: result.data.pendingAutoUpdates ?? [],
                        updatingImages: result.data.updatingImages ?? [],
                    };
                    this.remoteAutoUpdateLoaded = true;
                }
            } else {
                result = await this.saveAutoUpdateMode(this.stack.name, image, mode, time);
            }
            this.autoUpdateSaving[serviceName] = false;
            this.$root.toastRes({
                ok: result.ok,
                msg: result.ok
                    ? this.$t(mode === "immediate" ? "watcher.status.autoUpdateImmediateStarted" : "watcher.status.autoUpdateSaved")
                    : result.message,
            });
        },

        runServiceAction(serviceName, action) {
            if ([ "recreate", "pull-recreate" ].includes(action) && !confirm(this.$t(action === "recreate" ? "recreateStackMsg" : "pullAndRecreateStackMsg"))) {
                return;
            }
            this.serviceActionProcessing[serviceName] = true;
            this.$root.emitAgent(this.endpoint, "serviceAction", this.stack.name, serviceName, action, (res) => {
                this.serviceActionProcessing[serviceName] = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.loadStack();
                }
            });
        },

        resizeCombinedTerminal() {
            localStorage.setItem("terminalScale", this.terminalScale);
            this.$nextTick(() => this.$refs.combinedTerminal?.updateTerminalSize());
        },

        loadStack() {
            this.processing = true;
            this.$root.emitAgent(this.endpoint, "getStack", this.stack.name, (res) => {
                if (res.ok) {
                    this.stack = res.stack;
                    this.captureComposeEditBaseline();
                    this.startGuard = {
                        enabled: res.stack.startGuard?.enabled === true,
                        conditions: (res.stack.startGuard?.conditions || []).map((condition) => ({
                            type: condition.type === "systemd" ? "systemd" : "mount",
                            target: condition.target || "",
                            ...(condition.mountPoint ? { mountPoint: condition.mountPoint } : {}),
                        })),
                        watch: res.stack.startGuard?.watch === true,
                        onFailure: res.stack.startGuard?.onFailure === "none" ? "none" : "stop",
                        onRecovery: res.stack.startGuard?.onRecovery === "none" ? "none" : "start",
                        failureDelaySeconds: Number.isInteger(res.stack.startGuard?.failureDelaySeconds) ? res.stack.startGuard.failureDelaySeconds : 10,
                        recoveryDelaySeconds: Number.isInteger(res.stack.startGuard?.recoveryDelaySeconds) ? res.stack.startGuard.recoveryDelaySeconds : 5,
                    };
                    this.startGuardStatus = null;
                    this.yamlCodeChange();
                    this.processing = false;
                    this.bindTerminal();
                    this.loadVolumeUsage();
                    this.loadRemoteAutoUpdateState();
                    this.$nextTick(() => this.focusGlobalSearchResult());
                } else {
                    this.$root.toastRes(res);
                }
            });
        },

        overrideDraft() {
            const yaml = this.stack.composeOverrideYAML ?? "";
            // Older agents only accept the original string argument.
            if (this.isAdd || typeof this.stack.activeOverride !== "string") {
                return yaml;
            }
            return { activeOverride: this.stack.activeOverride,
                yaml };
        },

        async deployStack() {
            this.processing = true;

            if (!this.jsonConfig.services) {
                this.$root.toastError(this.$t("noServicesFound"));
                this.processing = false;
                return;
            }

            // Check if services is object
            if (typeof this.jsonConfig.services !== "object") {
                this.$root.toastError(this.$t("servicesMustBeObject"));
                this.processing = false;
                return;
            }

            let serviceNameList = Object.keys(this.jsonConfig.services);

            // Set the stack name if empty, use the first container name
            if (!this.stack.name && serviceNameList.length > 0) {
                let serviceName = serviceNameList[0];
                let service = this.jsonConfig.services[serviceName];

                if (service && service.container_name) {
                    this.stack.name = service.container_name;
                } else {
                    this.stack.name = serviceName;
                }
            }

            await this.$nextTick();
            if (!await this.$refs.composeDiagnostics.confirmSave()) {
                this.processing = false;
                return;
            }
            this.bindTerminal();

            this.$root.emitAgent(this.stack.endpoint, "deployStack", this.stack.name, this.stack.composeYAML, this.stack.composeENV, this.isAdd, this.overrideDraft(), (res) => {
                this.processing = false;
                this.$root.toastRes(res);

                if (res.ok) {
                    const resume = this.selfUpdateEditPromptPending && Date.now() >= this.selfUpdateEditDeferUntil;
                    this.stopComposeEditLeaseHeartbeat();
                    this.captureComposeEditBaseline();
                    this.releaseComposeEditLease({ clearHold: resume,
                        resume });
                    this.selfUpdateEditPromptPending = false;
                    this.showSelfUpdateEditDialog = false;
                    this.isEditMode = false;
                    if (!this.isAdd) {
                        this.loadStack();
                    }
                    this.$router.push(this.url);
                }
            });
        },

        saveStack() {
            const resume = this.selfUpdateEditPromptPending && Date.now() >= this.selfUpdateEditDeferUntil;
            this.saveStackInternal(resume);
        },

        async saveStackInternal(resumeAfterSave = false) {
            this.processing = true;
            if (!await this.$refs.composeDiagnostics.confirmSave()) {
                this.processing = false;
                return;
            }

            this.$root.emitAgent(this.stack.endpoint, "saveStack", this.stack.name, this.stack.composeYAML, this.stack.composeENV, this.isAdd, this.overrideDraft(), (res) => {
                this.processing = false;
                this.$root.toastRes(res);

                if (res.ok) {
                    this.stopComposeEditLeaseHeartbeat();
                    this.captureComposeEditBaseline();
                    this.releaseComposeEditLease({ clearHold: resumeAfterSave,
                        resume: resumeAfterSave });
                    this.selfUpdateEditPromptPending = false;
                    this.selfUpdateEditDismissedTarget = "";
                    this.selfUpdateEditDeferUntil = 0;
                    this.showSelfUpdateEditDialog = false;
                    this.isEditMode = false;
                    if (!this.isAdd) {
                        this.loadStack();
                    }
                    this.$router.push(this.url);
                }
            });
        },

        prepareComposeImageSync(item) {
            if (item.running.length !== 1 || this.stack.isExternal || !window.confirm(this.$t("composeDiagnostics.syncConfirm"))) {
                return;
            }
            try {
                const override = parseDocument(this.stack.composeOverrideYAML || "").toJS() || {};
                const field = override.services?.[item.service]?.image !== undefined ? "composeOverrideYAML" : "composeYAML";
                const next = prepareImageSync(this.stack[field], item.service, item.running[0]);
                if (!this.isEditMode) {
                    this.enableEditMode();
                }
                this.stack[field] = next;
                this.yamlCodeChange();
            } catch {
                this.$root.toastError(this.$t("composeDiagnostics.manualSync"));
            }
        },

        startStack() {
            this.processing = true;

            this.$root.emitAgent(this.endpoint, "startStack", this.stack.name, (res) => {
                this.processing = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.refreshSelectedLogTerminal();
                }
            });
        },

        stopStack() {
            this.processing = true;

            this.$root.emitAgent(this.endpoint, "stopStack", this.stack.name, (res) => {
                this.processing = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.refreshSelectedLogTerminal();
                }
            });
        },

        downStack() {
            if (!confirm(this.$t("stackActionHelp.downConfirm"))) {
                return;
            }
            this.processing = true;

            this.$root.emitAgent(this.endpoint, "downStack", this.stack.name, (res) => {
                this.processing = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.refreshSelectedLogTerminal();
                }
            });
        },

        setStackPaused(paused) {
            this.processing = true;
            this.$root.emitAgent(this.endpoint, "setStackPaused", this.stack.name, paused, (res) => {
                this.processing = false;
                this.$root.toastRes(res);
            });
        },

        restartStack() {
            this.processing = true;

            this.$root.emitAgent(this.endpoint, "restartStack", this.stack.name, (res) => {
                this.processing = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.showProgressTerminal = false;
                    this.loadStack();
                }
            });
        },

        recreateStack() {
            if (!confirm(this.$t("recreateStackMsg"))) {
                return;
            }
            this.processing = true;

            this.$root.emitAgent(this.endpoint, "recreateStack", this.stack.name, (res) => {
                this.processing = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.refreshSelectedLogTerminal();
                }
            });
        },

        updateGitBuild(mode) {
            const plan = this.stack.gitBuildPlan;
            const steps = [ this.$t("gitBuild." + mode) ];
            if (mode !== "images") {
                steps.push("git pull --ff-only · " + plan.repos.join(", "), "build · " + plan.built.join(", "));
            }
            if (mode !== "git") {
                steps.push("pull · " + plan.images.join(", "));
            }
            if (!confirm([ ...steps, this.$t("gitBuild.confirm") ].join("\n"))) {
                return;
            }
            this.processing = true;
            const { name } = this.stack;
            const endpoint = this.endpoint;
            this.$root.emitAgent(endpoint, "updateGitBuild", name, mode, plan, (res) => {
                this.processing = false;
                this.$root.toastRes(res);
                if (this.stack.name === name && this.endpoint === endpoint && !this.isEditMode) {
                    this.loadStack();
                    this.refreshSelectedLogTerminal();
                }
            });
        },

        updateStack() {
            this.processing = true;

            this.$root.emitAgent(this.endpoint, "updateStack", this.stack.name, (res) => {
                this.processing = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.refreshSelectedLogTerminal();
                }
            });
        },

        buildAndRecreateStack() {
            if (!confirm(this.$t("buildAndRecreateStackMsg", { services: this.buildServices.join(", ") }))) {
                return;
            }
            this.processing = true;
            this.$root.emitAgent(this.endpoint, "buildAndRecreateStack", this.stack.name, (res) => {
                this.processing = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.refreshSelectedLogTerminal();
                }
            });
        },

        saveStackNote() {
            this.noteSaving = true;
            this.$root.emitAgent(this.endpoint, "saveStackNote", this.stack.name, this.stack.note ?? "", (res) => {
                this.noteSaving = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.stack.note = res.note;
                }
            });
        },

        editStackReadme() {
            this.readmeDraft = this.stack.readme || "";
            this.readmeEditing = true;
        },

        saveStackReadme() {
            this.readmeSaving = true;
            this.$root.emitAgent(this.endpoint, "saveStackReadme", this.stack.name, this.readmeDraft, (res) => {
                this.readmeSaving = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.stack.readme = res.readme;
                    this.readmeEditing = false;
                }
            });
        },

        addStartGuardCondition() {
            if (this.startGuard.conditions.length < 20) {
                this.startGuard.conditions.push({ type: "mount",
                    target: "" });
            }
        },

        removeStartGuardCondition(index) {
            this.startGuard.conditions.splice(index, 1);
            this.startGuardStatus = null;
        },

        saveStartGuard() {
            this.startGuardSaving = true;
            this.$root.emitAgent(this.endpoint, "saveStackStartGuard", this.stack.name, this.startGuard, (res) => {
                this.startGuardSaving = false;
                this.$root.toastRes(res);
                if (res.ok) {
                    this.startGuard = res.startGuard;
                    this.stack.startGuard = res.startGuard;
                    this.startGuardStatus = null;
                }
            });
        },

        testStartGuard() {
            this.startGuardTesting = true;
            this.$root.emitAgent(this.endpoint, "getStackStartGuardStatus", this.stack.name, this.startGuard, (res) => {
                this.startGuardTesting = false;
                if (!res.ok) {
                    this.$root.toastRes(res);
                    return;
                }
                this.startGuardStatus = res;
                res.conditions?.forEach((condition, index) => {
                    if (condition.mountPoint && this.startGuard.conditions[index]) {
                        this.startGuard.conditions[index].mountPoint = condition.mountPoint;
                    }
                });
            });
        },

        openStackTransfer(operation) {
            this.$refs.stackTransferModal?.open(operation);
        },

        openStackReplication(policy = null) {
            if (policy) {
                this.$refs.stackTransferModal?.open("replicate", policy);
                return;
            }
            this.$root.getSocket().emit("listStackReplications", this.endpoint, this.stack.name, response => {
                if (!response?.ok) {
                    this.$root.toastRes(response);
                    return;
                }
                const existing = response.data[0] || null;
                if (this.endpoint && !existing) {
                    this.$root.toastError(this.$t("stackReplication.configureOnSource"));
                    return;
                }
                this.$refs.stackTransferModal?.open("replicate", existing);
            });
        },

        stackTransferCompleted() {
            this.$refs.stackReplicationStatus?.load();
            this.$refs.pendingStackMoveStatus?.load();
        },

        openDeleteDialog() {
            this.deleteTarget = this.currentDeleteTarget;
            this.deleteTypedName = "";
            this.deleteRemoveFiles = false;
            this.deleteForce = false;
            this.deleteExternalConfirmed = false;
            this.showDeleteDialog = true;
        },

        deleteDialog(event) {
            if (!this.canConfirmDeletion) {
                event?.preventDefault();
                return;
            }
            const options = {
                removeFiles: this.deleteRemoveFiles,
                force: this.deleteForce,
                ...(this.stack.isExternal ? {
                    confirmExternalSourceDelete: this.deleteRemoveFiles && this.deleteExternalConfirmed,
                    confirmExternalSourcePath: this.stack.externalPath,
                } : {}),
            };
            if (this.stack.isExternal && options.removeFiles) {
                sessionStorage.setItem("dockge-external-delete-in-progress", "1");
            }
            this.$root.emitAgent(this.endpoint, "deleteStack", this.stack.name, options, (res) => {
                this.$root.toastRes(res);
                if (!res.ok) {
                    sessionStorage.removeItem("dockge-external-delete-in-progress");
                }
                if (res.ok) {
                    if (this.stack.isExternal || options.removeFiles) {
                        this.$router.push("/");
                    } else {
                        // Fichiers conservés : la stack reste éditable, on recharge
                        this.discardStack();
                    }
                }
            });
        },

        toggleFullscreen(target) {
            this.fullscreenEditor = (this.fullscreenEditor === target) ? null : target;
            // Laisse CodeMirror se redimensionner après le changement de layout
            this.$nextTick(() => {
                window.dispatchEvent(new Event("resize"));
            });
        },

        focusGlobalSearchResult(attempt = 0) {
            const source = this.globalSearchFocusSource;
            const requestedLine = Number(this.$route.query?.gsLine ?? 0);
            if (!source || !Number.isInteger(requestedLine) || requestedLine < 1) {
                return;
            }

            this.composeCollapsed = false;
            const refName = source === "override" ? "overrideEditor" : source === "env" ? "envEditor" : "yamlEditor";
            this.$nextTick(() => {
                window.setTimeout(() => {
                    const cm = this.$refs[refName];
                    const view = cm && ((cm.view && cm.view.dispatch) ? cm.view : cm.view?.value);
                    if (!view?.state?.doc || !view.dispatch) {
                        if (attempt < 6) {
                            this.focusGlobalSearchResult(attempt + 1);
                        }
                        return;
                    }
                    const lineNumber = Math.min(requestedLine, view.state.doc.lines);
                    const line = view.state.doc.line(lineNumber);
                    const term = String(this.$route.query?.gsTerm ?? "").trim();
                    const index = term ? line.text.toLocaleLowerCase().indexOf(term.toLocaleLowerCase()) : -1;
                    const anchor = index >= 0 ? line.from + index : line.from;
                    const head = index >= 0 ? anchor + term.length : anchor;
                    view.dispatch({
                        selection: { anchor,
                            head },
                        effects: EditorView.scrollIntoView(anchor, { y: "center" }),
                    });
                    view.focus();
                }, attempt === 0 ? 40 : 80);
            });
        },

        /**
         * Pousse la liste des variables définies (.env) vers les éditeurs
         * CodeMirror pour la coloration définie/non définie.
         */
        applyDefinedVars() {
            let names = [];
            try {
                names = Object.keys(dotenv.parse(this.stack.composeENV || ""));
            } catch (e) {
                names = [];
            }
            for (const refName of [ "yamlEditor", "overrideEditor", "envEditor" ]) {
                const cm = this.$refs[refName];
                if (!cm) {
                    continue;
                }
                // `view` peut être exposé directement ou via une ref selon le contexte
                const view = (cm.view && cm.view.dispatch) ? cm.view : cm.view?.value;
                if (view && view.dispatch) {
                    view.dispatch({ effects: setDefinedVars.of(names) });
                }
            }
        },

        discardStack() {
            this.stopComposeEditLeaseHeartbeat();
            this.releaseComposeEditLease({ clearHold: false,
                resume: false });
            this.selfUpdateEditPromptPending = false;
            this.showSelfUpdateEditDialog = false;
            this.loadStack();
            this.isEditMode = false;
        },

        yamlToJSON(yaml) {
            let doc = parseDocument(yaml);
            if (doc.errors.length > 0) {
                throw doc.errors[0];
            }

            const config = doc.toJS() ?? {};

            // Check data types
            // "services" must be an object
            if (!config.services) {
                config.services = {};
            }

            if (Array.isArray(config.services) || typeof config.services !== "object") {
                throw new Error(this.$t("servicesMustBeObject"));
            }

            return {
                config,
                doc,
            };
        },

        async applyPersonalTemplate(compose, env) {
            if (!this.isAdd || this.processing) {
                return;
            }
            this.personalTemplateApplied = true;
            const focused = this.editorFocus;
            this.editorFocus = true;
            try {
                this.stack.composeYAML = compose;
                this.stack.composeENV = env;
                this.stack.composeOverrideYAML = "";
                this.yamlCodeChange();
                await this.$nextTick();
            } finally {
                this.editorFocus = focused;
            }
        },

        formatComposeYaml() {
            const original = this.stack.composeYAML;

            try {
                const { yaml, repaired } = repairAndFormatComposeYAML(original);
                if (yaml === original) {
                    this.$root.toastSuccess(this.$t("composeYamlAlreadyFormatted"));
                    return;
                }

                this.stack.composeYAML = yaml;
                this.yamlCodeChange();
                this.$nextTick(() => this.applyDefinedVars());
                this.$root.toastSuccess(this.$t(repaired ? "composeYamlIndentationRepaired" : "composeYamlFormatted"));
            } catch (e) {
                this.$root.toastError(this.$t("composeYamlRepairError", { error: e?.message || String(e) }));
            }
        },

        yamlCodeChange() {
            try {
                let { config, doc } = this.yamlToJSON(this.stack.composeYAML);

                this.yamlDoc = doc;
                this.jsonConfig = config;
                this.normalizeLogServiceSelection();

                let env = dotenv.parse(this.stack.composeENV);
                let envYAML = envsubstYAML(this.stack.composeYAML, env, true);
                this.envsubstJSONConfig = this.yamlToJSON(envYAML).config;

                clearTimeout(yamlErrorTimeout);
                this.yamlError = "";

                // Met à jour la coloration des variables définies/non définies
                this.$nextTick(() => this.applyDefinedVars());
            } catch (e) {
                clearTimeout(yamlErrorTimeout);

                if (this.yamlError) {
                    this.yamlError = e.message;

                } else {
                    yamlErrorTimeout = setTimeout(() => {
                        this.yamlError = e.message;
                    }, 3000);
                }
            }
        },

        enableEditMode() {
            this.containersExpanded = true;
            this.captureComposeEditBaseline();
            this.isEditMode = true;
        },

        editServiceHealthcheck(serviceName) {
            if (!this.isEditMode) {
                this.enableEditMode();
            }
            this.containersExpanded = true;
            this.healthcheckTargetService = serviceName;
            this.$nextTick(() => {
                this.healthcheckEditRequest += 1;
            });
        },

        openStackHealthcheckAction() {
            const services = Object.keys(this.jsonConfig.services ?? {});
            if (services.length === 1) {
                this.editServiceHealthcheck(services[0]);
                return;
            }
            this.selectedHealthcheckService = services.includes(this.selectedHealthcheckService) ? this.selectedHealthcheckService : services[0] ?? "";
            this.showHealthcheckPicker = !this.showHealthcheckPicker;
        },

        openStackTimezone() {
            this.showStackTimezone = !this.showStackTimezone;
            this.stackTimezoneEnabled = false;
            this.stackTimezone = "";
            if (!this.showStackTimezone) {
                return;
            }
            const endpoint = this.endpoint;
            this.$root.emitAgent(endpoint, "getSchedulingTimezone", (res) => {
                if (endpoint !== this.endpoint) {
                    return;
                }
                if (res?.ok) {
                    this.stackTimezone = res.timezone;
                } else {
                    this.$root.toastError(this.$t("stackTimezone.unavailable"));
                }
            });
        },

        async applyStackTimezone() {
            if (!this.stackTimezoneEnabled || !this.stackTimezone) {
                return;
            }
            try {
                const result = prepareComposeTimezone(this.stack.composeYAML, this.stack.composeOverrideYAML ?? "", this.stackTimezone);
                if (result.conflicts.length && !window.confirm(this.$t("stackTimezone.confirm", { services: result.conflicts.join(", "),
                    timezone: this.stackTimezone }))) {
                    return;
                }
                const focused = this.editorFocus;
                this.editorFocus = true;
                this.stack.composeYAML = result.compose;
                this.stack.composeOverrideYAML = result.override;
                this.yamlCodeChange();
                await this.$nextTick();
                this.editorFocus = focused;
                this.stackTimezoneEnabled = false;
                this.showStackTimezone = false;
                this.$root.toastSuccess(this.$t("stackTimezone.applied"));
            } catch {
                this.$root.toastError(this.$t("stackTimezone.invalid"));
            }
        },

        openSelectedHealthcheckService() {
            if (!this.selectedHealthcheckService || !this.jsonConfig.services?.[this.selectedHealthcheckService]) {
                return;
            }
            this.showHealthcheckPicker = false;
            this.editServiceHealthcheck(this.selectedHealthcheckService);
        },

        checkYAML() {

        },

        addContainer() {
            this.checkYAML();

            if (this.jsonConfig.services[this.newContainerName]) {
                this.$root.toastError(this.$t("containerNameExists"));
                return;
            }

            if (!this.newContainerName) {
                this.$root.toastError(this.$t("containerNameEmpty"));
                return;
            }

            this.jsonConfig.services[this.newContainerName] = {
                restart: "unless-stopped",
            };
            this.newContainerName = "";
            let element = this.$refs.containerList.lastElementChild;
            element.scrollIntoView({
                block: "start",
                behavior: "smooth"
            });
        },

        stackNameToLowercase() {
            this.stack.name = this.stack?.name?.toLowerCase();
        },

    }
};
</script>

<style scoped lang="scss">

.stack-action-help-item {
    border: 1px solid var(--border-color);
    border-radius: 8px;
    background: var(--bg-raised);
    padding: 0.75rem;
    margin-bottom: 0.75rem;
}

.stack-action-help-item pre {
    overflow-x: auto;
    background: var(--bg-input);
    color: var(--text-color);
    padding: 0.5rem;
    border-radius: 6px;
    margin: 0.4rem 0;
}

.back-link {
    display: inline-block;
    margin-bottom: 0.5rem;
    font-size: var(--fs-sm);
    color: var(--text-muted);
    text-decoration: none;

    &:hover {
        color: var(--text-color);
    }
}

.terminal {
    height: 200px;
}

.stack-action-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: .6rem 0;

    .stack-action-group {
        display: flex;
        flex-wrap: wrap;
        gap: .3rem;
        align-items: center;
        max-width: 100%;
        padding-inline: .6rem;
        border-inline-start: 1px solid var(--border-color);
    }

    .stack-action-group:first-child {
        padding-inline-start: 0;
        border: 0;
    }

    .stack-action {
        width: 34px;
        min-width: 34px;
        height: 34px;
        min-height: 34px;
        padding: 0;
        border-radius: .45rem;
        flex-direction: row;
        gap: .4rem;
        font-size: .85rem;
    }

    .stack-action-label {
        display: none;
    }

    &.stack-action-toolbar--labeled {
        .stack-action {
            width: auto;
            padding-inline: .65rem;
        }

        .stack-action-label {
            display: inline;
            max-width: none;
            font-size: .8rem;
            line-height: 1.2;
            text-align: start;
        }
    }

    @media (max-width: 575px) {
        gap: .5rem;

        .stack-action-group {
            padding-inline: 0;
            border: 0;
        }
    }
}

.stack-action-bar {
    display: flex;
    flex-wrap: wrap;
    gap: .45rem;
}

.resource-history-action.btn-primary {
    color: var(--primary-text);
}

.stack-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.65rem;
    height: 2.45rem;
    padding: 0;
    border-radius: var(--radius-md);
    font-size: 1rem;
}

.stack-action-label {
    display: none;
}

.stack-action-bar:not(.stack-action-bar--labeled) .stack-action--healthcheck {
    width: auto;
    padding: 0 .7rem;
    gap: .4rem;
}

.stack-action-bar:not(.stack-action-bar--labeled) .stack-action--healthcheck .stack-action-label {
    display: inline;
    font-size: var(--fs-sm);
}

.stack-action-bar--labeled .stack-action {
    flex-direction: column;
    gap: .18rem;
    width: auto;
    min-width: 5.5rem;
    min-height: 3.75rem;
    height: auto;
    padding: .35rem .5rem;
}

.stack-action-bar--labeled .stack-action-label {
    display: block;
    max-width: 7.5rem;
    font-size: var(--fs-xs);
    font-weight: 500;
    line-height: 1.05;
    text-align: center;
    white-space: normal;
}

.stack-scheduler-inline {
    padding: 8px 12px;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
}

.stack-scheduler-inline-title {
    color: var(--text-muted);
    font-size: var(--fs-sm);
    font-weight: 600;
}

.stack-note-panel {
    padding: 0;
}

.stack-note-toggle {
    display: flex;
    width: 100%;
    min-height: 48px;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
}

.stack-note-toggle:hover .settings-subheading,
.stack-note-toggle:focus-visible .settings-subheading {
    color: var(--primary-strong);
}

.stack-note-toggle:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: -2px;
}

.stack-note-chevron {
    color: var(--text-muted);
    transition: transform 0.2s ease;
}

.stack-note-chevron.is-expanded {
    transform: rotate(180deg);
}

.stack-note-content {
    padding: 0 16px 16px;
}

.stack-note-input::placeholder {
    color: var(--text-muted);
    opacity: 1;
}

.stack-readme-input {
    min-height: 220px;
    font-family: monospace;
}

.stack-readme-preview {
    overflow-wrap: anywhere;
}

.stack-readme-preview :deep(pre) {
    padding: 0.75rem;
    border-radius: 0.375rem;
    background: var(--bs-tertiary-bg);
    overflow-x: auto;
}

.stack-readme-preview :deep(img) {
    max-width: 100%;
}

.start-guard-panel {
    padding: 16px;
}

.start-guard-condition {
    display: grid;
    grid-template-columns: minmax(9rem, .8fr) minmax(0, 1.4fr) auto;
    gap: .5rem;
    align-items: center;
}

.start-guard-status {
    grid-column: 1 / -1;
}

.start-guard-watch {
    border-top: 1px solid rgba(148, 163, 184, .25);
}

.start-guard-watch-options {
    display: grid;
    grid-template-columns: minmax(11rem, 1fr) minmax(0, 1fr);
    gap: .5rem .75rem;
    align-items: center;
    max-width: 38rem;
}

@media (max-width: 650px) {
    .start-guard-condition {
        grid-template-columns: minmax(0, 1fr) auto;
    }

    .start-guard-condition .form-select,
    .start-guard-condition .form-control {
        grid-column: 1 / 2;
    }

    .start-guard-condition .btn {
        grid-column: 2;
        grid-row: 1 / 3;
    }

    .start-guard-watch-options {
        grid-template-columns: 1fr;
    }
}

/* Terminal de progression (deploy/restart/update) : plus haut pour afficher
   davantage de conteneurs avant que Docker Compose ne tronque en "... N more".
   Docker Compose se cale sur le nombre de lignes du PTY (≈ hauteur de l'encart). */
.progress-terminal {
    height: 360px;
    :deep(.main-terminal) {
        overflow-y: auto;
    }
}

.compose-page {
    font-size: .94rem;
}

.compose-tight {
    margin-bottom: .7rem !important;
}

.compose-box {
    padding: 12px;

    &.big-padding {
        padding: 14px;
    }
}

.compose-workspace {
    display: grid;
    align-items: start;
    width: 100%;
}

.compose-runtime-pane,
.compose-editor-pane {
    min-width: 0;
}

.compose-resize-handle {
    align-self: stretch;
    min-height: 240px;
    cursor: col-resize;
    display: flex;
    justify-content: center;
    touch-action: none;
    outline: none;

    span {
        width: 3px;
        height: 100%;
        min-height: 240px;
        border-radius: var(--radius-sm);
        background: var(--border-color);
        transition: width .15s ease, background-color .15s ease;
    }

    &:hover span,
    &:focus-visible span {
        width: 5px;
        background: var(--primary);
    }
}

:global(body.compose-resizing) {
    cursor: col-resize;
    user-select: none;
}

@media (max-width: $bp-tablet) {
    .compose-workspace {
        display: block;
    }

    .compose-resize-handle {
        display: none;
    }

    .compose-editor-pane {
        margin-top: .75rem;
    }
}

.terminal-toolbar {
    display: grid;
    gap: 10px;
}

.log-toggle-btn {
    font-size: var(--fs-sm);
    padding: 2px 8px;
}

.containers-toggle {
    width: 100%;
    min-height: 34px;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    text-align: left;
}

.containers-toggle:hover .containers-toggle-title {
    color: var(--primary-strong);
}

.containers-toggle-title {
    font-size: var(--fs-lg);
    font-weight: 500;
}

.containers-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    height: 24px;
    margin-left: 6px;
    padding: 0 7px;
    border-radius: var(--radius-pill);
    font-size: var(--fs-xs);
    color: var(--text-muted);
    background: var(--bg-raised);
}

.containers-toggle-status {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    color: var(--text-muted);
    font-size: var(--fs-xs);
}

.container-status-summary::before {
    content: "";
    display: inline-block;
    width: 7px;
    height: 7px;
    margin-right: 4px;
    border-radius: 50%;
    background: var(--text-muted);
}

.container-status-summary.status-ok::before {
    background: var(--success);
}

.container-status-summary.status-error::before {
    background: var(--danger);
}

.container-status-summary.status-warning::before {
    background: var(--warning);
}

.combined-terminal {
    height: var(--combined-terminal-height, 315px);
    width: 100%;
    padding: 0;
    overflow: hidden;
}

.combined-terminal.logs-no-wrap {
    overflow-x: auto;
    overflow-y: hidden;
}

.combined-terminal.logs-expanded {
    height: clamp(340px, 38vh, 420px);
}

.logs-panel.logs-fullscreen {
    position: fixed;
    inset: 0;
    z-index: 1055;
    padding: 12px;
    overflow: hidden;
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;

    .combined-terminal {
        flex: 1 1 auto;
        min-height: 0;
        height: auto !important;
        margin-bottom: 0 !important;
    }
}

@media (max-width: $bp-phone) {
    .container-status-summary {
        display: none;
    }

    .terminal {
        height: min(40vh, 200px);
    }

    .progress-terminal {
        height: min(50vh, 360px);
    }

    .combined-terminal.logs-expanded {
        height: min(45vh, 360px);
    }
}

.terminal-toolbar-right {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
    width: 100%;
}

.terminal-log-filters {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
    max-width: 48rem;
}

.terminal-service-filter,
.terminal-log-since {
    display: flex;
    flex-direction: column;
    align-items: stretch;

    .form-select {
        width: 100%;
    }
}

.terminal-log-search {
    width: 100%;
}

.terminal-log-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
}

@media (max-width: $bp-phone) {
    .terminal-log-actions .btn,
    .terminal-log-actions .dropdown .btn {
        max-width: 100%;
    }
}

.stack-meta-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    margin-top: 4px;
}

.stack-technical-name {
    color: var(--text-muted);
    font-size: 0.55em;
    font-weight: 400;
    white-space: nowrap;
}

.stack-display-name-edit {
    color: var(--text-muted);
    vertical-align: middle;
}

.stack-meta-item {
    font-size: var(--fs-sm);
    font-weight: 400;
    color: var(--text-muted);
    cursor: default;
}

.editor-box {
    font-family: var(--font-mono);
    font-size: var(--fs-md);
}

.editor-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
}

.editor-header-actions {
    display: flex;
    align-items: center;
    gap: 5px;
}

.editor-fullscreen-btn {
    font-size: var(--fs-sm);
    padding: 2px 10px;
}

.editor-box {
    position: relative;
}

.editor-box.editor-fullscreen {
    position: fixed;
    inset: 0;
    z-index: 1050;
    margin: 0;
    border-radius: 0;
    overflow: auto;
    padding: 32px 16px 16px;

    :deep(.cm-editor) {
        height: 100vh;
    }
}

.editor-fullscreen-close {
    position: absolute;
    top: 8px;
    right: 12px;
    z-index: 1060;
    font-size: var(--fs-sm);
    padding: 2px 10px;
}

.external-stack-badge {
    display: inline-flex;
    align-items: center;
    vertical-align: middle;
    padding: 3px 8px;
    border: 1px solid color-mix(in srgb, var(--primary) 35%, transparent);
    border-radius: 999px;
    background: var(--primary-soft);
    color: var(--primary-strong);
    font-size: var(--fs-xs);
    font-weight: 700;
    letter-spacing: .01em;
}

.external-delete-notice {
    display: flex;
    gap: 12px;
    padding: 12px;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    background: var(--bg-raised);
}

.external-delete-notice__icon {
    flex: 0 0 auto;
    color: var(--warning);
    font-size: 1.15rem;
}

.external-delete-path {
    display: block;
    width: fit-content;
    max-width: 100%;
    margin-top: 8px;
    padding: 5px 8px;
    overflow-wrap: anywhere;
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    background: var(--bg-input);
    color: var(--text-color);
}

.external-delete-confirm {
    padding: 10px 12px 10px 2.1rem;
    border: 1px solid color-mix(in srgb, var(--danger) 45%, var(--border-color));
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--danger) 7%, transparent);
}

.agent-name {
    font-size: var(--fs-sm);
    color: var(--text-muted);
}
</style>
