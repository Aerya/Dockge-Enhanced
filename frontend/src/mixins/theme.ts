import { defineComponent } from "vue";
import { normalizeTemplate, paletteKey, readPalettes, readStackPanels, stackPanelKey } from "../interface-template";
import { normalizePalette } from "../theme-palettes";
import { loadCompactInterface, saveCompactInterface } from "../interface-density";
import { loadHiddenConsole, saveHiddenConsole } from "../console-navigation";

export default defineComponent({
    data() {
        return {
            system: (window.matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light",
            userTheme: localStorage.theme,
            interfaceTemplate: normalizeTemplate(localStorage.getItem("interfaceTemplate")),
            palettes: readPalettes(localStorage),
            stackPanels: readStackPanels(localStorage),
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
                    localStorage.setItem(stackPanelKey(view), String(open));
                }
            },
        },

        dayPalette: {
            get(): string {
                return this.palettes[this.interfaceTemplate].day;
            },
            set(value: string) {
                this.palettes[this.interfaceTemplate].day = normalizePalette(value, "light");
                localStorage.setItem(paletteKey(this.interfaceTemplate, "day"), this.dayPalette);
            },
        },

        nightPalette: {
            get(): string {
                return this.palettes[this.interfaceTemplate].night;
            },
            set(value: string) {
                this.palettes[this.interfaceTemplate].night = normalizePalette(value, "dark");
                localStorage.setItem(paletteKey(this.interfaceTemplate, "night"), this.nightPalette);
            },
        },

        activePalette() {
            return this.isDark ? this.nightPalette : this.dayPalette;
        }
    },

    watch: {
        username(value) {
            this.compactInterface = loadCompactInterface(localStorage, value);
            this.hideConsoleNavigation = loadHiddenConsole(localStorage, value);
        },

        hideConsoleNavigation(value) {
            saveHiddenConsole(localStorage, this.username, value);
        },

        compactInterface(value) {
            saveCompactInterface(localStorage, this.username, value);
        },
        userTheme(to, from) {
            localStorage.theme = to;
        },

        interfaceTemplate(view) {
            localStorage.setItem("interfaceTemplate", view);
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
            // Keep each pair stable even after changing the classic palette later.
            if (this.customLayout) {
                localStorage.setItem(paletteKey(this.interfaceTemplate, "day"), this.dayPalette);
                localStorage.setItem(paletteKey(this.interfaceTemplate, "night"), this.nightPalette);
            }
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
