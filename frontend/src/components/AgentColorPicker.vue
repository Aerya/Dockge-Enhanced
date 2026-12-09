<template>
    <label class="agent-color-picker">
        <span>{{ $t("agentColor.label") }}</span>
        <select :value="modelValue" class="form-select form-select-sm" @change="$emit('update:modelValue', $event.target.value)">
            <option value="">{{ $t("agentColor.auto") }}</option>
            <option v-for="color in colors" :key="color.id" :value="color.id">{{ $t("agentColor." + color.id) }}</option>
        </select>
        <span class="agent-color-preview" :style="{ backgroundColor: preview.dark }" aria-hidden="true"></span>
    </label>
</template>

<script>
import { AGENT_COLORS, agentPalette } from "../../../common/agent-colors";
export default {
    props: { modelValue: { type: String,
        default: "" },
    endpoint: { type: String,
        default: "" } },
    emits: [ "update:modelValue" ],
    computed: {
        colors() {
            return AGENT_COLORS;
        },
        preview() {
            return agentPalette(this.endpoint, this.modelValue);
        },
    },
};
</script>

<style scoped>
.agent-color-picker { display: inline-flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
.agent-color-preview { width: 1rem; height: 1rem; border-radius: 50%; }
</style>
