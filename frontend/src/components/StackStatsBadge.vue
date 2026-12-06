<template>
    <span v-if="stackStatsEnabled && stat" class="stat-tags" :title="$t('stackHistory.metricHelp') + ' ' + $t('stackHistory.limitHelp')">
        <span class="stat-tag" :class="cpuClass">
            <font-awesome-icon icon="microchip" />{{ stat.cpu.toFixed(1) }}%
        </span>
        <span class="stat-tag" :class="memoryClass || 'stat-tag--mem'">
            <font-awesome-icon icon="memory" />{{ formatMem(stat.memUsed) }}
        </span>
    </span>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance } from "vue";
import { useStackStats, formatMem } from "../composables/useStackStats";

import { resourceClass, resourcePercent } from "../resource-thresholds";

const props = withDefaults(defineProps<{ stackName: string;
    statsName?: string;
    endpoint?: string }>(), { statsName: "",
    endpoint: "" });
const root = getCurrentInstance()?.proxy?.$root as { emitAgent?: (endpoint: string, eventName: string, ...args: unknown[]) => void } | undefined;
const emitAgent = (endpoint: string, eventName: string, ...args: unknown[]) => root?.emitAgent?.(endpoint, eventName, ...args);
const { statsCache, stackStatsEnabled } = useStackStats(props.endpoint, emitAgent);

const stat = computed(() => statsCache.value[props.statsName || props.stackName] ?? null);

const cpuClass = computed(() => resourceClass(stat.value ? resourcePercent(stat.value, "cpu") : null));
const memoryClass = computed(() => resourceClass(stat.value ? resourcePercent(stat.value, "memory") : null));
</script>

<style lang="scss" scoped>
.stat-tags {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    min-width: 0;
}

// Soft pill tag: tinted background + matching text color, no border.
.stat-tag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 7px;
    border-radius: var(--radius-pill);
    background: var(--bg-raised);
    color: var(--text-muted);
    font-size: var(--fs-xs);
    font-weight: 600;
    line-height: 1.5;
    white-space: nowrap;
    letter-spacing: 0.01em;
    transition: color 0.3s, background-color 0.3s;

    svg {
        font-size: 9px;
    }

    &.stat-ok {
        background: var(--success-soft);
        color: var(--success);
    }

    &.stat-warning {
        background: var(--warning-soft);
        color: var(--warning);
    }

    &.stat-danger {
        background: var(--danger-soft);
        color: var(--danger);
    }
}

// Preserve the original memory tint when no complete hard limit is available.
.stat-tag--mem {
    background: var(--primary-soft);
    color: var(--primary-strong);
}
</style>
