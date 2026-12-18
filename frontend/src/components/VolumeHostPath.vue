<template>
    <div class="volume-host-path">
        <span v-if="name">{{ name }}</span>
        <component :is="name ? 'details' : 'div'" v-if="source" @toggle="feedback = ''">
            <summary v-if="name">{{ $t("volumeHostPath") }}</summary>
            <div class="path-actions">
                <code ref="path">{{ source }}</code>
                <button type="button" class="btn btn-sm btn-normal" @click="copy">
                    {{ $t("volumeCopyPath") }}
                </button>
                <span role="status">{{ feedback ? $t(feedback) : "" }}</span>
            </div>
        </component>
    </div>
</template>

<script setup>
import { ref } from "vue";
import { copyVolumePath } from "./volume-path";

defineProps({
    source: { type: String,
        required: true },
    name: { type: String,
        default: "" },
});

const path = ref(null);
const feedback = ref("");

async function copy() {
    feedback.value = "";
    feedback.value = await copyVolumePath(path.value) ? "volumePathCopied" : "volumePathCopyManual";
}
</script>

<style scoped>
.volume-host-path {
    min-width: 0;
    overflow-wrap: anywhere;
}

summary {
    cursor: pointer;
    width: fit-content;
    text-decoration: underline;
    text-underline-offset: 0.15em;
}

.path-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
}

code {
    white-space: pre-wrap;
    user-select: all;
    min-width: 0;
}

button {
    padding: 2px 8px;
    font-size: inherit;
}
</style>
