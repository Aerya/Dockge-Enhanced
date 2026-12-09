/** Identity colors shared by instance cards and stack lists. Red is reserved for status. */
export const AGENT_COLORS = [
    { id: "blue",
        light: "#1d4ed8",
        dark: "#60a5fa" },
    { id: "green",
        light: "#047857",
        dark: "#34d399" },
    { id: "amber",
        light: "#b45309",
        dark: "#fbbf24" },
    { id: "purple",
        light: "#7e22ce",
        dark: "#c084fc" },
    { id: "cyan",
        light: "#0e7490",
        dark: "#22d3ee" },
    { id: "lime",
        light: "#4d7c0f",
        dark: "#a3e635" },
    { id: "indigo",
        light: "#4338ca",
        dark: "#a5b4fc" },
    { id: "teal",
        light: "#0f766e",
        dark: "#2dd4bf" },
] as const;

export function normalizeAgentColor(value: unknown): string {
    if (value === undefined || value === "") {
        return "";
    }
    if (typeof value !== "string" || !AGENT_COLORS.some(color => color.id === value)) {
        throw new Error("Invalid instance color");
    }
    return value;
}

export function agentPalette(endpoint: string, color?: unknown) {
    if (endpoint.includes("://")) {
        try {
            endpoint = new URL(endpoint).host;
        } catch { /* Incomplete add form URL. */ }
    }
    let hash = 0;
    // Endpoint identity is independent from translated labels and display order.
    for (const char of endpoint || "local") {
        hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
    }
    const palette = AGENT_COLORS.find(p => p.id === color) ?? AGENT_COLORS[hash % AGENT_COLORS.length];
    const tint = (hex: string, alpha: number) => `rgba(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)}, ${alpha})`;
    return { ...palette,
        tint: tint(palette.light, 0.09),
        darkTint: tint(palette.dark, 0.11) };
}
