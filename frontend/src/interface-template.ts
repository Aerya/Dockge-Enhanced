import { normalizePalette } from "./theme-palettes";

export const INTERFACE_TEMPLATES = [ "classic", "orbit", "console" ] as const;
export type InterfaceTemplate = typeof INTERFACE_TEMPLATES[number];
type PalettePair = { day: string;
    night: string };

type LayoutStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

// Keep unsaved preferences usable for the current page if browser storage is full or disabled.
export function createLayoutStorage(storage: () => LayoutStorage): LayoutStorage {
    const temporary = new Map<string, string | null>();
    const persist = (key: string, value: string | null) => {
        try {
            if (value === null) {
                storage().removeItem(key);
            } else {
                storage().setItem(key, value);
            }
            temporary.delete(key);
        } catch {
            temporary.set(key, value);
        }
    };
    return {
        getItem(key) {
            if (temporary.has(key)) {
                return temporary.get(key) ?? null;
            }
            try {
                return storage().getItem(key);
            } catch {
                return null;
            }
        },
        setItem: persist,
        removeItem: key => persist(key, null),
    };
}

export const layoutStorage = createLayoutStorage(() => window.localStorage);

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

// Snapshot Classic only when the layout is first opened, separately for each period.
export function loadPalettePair(storage: Pick<Storage, "getItem" | "setItem">, view: InterfaceTemplate): PalettePair {
    const load = (period: keyof PalettePair) => {
        const key = paletteKey(view, period);
        const saved = storage.getItem(key);
        const inherit = view !== "classic" && saved === null;
        const value = inherit ? storage.getItem(paletteKey("classic", period)) : saved;
        const palette = normalizePalette(value, period === "day" ? "light" : "dark");
        if (inherit) {
            storage.setItem(key, palette);
        }
        return palette;
    };
    return {
        day: load("day"),
        night: load("night"),
    };
}
