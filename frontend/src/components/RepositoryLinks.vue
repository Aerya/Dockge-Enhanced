<template>
    <span class="brand-badges d-flex gap-1 align-items-center">
        <a
            href="https://github.com/louislam/dockge" target="_blank" rel="noopener noreferrer"
            class="github-badge" :title="$t('about.upstreamSource')"
        >Dockge</a>
        <span aria-hidden="true">+</span>
        <a
            href="https://github.com/Aerya/Dockge-Enhanced" target="_blank" rel="noopener noreferrer"
            class="github-badge github-badge-enhanced" :title="$t('about.enhancedSource')"
        >Enhanced</a>
    </span>
</template>

<style lang="scss" scoped>
.brand-badges {
    flex-shrink: 0;
    font-size: var(--fs-xs);
    > span { opacity: .35; }
}

.github-badge {
    color: var(--text-muted);
    text-decoration: none;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-pill);
    padding: 1px 7px;
    transition: color .15s, border-color .15s;
    @media (max-width: $bp-mobile) { padding: 7px 12px; }

    &:hover {
        color: var(--text-color);
        border-color: var(--text-muted);
    }
}

.github-badge-enhanced {
    color: var(--warning);
    border-color: color-mix(in srgb, var(--warning) 40%, transparent);

    &:hover {
        color: var(--warning);
        border-color: color-mix(in srgb, var(--warning) 70%, transparent);
    }
}
</style>
