<template>
    <details class="personal-templates shadow-box p-3 mb-3" @toggle="onToggle">
        <summary class="fw-semibold">{{ $t("personal.title") }}</summary>
        <p class="form-text">{{ $t("personal.hint") }} <code v-pre>$TAG / ${TAG}</code></p>
        <fieldset :disabled="busy || processing">
            <div class="d-flex flex-wrap gap-2">
                <button type="button" class="btn btn-sm btn-normal" @click="copy">{{ $t("personal.copy") }}</button>
                <select v-if="items.length" class="form-select form-select-sm w-auto mw-100" :aria-label="$t('personal.title')" :value="selected" @change="read($event.target.value)">
                    <option value="">{{ $t("personal.choose") }}</option>
                    <option v-for="item in items" :key="item.id" :value="item.id">{{ item.name }}</option>
                </select>
                <button type="button" class="btn btn-sm btn-normal" @click="list">{{ $t("refresh") }}</button>
            </div>
            <template v-if="editing || selected">
                <label class="d-block mt-3">
                    {{ $t("personal.name") }}
                    <input v-model.trim="name" type="text" class="form-control" maxlength="80" :readonly="!editing">
                </label>
                <label class="d-block mt-2">
                    Compose YAML
                    <textarea v-model="source" class="form-control font-monospace" rows="8" spellcheck="false" :readonly="!editing" @input="reviewed = false"></textarea>
                </label>
                <template v-if="editing">
                    <label class="my-2 d-block">
                        <input v-model="reviewed" class="form-check-input" type="checkbox">
                        {{ $t("personal.review") }}
                    </label>
                    <button type="button" class="btn btn-sm btn-primary" :disabled="!reviewed || !name || !source" @click="save">{{ $t("Save") }}</button>
                </template>
                <template v-else>
                    <template v-if="isAdd">
                        <label v-for="key in variables" :key="key" class="d-block mt-2 text-break">
                            {{ key }}
                            <input v-model="values[key]" class="form-control" autocomplete="off" spellcheck="false">
                        </label>
                        <button type="button" class="btn btn-sm btn-primary mt-2 me-2" @click="apply">{{ $t("personal.apply") }}</button>
                    </template>
                    <button type="button" class="btn btn-sm btn-outline-danger mt-2" @click="remove">{{ $t("Delete") }}</button>
                </template>
            </template>
        </fieldset>
        <div v-if="error" role="alert" class="text-warning mt-2">{{ $t(error) }}</div>
    </details>
</template>

<script>
import { templateVariables, templateEnv } from "../../../common/personal-template";

export default {
    props: {
        compose: { type: String,
            required: true },
        isAdd: Boolean,
        processing: Boolean,
    },
    emits: [ "apply" ],
    data: () => ({
        items: [],
        selected: "",
        name: "",
        source: "",
        values: Object.create(null),
        variables: [],
        editing: false,
        reviewed: false,
        busy: false,
        error: "",
    }),
    methods: {
        onToggle(event) {
            if (event.target.open && !this.busy) {
                this.list();
            }
        },
        async request(input) {
            this.error = "";
            this.busy = true;
            try {
                const result = await this.$root.getSocket().timeout(15000).emitWithAck("personalTemplates", input);
                if (result?.ok) {
                    return result;
                }
            } catch {
                // A missing acknowledgement must never trigger an automatic retry.
            } finally {
                this.busy = false;
            }
            this.error = "personal.error";
            return null;
        },
        reset() {
            this.name = this.source = this.selected = this.error = "";
            this.editing = this.reviewed = false;
            this.variables = [];
            this.values = Object.create(null);
        },
        copy() {
            this.reset();
            this.source = this.compose;
            this.editing = true;
        },
        async list() {
            const result = await this.request({ action: "list" });
            if (result) {
                this.items = result.items;
                if (this.selected && !this.items.some(item => item.id === this.selected)) {
                    this.reset();
                }
            }
        },
        async read(id) {
            if (!id) {
                this.reset();
                return;
            }
            const result = await this.request({ action: "read",
                id });
            if (result) {
                let variables;
                try {
                    variables = templateVariables(result.item.compose);
                } catch {
                    this.error = "personal.invalid";
                    return;
                }
                this.reset();
                this.selected = id;
                this.name = result.item.name;
                this.source = result.item.compose;
                this.variables = variables;
            }
        },
        async save() {
            if (!this.reviewed || !this.name || !this.editing) {
                return;
            }
            try {
                templateVariables(this.source);
            } catch {
                this.error = "personal.invalid";
                return;
            }
            const result = await this.request({ action: "create",
                name: this.name,
                compose: this.source });
            if (result) {
                this.editing = false;
                this.selected = result.id;
                this.variables = templateVariables(this.source);
                await this.list();
            }
        },
        apply() {
            if (this.processing || !this.isAdd || !this.selected) {
                return;
            }
            let env;
            try {
                env = templateEnv(this.source, new Map(Object.entries(this.values)));
            } catch {
                this.error = "personal.value";
                return;
            }
            if (window.confirm(this.$t("personal.replace", { name: this.name }))) {
                this.$emit("apply", this.source, env);
                this.reset();
            }
        },
        async remove() {
            if (window.confirm(this.$t("personal.delete", { name: this.name })) && await this.request({ action: "delete",
                id: this.selected })) {
                this.reset();
                await this.list();
            }
        },
    },
};
</script>
