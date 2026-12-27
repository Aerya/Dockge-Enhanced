import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { RELEASE_NEWS, getUnreadReleaseNews, sanitizeSeenReleaseNewsIds, getInitialSeenReleaseNewsIds } from "./release-news.js";

test("les nouvelles annonces sont courtes, traduites et visibles au premier passage", () => {
    const volumeId = "2026-12-27-volume-scan";
    const deletionId = "2026-12-26-stack-deletion";
    const externalId = "2026-12-25-external-overview";
    const profilesId = "2026-12-24-compose-profiles";
    const favoritesId = "2026-12-22-mount-favorites";
    const logId = "2026-12-19-log-display";
    const additions = RELEASE_NEWS.filter(release => release.id === deletionId || release.id === externalId || release.id === profilesId || release.id === favoritesId || release.id === logId || release.id === "2026-12-17-manual-image-workflows" || release.id === "2026-12-17-container-filter" || release.id === "2026-12-17-compose-overrides-ipv6" || release.id === "2026-12-17-compose-port-variables" || release.id === "2026-12-14-automatic-update-workflows" || release.id === "2026-12-10-portabase-panel" || release.id === "2026-12-10-unified-network-map" || release.id === "2026-12-05-image-build-age" || release.id === "2026-12-04-rollback-image-cleanup" || release.id === "2026-12-02-manual-update-queue" || release.id.startsWith("2026-11-14-image-") || release.id === "2026-11-16-crash-container-identity" || release.id === "2026-11-18-trivy-long-intervals" || release.id === "2026-11-24-global-image-auto-update" || release.id === "2026-11-26-stack-secrets" || release.id === "2026-11-26-bitwarden-profile-fix" || release.id === "2026-11-27-onepassword-list-secrets" || release.id === "2026-11-27-host-management-beta");
    assert.ok(additions.length > 0);
    const pathId = "2026-12-18-volume-host-path";
    const manualWorkflowId = "2026-12-17-manual-image-workflows";
    assert.deepEqual(getUnreadReleaseNews(getInitialSeenReleaseNewsIds(null)).map(release => release.id), [ volumeId ]);
    assert.deepEqual(getUnreadReleaseNews(getInitialSeenReleaseNewsIds("2026-12-17-container-filter")).map(release => release.id), [ manualWorkflowId, pathId, logId, favoritesId, profilesId, externalId, deletionId, volumeId ]);
    assert.deepEqual(getUnreadReleaseNews(getInitialSeenReleaseNewsIds(manualWorkflowId)).map(release => release.id), [ pathId, logId, favoritesId, profilesId, externalId, deletionId, volumeId ]);
    assert.deepEqual(getUnreadReleaseNews(getInitialSeenReleaseNewsIds(pathId)).map(release => release.id), [ logId, favoritesId, profilesId, externalId, deletionId, volumeId ]);
    assert.deepEqual(getUnreadReleaseNews(getInitialSeenReleaseNewsIds(logId)).map(release => release.id), [ favoritesId, profilesId, externalId, deletionId, volumeId ]);
    assert.deepEqual(getUnreadReleaseNews(getInitialSeenReleaseNewsIds(favoritesId)).map(release => release.id), [ profilesId, externalId, deletionId, volumeId ]);
    assert.deepEqual(getUnreadReleaseNews(getInitialSeenReleaseNewsIds(profilesId)).map(release => release.id), [ externalId, deletionId, volumeId ]);
    assert.deepEqual(getUnreadReleaseNews(getInitialSeenReleaseNewsIds(externalId)).map(release => release.id), [ deletionId, volumeId ]);
    assert.deepEqual(getUnreadReleaseNews(getInitialSeenReleaseNewsIds(deletionId)).map(release => release.id), [ volumeId ]);
    assert.deepEqual(getUnreadReleaseNews(getInitialSeenReleaseNewsIds(volumeId)), []);
    for (const locale of [ "en", "fr", "de", "es", "zh-CN", "zh-TW", "ru" ]) {
        const messages = JSON.parse(readFileSync(new URL(`./lang/${locale}.json`, import.meta.url), "utf8"));
        assert.ok(messages["releaseNews.item.volumeScan"]?.trim());
        assert.ok(messages["releaseNews.item.stackDeletion"]?.trim());
        assert.ok(messages["stackDelete.type"]?.includes("{name}"));
    }
    for (const locale of [ "en", "fr", "de", "es", "zh-CN" ]) {
        const messages = JSON.parse(readFileSync(new URL(`./lang/${locale}.json`, import.meta.url), "utf8"));
        for (const addition of additions) {
            for (const key of addition.items) {
                assert.equal(typeof messages[key], "string");
                assert.ok(messages[key].length > 0 && messages[key].length < 500);
            }
        }
    }
});

const latest = RELEASE_NEWS.find(release => release.id === "2026-11-06-compose-containers-security")!;

test("les annonces rattrapées sont traduites dans les cinq langues", () => {
    assert.equal(latest.id, "2026-11-06-compose-containers-security");
    assert.equal(latest.items.length, 8);
    for (const locale of [ "en", "fr", "de", "es", "zh-CN" ]) {
        const messages = JSON.parse(readFileSync(new URL(`./lang/${locale}.json`, import.meta.url), "utf8"));
        for (const key of latest.items) {
            assert.equal(typeof messages[key], "string", `${locale}: ${key}`);
            assert.ok(messages[key].trim().length > 0);
            assert.ok(messages[key].length < 500, `${locale}: annonce trop longue`);
        }
    }
});

test("un compte ayant lu les anciennes annonces reçoit le rattrapage une seule fois après acquittement", () => {
    const previous = RELEASE_NEWS.filter(release => release !== latest).map(release => release.id);
    assert.deepEqual(getUnreadReleaseNews(previous), [ latest ]);
    const acknowledged = sanitizeSeenReleaseNewsIds([ ...previous, latest.id, latest.id ]);
    assert.deepEqual(getUnreadReleaseNews(acknowledged), []);
});

test("le rattrapage conserve les annonces précédentes encore non lues", () => {
    const previousUnread = RELEASE_NEWS.at(-1)!;
    const seen = RELEASE_NEWS.filter(release => release !== latest && release !== previousUnread).map(release => release.id);
    assert.deepEqual(getUnreadReleaseNews(seen), [ latest, previousUnread ]);
    assert.equal(new Set(RELEASE_NEWS.map(release => release.id)).size, RELEASE_NEWS.length);
});
