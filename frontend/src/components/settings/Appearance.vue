<template>
    <div>
        <fieldset v-if="$root.userAccess?.role === 'admin'" class="my-4" :disabled="savingBrand || readingIcon || $root.info.branding === undefined">
            <label for="app-name" class="form-label">{{ $t("branding.name") }}</label>
            <input id="app-name" v-model="brandName" class="form-control" maxlength="64" placeholder="Dockge-Enhanced">
            <label for="app-icon" class="form-label mt-3">{{ $t("branding.icon") }} (PNG ≤ 128 KiB, 512 × 512 px max.)</label>
            <div class="d-flex flex-wrap gap-2 align-items-center">
                <img :src="brandIcon || '/icon.svg'" width="44" height="44" class="object-fit-contain" alt="">
                <input id="app-icon" type="file" accept="image/png" class="form-control w-auto mw-100" @change="readIcon">
                <button v-if="brandIcon" type="button" class="btn btn-normal" @click="brandIcon = ''">{{ $t("branding.remove") }}</button>
            </div>
            <button type="button" class="btn btn-primary mt-3" @click="saveBrand">{{ $t("Save") }}</button>
        </fieldset>
        <div class="my-4">
            <label for="interface-density" class="form-label">{{ $t('interfaceDensity.title') }}</label>
            <select id="interface-density" v-model="$root.compactInterface" class="form-select">
                <option :value="false">{{ $t('interfaceDensity.classic') }}</option>
                <option :value="true">{{ $t('interfaceDensity.compact') }}</option>
            </select>
            <div class="form-text">{{ $t('interfaceDensity.hint') }}</div>
        </div>
        <div class="my-4">
            <label for="language" class="form-label">
                {{ $t("Language") }}
            </label>
            <select id="language" v-model="$root.language" class="form-select">
                <option
                    v-for="(lang, i) in $i18n.availableLocales"
                    :key="`Lang${i}`"
                    :value="lang"
                >
                    {{ $i18n.messages[lang].languageName }}
                </option>
            </select>
        </div>
        <div v-show="true" class="my-4">
            <label for="timezone" class="form-label">{{ $t("Theme") }}</label>
            <div>
                <div
                    class="btn-group"
                    role="group"
                    aria-label="Basic checkbox toggle button group"
                >
                    <input
                        id="btncheck1"
                        v-model="$root.userTheme"
                        type="radio"
                        class="btn-check"
                        name="theme"
                        autocomplete="off"
                        value="light"
                    />
                    <label class="btn btn-outline-primary" for="btncheck1">
                        {{ $t("Light") }}
                    </label>

                    <input
                        id="btncheck2"
                        v-model="$root.userTheme"
                        type="radio"
                        class="btn-check"
                        name="theme"
                        autocomplete="off"
                        value="dark"
                    />
                    <label class="btn btn-outline-primary" for="btncheck2">
                        {{ $t("Dark") }}
                    </label>

                    <input
                        id="btncheck3"
                        v-model="$root.userTheme"
                        type="radio"
                        class="btn-check"
                        name="theme"
                        autocomplete="off"
                        value="auto"
                    />
                    <label class="btn btn-outline-primary" for="btncheck3">
                        {{ $t("Auto") }}
                    </label>
                </div>
            </div>
        </div>
        <div class="my-4">
            <label for="day-palette" class="form-label">{{ $t("themePalette.day") }}</label>
            <select id="day-palette" v-model="$root.dayPalette" class="form-select">
                <option v-for="palette in lightPalettes" :key="palette" :value="palette">
                    {{ $t(`themePalette.${palette}`) }}
                </option>
            </select>
        </div>
        <div class="my-4">
            <label for="night-palette" class="form-label">{{ $t("themePalette.night") }}</label>
            <select id="night-palette" v-model="$root.nightPalette" class="form-select">
                <option v-for="palette in darkPalettes" :key="palette" :value="palette">
                    {{ $t(`themePalette.${palette}`) }}
                </option>
            </select>
            <div class="form-text">{{ $t("themePalette.help") }}</div>
        </div>
        <fieldset class="my-4" :disabled="!$root.uiPreferencesLoaded || $root.uiPreferencesSaving">
            <legend class="h5">{{ $t("uiPreferences.navigation") }}</legend>
            <p class="form-text">{{ $t("uiPreferences.help") }}</p>
            <div v-for="item in navigationItems" :key="item.id" class="form-check">
                <input
                    :id="'navigation-' + item.id" type="checkbox" class="form-check-input"
                    :checked="$root.navigationVisible(item.id)" @change="$root.setNavigationVisible(item.id, $event.target.checked)"
                />
                <label :for="'navigation-' + item.id" class="form-check-label">{{ $t(item.label) }}</label>
            </div>
        </fieldset>
        <div v-if="$root.uiPreferencesError" class="alert alert-warning">
            {{ $t($root.uiPreferencesError) }}
            <button class="btn btn-normal" @click="$root.loadUiPreferences()">{{ $t("retry") }}</button>
        </div>
        <div class="form-check my-4">
            <input id="log-timestamps-default" v-model="logTimestampsDefault" type="checkbox" class="form-check-input" />
            <label for="log-timestamps-default" class="form-check-label">{{ $t("logTimestampsDefault") }}</label>
            <div class="form-text">{{ $t("logTimestampsDefaultHelp") }}</div>
        </div>
    </div>
</template>

<script>
import { LIGHT_PALETTES, DARK_PALETTES } from "../../theme-palettes";
import { NAVIGATION_ITEMS } from "../../../../common/ui-preferences";

export default {
    data() {
        return {
            draftName: null,
            draftIcon: null,
            savingBrand: false,
            readingIcon: false,
            lightPalettes: LIGHT_PALETTES,
            navigationItems: NAVIGATION_ITEMS,
            darkPalettes: DARK_PALETTES,
            logTimestampsDefault: localStorage.getItem("logTimestampsDefault") === "true",
        };
    },
    computed: {
        // Follow broadcasts until the corresponding field has a local edit.
        brandName: {
            get() {
                return this.draftName ?? this.$root.info.branding?.name ?? "";
            },
            set(value) {
                this.draftName = value;
            },
        },
        brandIcon: {
            get() {
                return this.draftIcon ?? this.$root.info.branding?.icon ?? "";
            },
            set(value) {
                this.draftIcon = value;
            },
        },
    },
    watch: {
        logTimestampsDefault(value) {
            localStorage.setItem("logTimestampsDefault", String(value));
        },
    },
    methods: {
        readIcon(event) {
            const file = event.target.files[0];
            event.target.value = "";
            if (!file) {
                return;
            }
            if (file.type !== "image/png" || file.size > 128 * 1024) {
                this.$root.toastError(this.$t("branding.invalid"));
                return;
            }
            this.readingIcon = true;
            const reader = new FileReader();
            reader.onloadend = async () => {
                try {
                    const image = new Image();
                    image.src = reader.result;
                    await image.decode();
                    if (image.width > 512 || image.height > 512) {
                        throw new Error();
                    }
                    this.brandIcon = reader.result;
                } catch {
                    this.$root.toastError(this.$t("branding.invalid"));
                } finally {
                    this.readingIcon = false;
                }
            };
            reader.readAsDataURL(file);
        },
        saveBrand() {
            this.savingBrand = true;
            this.$root.getSocket().timeout(10000).emit("setBranding", {
                name: this.brandName.trim(),
                icon: this.brandIcon,
            }, (error, res) => {
                this.savingBrand = false;
                if (error) {
                    this.$root.toastError(this.$t("branding.saveFailed"));
                    return;
                }
                this.$root.toastRes(res);
                if (res.ok) {
                    this.draftName = null;
                    this.draftIcon = null;
                }
            });
        },
    },
};
</script>

<style lang="scss" scoped>

.btn-check:active + .btn-outline-primary,
.btn-check:checked + .btn-outline-primary,
.btn-check:hover + .btn-outline-primary {
    background-color: var(--primary-strong);
    border-color: var(--primary-strong);
    color: var(--primary-text);
}
</style>
