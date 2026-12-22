<template>
    <details class="mount-favorites mt-2">
        <summary class="small">{{ $t("mountFavorites.title") }}</summary>
        <p class="form-text mb-2">{{ $t("mountFavorites.hint") }}</p>
        <div v-if="paths.length" class="d-flex flex-wrap gap-2 mb-2">
            <button v-for="path in paths" :key="path" type="button" class="btn btn-sm btn-normal text-break" @click="source = path">{{ path }}</button>
        </div>
        <div class="input-group input-group-sm mb-2">
            <input v-model="source" type="text" class="form-control" :placeholder="$t('mountFavorites.host')" :aria-label="$t('mountFavorites.host')" />
            <button type="button" class="btn btn-normal" :disabled="!validMountPath(source)" @click="toggleFavorite">
                {{ $t(paths.includes(source) ? 'mountFavorites.remove' : 'mountFavorites.save') }}
            </button>
        </div>
        <p v-if="storageError" class="text-danger small" role="alert">{{ $t("mountFavorites.error") }}</p>
        <div class="input-group input-group-sm">
            <input v-model="target" type="text" class="form-control" :placeholder="$t('mountFavorites.target')" :aria-label="$t('mountFavorites.target')" />
            <button type="button" class="btn btn-primary" :disabled="!validMountPath(source) || !validMountPath(target) || duplicate" @click="addMount">
                {{ $t("mountFavorites.insert") }}
            </button>
        </div>
        <p v-if="duplicate" class="text-warning small" role="alert">{{ $t("mountFavorites.duplicate") }}</p>
    </details>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { readFavorites, targetUsed, validMountPath } from "./mount-favorites";

const props = defineProps({
    storageKey: { type: String,
        required: true },
    volumes: { type: Array,
        required: true },
});
const emit = defineEmits([ "add" ]);
const paths = ref([]);
const source = ref("");
const target = ref("");
const storageError = ref(false);
const duplicate = computed(() => validMountPath(target.value) && targetUsed(props.volumes, target.value));

function reload() {
    try {
        paths.value = readFavorites(localStorage.getItem(props.storageKey));
        storageError.value = false;
    } catch {
        paths.value = [];
        storageError.value = true;
    }
}

function toggleFavorite() {
    const path = source.value;
    if (!validMountPath(path)) {
        return;
    }
    const remove = paths.value.includes(path);
    try {
        const saved = new Set(readFavorites(localStorage.getItem(props.storageKey)));
        if (remove) {
            saved.delete(path);
        } else {
            saved.add(path);
        }
        localStorage.setItem(props.storageKey, JSON.stringify([ ...saved ]));
        window.dispatchEvent(new Event("dockge:mount-favorites"));
    } catch {
        storageError.value = true;
    }
}

function addMount() {
    if (validMountPath(source.value) && validMountPath(target.value) && !duplicate.value) {
        emit("add", source.value + ":" + target.value);
        target.value = "";
    }
}

onMounted(() => {
    reload();
    window.addEventListener("dockge:mount-favorites", reload);
    window.addEventListener("storage", reload);
});
onUnmounted(() => {
    window.removeEventListener("dockge:mount-favorites", reload);
    window.removeEventListener("storage", reload);
});
</script>
