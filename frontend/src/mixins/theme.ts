import { defineComponent } from "vue";
import { layoutStorage, loadPalettePair, normalizeTemplate, paletteKey, readStackPanels, stackPanelKey } from "../interface-template";
import { normalizePalette } from "../theme-palettes";
import { loadCompactInterface, saveCompactInterface } from "../interface-density";
import { loadHiddenConsole, saveHiddenConsole } from "../console-navigation";

export default defineComponent({
    data() {
        const interfaceTemplate = normalizeTemplate(layoutStorage.getItem("interfaceTemplate"));
        return {
            system: (window.matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light",
            userTheme: layoutStorage.getItem("theme") ?? undefined,
            interfaceTemplate,
            palettes: loadPalettePair(layoutStorage, interfaceTemplate),
            stackPanels: readStackPanels(layoutStorage),
            compactInterface: false,
            hideConsoleNavigation: false,
        };
    },

    computed: {
        theme() {
            if (this.userTheme === "auto") {
                return this.system;
            }
            return this.userTheme;
        },

        isDark() {
            return this.theme === "dark";
        },

        customLayout() {
            return this.interfaceTemplate !== "classic";
        },

        stackPanelOpen: {
            get(): boolean {
                const view = this.interfaceTemplate;
                return view !== "classic" && this.stackPanels[view];
            },
            set(open: boolean) {
                const view = this.interfaceTemplate;
                if (view !== "classic") {
                    this.stackPanels[view] = open;
                    layoutStorage.setItem(stackPanelKey(view), String(open));
                }
            },
        },

        dayPalette: {
            get(): string {
                return this.palettes.day;
            },
            set(value: string) {
                this.palettes.day = normalizePalette(value, "light");
                layoutStorage.setItem(paletteKey(this.interfaceTemplate, "day"), this.dayPalette);
            },
        },

        nightPalette: {
            get(): string {
                return this.palettes.night;
            },
            set(value: string) {
                this.palettes.night = normalizePalette(value, "dark");
                layoutStorage.setItem(paletteKey(this.interfaceTemplate, "night"), this.nightPalette);
            },
        },

        activePalette() {
            return this.isDark ? this.nightPalette : this.dayPalette;
        }
    },

    watch: {
        username(value) {
            this.compactInterface = loadCompactInterface(layoutStorage, value);
            this.hideConsoleNavigation = loadHiddenConsole(layoutStorage, value);
        },

        hideConsoleNavigation(value) {
            saveHiddenConsole(layoutStorage, this.username, value);
        },

        compactInterface(value) {
            saveCompactInterface(layoutStorage, this.username, value);
        },
        userTheme(to, from) {
            layoutStorage.setItem("theme", to);
        },

        interfaceTemplate(view) {
            layoutStorage.setItem("interfaceTemplate", view);
            this.palettes = loadPalettePair(layoutStorage, view);
            this.applyPalette();
        },

        activePalette() {
            this.applyPalette();
        },

        styleElapsedTime(to, from) {
            localStorage.styleElapsedTime = to;
        },

        theme(to, from) {
            document.body.classList.remove(from);
            document.body.classList.add(this.theme);
            this.applyPalette();
        },
    },

    mounted() {
        // Default: follow the OS theme (light during the day, dark at night)
        if (! this.userTheme) {
            this.userTheme = "auto";
        }

        // Follow OS theme changes while set to "auto"
        window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
            this.system = e.matches ? "dark" : "light";
        });

        document.body.classList.add(this.theme);
        this.applyPalette();
    },

    methods: {
        /**
         * Toggle between light and dark theme (explicit user choice,
         * overrides "auto" until changed back in Settings → Appearance)
         * @returns {void}
         */
        toggleTheme() {
            this.userTheme = this.theme === "dark" ? "light" : "dark";
        },

        applyPalette() {
            document.body.dataset.layout = this.interfaceTemplate;
            document.body.dataset.palette = this.activePalette;
            document.documentElement.style.colorScheme = this.theme;
            this.updateThemeColorMeta();
        },

        /**
         * Update the theme color meta tag
         * @returns {void}
         */
        updateThemeColorMeta() {
            const background = getComputedStyle(document.body).getPropertyValue("--bg-body").trim();
            document.querySelector("#theme-color")?.setAttribute("content", background || (this.isDark ? "#090c10" : "#ffffff"));
        }
    }
});
