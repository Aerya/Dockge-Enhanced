import { normalizePalette } from "./theme-palettes";

export const INTERFACE_TEMPLATES = [ "classic", "orbit", "console" ] as const;
export type InterfaceTemplate = typeof INTERFACE_TEMPLATES[number];
type PalettePair = { day: string;
    night: string };

export function normalizeTemplate(value: string | null): InterfaceTemplate {
    return INTERFACE_TEMPLATES.find(option => option === value) ?? "classic";
}

type PanelTemplate = Exclude<InterfaceTemplate, "classic">;

export function stackPanelKey(view: PanelTemplate): string {
    return "stackPanelOpen:" + view;
}

export function readStackPanels(storage: Pick<Storage, "getItem">): Record<PanelTemplate, boolean> {
    // Older previews shared a single choice. Only an explicit close hides a panel.
    const shared = storage.getItem("stackPanelOpen");
    const open = (view: PanelTemplate) => (storage.getItem(stackPanelKey(view)) ?? shared) !== "false";
    return {
        orbit: open("orbit"),
        console: open("console"),
    };
}

type SidebarWidths = Record<InterfaceTemplate, number | null>;

export function sidebarWidthKey(view: InterfaceTemplate): string {
    return view === "classic" ? "stackSidebarWidth" : "stackSidebarWidth:" + view;
}

export function readSidebarWidths(storage: Pick<Storage, "getItem">): SidebarWidths {
    // The old stackPanelWidth was shared. It cannot identify a layout-specific override.
    const read = (view: InterfaceTemplate) => {
        const value = Number(storage.getItem(sidebarWidthKey(view)));
        return Number.isFinite(value) && value > 0 ? Math.max(18, Math.min(40, value)) : null;
    };
    return {
        classic: read("classic"),
        orbit: read("orbit"),
        console: read("console"),
    };
}

export function resolveSidebarWidth(widths: SidebarWidths, view: InterfaceTemplate, compact: boolean): number {
    return widths[view] ?? widths.classic ?? (compact ? 19 : 25);
}

// Keep the original keys for Classic, including when switching back to an older version.
export function paletteKey(view: InterfaceTemplate, period: keyof PalettePair): string {
    return period + "Palette" + (view === "classic" ? "" : ":" + view);
}

export function readPalettes(storage: Pick<Storage, "getItem">): Record<InterfaceTemplate, PalettePair> {
    const read = (view: InterfaceTemplate, fallback?: PalettePair) => ({
        day: normalizePalette(storage.getItem(paletteKey(view, "day")) ?? fallback?.day ?? null, "light"),
        night: normalizePalette(storage.getItem(paletteKey(view, "night")) ?? fallback?.night ?? null, "dark"),
    });
    const classic = read("classic");
    return { classic,
        orbit: read("orbit", classic),
        console: read("console", classic) };
}
