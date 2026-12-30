<template>
    <div class="workspace-plot" :class="'plot-' + kind">
        <canvas ref="canvas" :aria-label="label" role="img"></canvas>
        <strong v-if="kind === 'ring'">{{ total }}</strong>
    </div>
</template>

<script>
import { Chart, ArcElement, DoughnutController, LinearScale, LineController, LineElement, PointElement, Filler, Tooltip } from "chart.js";
import { markRaw } from "vue";
Chart.register(ArcElement, DoughnutController, LinearScale, LineController, LineElement, PointElement, Filler, Tooltip);

export default {
    props: {
        label: { type: String,
            required: true },
        kind: { type: String,
            default: "trend" },
        segments: { type: Array,
            default: () => [] },
        series: { type: Array,
            default: () => [] },
        history: { type: Object,
            default: null },
        period: { type: String,
            default: "24h" },
    },
    data() {
        return { chart: null };
    },
    computed: {
        total() {
            return this.segments.reduce((sum, segment) => sum + segment.value, 0);
        },
        chartInputs() {
            return [ this.segments, this.series, this.history, this.$root.interfaceTemplate, this.$root.activePalette, this.$root.theme, this.$i18n.locale ];
        },
    },
    watch: {
        chartInputs() {
            this.$nextTick(this.draw);
        },
    },
    mounted() {
        this.draw();
    },
    beforeUnmount() {
        this.chart?.destroy();
    },
    methods: {
        draw() {
            const canvas = this.$refs.canvas;
            if (!canvas) {
                return;
            }
            this.chart?.destroy();
            const style = getComputedStyle(canvas);
            const color = key => style.getPropertyValue("--" + key).trim();
            const options = {
                responsive: true,
                maintainAspectRatio: false,
                animation: false,
                plugins: { tooltip: { enabled: false } },
            };
            if (this.kind === "ring") {
                const values = this.segments.filter(segment => segment.value);
                this.chart = markRaw(new Chart(canvas, {
                    type: "doughnut",
                    data: {
                        labels: values.map(s => s.label),
                        datasets: [{
                            data: this.total ? values.map(s => s.value) : [ 1 ],
                            backgroundColor: this.total ? values.map(s => color(s.color)) : [ color("border-strong") ],
                            borderWidth: 0,
                            borderRadius: values.length > 1 ? 3 : 0,
                            spacing: values.length > 1 ? 3 : 0,
                        }],
                    },
                    options: { ...options,
                        cutout: "76%",
                        rotation: -32,
                        events: [] },
                }));
                return;
            }
            const mini = this.kind === "mini";
            const orbit = this.$root.interfaceTemplate === "orbit";
            const locale = this.$i18n.locale;
            const clock = new Intl.DateTimeFormat(locale, { hour: "2-digit",
                minute: "2-digit" });
            const date = new Intl.DateTimeFormat(locale, { month: "short",
                day: "numeric" });
            const formatTick = this.period === "24h" ? clock : date;
            const points = this.history.points;
            const start = Date.parse(this.history.from);
            const end = Date.parse(this.history.to);
            const datasets = this.series.map(metric => {
                const stroke = color(metric.color);
                return {
                    label: metric.name,
                    data: points.map(point => ({ x: Date.parse(point.sampledAt),
                        y: point[metric.key] })),
                    borderColor: stroke,
                    backgroundColor: "color-mix(in srgb, " + stroke + (mini ? " 14%" : " 7%") + ", transparent)",
                    fill: mini || orbit,
                    borderWidth: mini ? 1.3 : 1.8,
                    pointRadius: points.length === 1 ? 3 : 0,
                    pointHoverRadius: 4,
                    pointHoverBackgroundColor: stroke,
                    tension: orbit ? 0.18 : 0,
                    spanGaps: Math.max(600, this.history.bucketSeconds * 2) * 1000,
                };
            });
            const axis = {
                display: !mini,
                border: { display: false },
                grid: { color: color("border-color"),
                    drawTicks: false },
                ticks: { color: color("text-muted"),
                    font: { family: "Inter Variable, sans-serif",
                        size: 11 },
                    padding: 8,
                    maxRotation: 0 },
            };
            this.chart = markRaw(new Chart(canvas, {
                type: "line",
                data: { datasets },
                options: {
                    ...options,
                    normalized: true,
                    parsing: false,
                    locale,
                    interaction: { intersect: false,
                        mode: "index",
                        axis: "x" },
                    plugins: {
                        tooltip: {
                            enabled: !mini,
                            displayColors: true,
                            usePointStyle: true,
                            padding: 12,
                            boxPadding: 5,
                            callbacks: {
                                title: items => date.format(items[0].parsed.x) + " · " + clock.format(items[0].parsed.x),
                                label: item => item.dataset.label + "   " + item.parsed.y.toLocaleString(locale, { maximumFractionDigits: 2 }) + " %",
                            },
                        },
                    },
                    scales: {
                        x: {
                            ...axis,
                            type: "linear",
                            min: start,
                            max: end,
                            grid: { display: !orbit && !mini,
                                color: color("border-color"),
                                drawTicks: false },
                            ticks: { ...axis.ticks,
                                maxTicksLimit: 10,
                                callback: value => formatTick.format(value) },
                            afterBuildTicks(scale) {
                                const count = Math.max(2, Math.min(orbit ? 8 : 6, Math.floor(scale.width / 80)));
                                scale.ticks = Array.from({ length: count + 1 }, (_, i) => ({ value: start + (end - start) * i / count }));
                            },
                        },
                        y: {
                            ...axis,
                            type: "linear",
                            min: mini ? undefined : 0,
                            suggestedMax: mini ? undefined : 50,
                            ticks: { ...axis.ticks,
                                maxTicksLimit: 5,
                                callback: value => value + "%" },
                        },
                    },
                },
            }));
        },
    },
};
</script>

<style scoped>
.workspace-plot { position: relative; min-width: 0; }
.plot-ring { width: 88px; height: 88px; flex: none; }
.plot-ring strong { position: absolute; inset: 0; display: grid; place-items: center; font-size: 23px; font-weight: 600; }
.plot-trend { height: clamp(188px, 23vh, 286px); margin: 0 -7px -6px; }
.plot-mini { height: 43px; width: min(39%, 120px); }
@media (max-width: 1220px) {
    .plot-ring { width: 74px; height: 74px; }
}
</style>
