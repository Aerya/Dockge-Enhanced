<template>
    <section class="compose-profiles shadow-box p-3 mb-3">
        <div class="d-flex align-items-center gap-2 flex-wrap">
            <strong>{{ $t("profiles.title") }}</strong>
            <button type="button" class="btn btn-sm btn-normal" :disabled="busy || !name" @click="preview">
                {{ $t("profiles.preview") }}
            </button>
            <span v-if="busy" class="spinner-border spinner-border-sm" role="status"></span>
        </div>
        <p v-if="!name" class="form-text mb-0">{{ $t("profiles.name") }}</p>
        <p v-if="error" class="text-warning mb-0" role="alert">{{ $t("profiles.error") }}</p>
        <template v-if="profiles">
            <p v-if="!profiles.length" class="form-text mb-0">{{ $t("profiles.none") }}</p>
            <template v-else>
                <p class="form-text">{{ $t("profiles.hint") }}</p>
                <p v-if="!selection" class="text-warning">{{ $t("profiles.manual") }}</p>
                <p v-else-if="selection.inherited" class="form-text">{{ $t("profiles.inherit") }}</p>
                <div class="d-flex flex-wrap gap-3">
                    <label v-for="profile in profiles" :key="profile" class="text-break">
                        <input type="checkbox" class="form-check-input me-1" :checked="selection?.selected.includes(profile)" :disabled="busy || !selection" @change="toggle(profile, $event.target.checked)" />
                        {{ profile }}
                    </label>
                </div>
            </template>
            <p v-if="services" class="mt-2 mb-0 text-break" role="status">{{ $t("profiles.services") }} · {{ services.join(", ") || $t("profiles.empty") }}</p>
        </template>
    </section>
</template>

<script>
import { profileSelection } from "../../../common/compose-profiles";

export default {
    props: {
        modelValue: { type: String,
            default: "" },
        compose: { type: String,
            required: true },
        name: { type: String,
            required: true },
        override: { type: String,
            required: true },
        endpoint: { type: String,
            required: true },
        isAdd: Boolean,
    },
    emits: [ "update:modelValue" ],
    data: () => ({ busy: false,
        profiles: null,
        services: null,
        error: false,
        timer: null,
        request: 0 }),
    computed: {
        selection() {
            return profileSelection(this.modelValue || "");
        },
        draft() {
            return { name: this.name,
                compose: this.compose,
                env: this.modelValue || "",
                override: this.override,
                isAdd: this.isAdd,
                profilesOnly: true };
        },
    },
    watch: {
        draft() {
            this.reset();
        },
    },
    beforeUnmount() {
        this.reset();
    },
    methods: {
        reset() {
            this.request++;
            clearTimeout(this.timer);
            this.busy = false;
            this.error = false;
            this.profiles = null;
            this.services = null;
        },
        toggle(profile, enabled) {
            const names = new Set(this.selection.selected);
            if (enabled) {
                names.add(profile);
            } else {
                names.delete(profile);
            }
            this.$emit("update:modelValue", this.selection.update([ ...names ]));
            this.$nextTick(() => this.preview());
        },
        preview() {
            if (this.busy || !this.name) {
                return;
            }
            this.busy = true;
            this.error = false;
            this.services = null;
            const request = ++this.request;
            this.timer = setTimeout(() => {
                this.reset();
                this.error = true;
            }, 40000);
            this.$root.emitAgent(this.endpoint, "inspectComposeDraft", this.draft, response => {
                if (this.request !== request) {
                    return;
                }
                clearTimeout(this.timer);
                this.busy = false;
                const result = response?.data;
                if (!response?.ok || !Array.isArray(result?.profiles)) {
                    this.error = true;
                    return;
                }
                this.profiles = result.profiles;
                this.services = result.services;
                this.error = !this.services;
            });
        },
    },
};
</script>
