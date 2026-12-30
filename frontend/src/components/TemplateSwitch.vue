<template>
    <fieldset v-if="expanded" class="view-options">
        <legend>{{ $t("views.title") }}</legend>
        <div class="view-grid">
            <label v-for="view in options" :key="view" :class="{ chosen: view === $root.interfaceTemplate }">
                <input v-model="$root.interfaceTemplate" type="radio" name="interfaceTemplate" :value="view" />
                <font-awesome-icon :icon="icons[view]" />
                <b>{{ $t("views." + view) }}</b>
                <small>{{ $t("views." + view + "Hint") }}</small>
            </label>
        </div>
        <div class="form-text">{{ $t("views.help") }}</div>
    </fieldset>
    <label v-else class="view-picker" :title="$t('views.title')">
        <font-awesome-icon :icon="icons[$root.interfaceTemplate]" />
        <span>{{ $t("views." + $root.interfaceTemplate) }}</span>
        <font-awesome-icon icon="chevron-down" />
        <select v-model="$root.interfaceTemplate" :aria-label="$t('views.title')" data-testid="view-picker">
            <option v-for="view in options" :key="view" :value="view">{{ $t("views." + view) }}</option>
        </select>
    </label>
</template>

<script setup>
import { INTERFACE_TEMPLATES as options } from "../interface-template";
defineProps({ expanded: Boolean });
const icons = { classic: "list",
    orbit: "layer-group",
    console: "table" };
</script>

<style scoped lang="scss">
.view-picker {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 9px;
    min-height: 34px;
    font-size: 13px;
    padding: 5px 11px;
    font-weight: 550;
    color: var(--text-color);
    background-color: var(--bg-surface);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    white-space: nowrap;
    &:hover { background-color: var(--bg-raised); }
    &:focus-within { outline: 2px solid var(--primary-strong); }
    svg:first-child { color: var(--primary-strong); }
    svg:last-of-type { color: var(--text-muted); font-size: 10px; }
    select {
        cursor: pointer;
        opacity: 0;
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
    }
}
.view-options {
    margin: 1rem 0 1.5rem;
    legend { font-weight: 600; font-size: 1rem; }
}
.view-grid {
    clear: both;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr));
    gap: 10px;
    label {
        display: block;
        cursor: pointer;
        border: 1px solid var(--border-strong);
        padding: 14px;
        border-radius: var(--radius-md);
        &:hover { background: var(--bg-raised); }
        &.chosen { border-color: var(--primary-strong); background: var(--primary-soft); }
    }
    input { float: right; margin-top: 5px; accent-color: var(--primary-strong); }
    svg { margin-inline-end: 8px; color: var(--primary-strong); }
    small { display: block; margin-top: 6px; color: var(--text-muted); }
}
@media (max-width: 575px) {
    .view-grid {
        grid-template-columns: 1fr;
        label { padding: 10px 12px; }
        small { margin-top: 2px; padding-inline-end: 16px; }
    }
}
@media (max-width: 767.98px) {
    .view-picker { justify-content: center; min-width: 36px; border: 0; background: transparent; padding: 6px; }
    .view-picker span, .view-picker svg:last-of-type { display: none; }
}
</style>
