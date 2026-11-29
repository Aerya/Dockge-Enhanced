import { i18n } from "./i18n";
import { localizeServerMessage, localizeServerResponse } from "./server-message";

/** Use only for server-owned diagnostic fields, never arbitrary response data. */
export function localizeApiMessage(message: string | undefined | null): string {
    return localizeServerMessage(message ?? "", (key, values) => i18n.global.te(key) || i18n.global.te(key, "en") ? i18n.global.t(key, values || {}) : key);
}

export function localizeApiResponse<T>(response: T): T {
    return localizeServerResponse(response, (key, values) => i18n.global.te(key) || i18n.global.te(key, "en") ? i18n.global.t(key, values || {}) : key);
}
