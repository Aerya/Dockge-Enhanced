import assert from "node:assert/strict";
import test from "node:test";
import { externalLink, externalTotals, externalOverviewMixin } from "./external-overview.js";
import { validateUiPreferences, NAVIGATION_ITEMS } from "../../common/ui-preferences.ts";
import { getUnreadReleaseNews, getInitialSeenReleaseNewsIds, RELEASE_NEWS } from "./release-news.js";

test("the removed menu preference does not invalidate other preferences or replay the old announcement", () => {
    assert.ok(!NAVIGATION_ITEMS.some(item => item.id === "containers"));
    const preferences = validateUiPreferences({ hiddenNavigation: ["console", "containers"], disabledCatalogSources: ["umbrel"] });
    assert.deepEqual(preferences, { hiddenNavigation: ["console"], disabledCatalogSources: ["umbrel"] });
    const removed = "2026-12-25-container-manager";
    assert.ok(!RELEASE_NEWS.some(entry => entry.id === removed));
    const seen = [...getInitialSeenReleaseNewsIds(null), removed];
    assert.deepEqual(getUnreadReleaseNews(seen).map(entry => entry.id), ["2026-12-25-external-overview"]);
});

test("instance counts, empty results and missing servers remain distinct", () => {
    const data = new Map([["", [{ project:true }, { project:false }]], ["remote", [{project:true}]], ["empty", []]]);
    assert.deepEqual(externalTotals(data, ["", "remote", "down"]), { projects:2, containers:1, missing:1, known:true });
    assert.deepEqual(externalTotals(data, ["empty"]), { projects:0, containers:0, missing:0, known:true });
    assert.equal(externalTotals(data, ["down"]).known, false);
    assert.deepEqual(externalLink({ project:true, endpoint:"", name:"app" }).query, { endpoint:"", project:"app" });
    assert.deepEqual(externalLink({ project:false, endpoint:"remote", id:"123" }).query, { endpoint:"remote", id:"123", origin:"external" });
});

test("one request per server, no stale replies after disconnect, no access for restricted users", () => {
    const mixin = externalOverviewMixin;
    const state = {...mixin.data(), ...mixin.methods};
    const calls = [];
    state.$root = { userAccess:{role:"admin"}, agentList:{"":{}, remote:{}}, agentStatusList:{"":"online", remote:"online"},
        emitAgent(...args){calls.push(args);} };
    const update = () => {
        state.externalEndpoints = mixin.computed.externalEndpoints.call(state);
        mixin.watch.externalEndpoints.handler.call(state, state.externalEndpoints);
    };
    update();
    state.refreshExternals();
    assert.equal(calls.length, 2);
    state.$root.agentStatusList.remote = "offline";
    update();
    calls[1].at(-1)({ok:true, rows:[{name:"stale"}]});
    calls[0].at(-1)({ok:true, rows:[{name:"local", endpoint:"remote"}]});
    assert.equal(state.externalOverview.snapshots.has("remote"), false);
    assert.equal(state.externalOverview.snapshots.get("")[0].endpoint, "");
    state.$root.userAccess.role = "restricted";
    update();
    assert.equal(state.externalOverview.snapshots.size, 0);
    assert.equal(calls.length, 2);
    mixin.beforeUnmount.call(state);
});
