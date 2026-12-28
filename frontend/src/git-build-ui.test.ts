import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { parse } from "@vue/compiler-sfc";

test("the menu confirms the selected sources and forwards the preview to the hosting agent", () => {
    const file = readFileSync(new URL("./pages/Compose.vue", import.meta.url), "utf8");
    const script = parse(file).descriptor.script!.content;
    const source = script.slice(script.indexOf("updateGitBuild(mode) {"), script.indexOf("updateStack() {"));
    const plan = { repos: [ "app" ],
        built: [ "web" ],
        images: [ "db" ],
        consumers: [] };
    const calls: unknown[][] = [];
    const state = {
        stack: { name: "demo",
            gitBuildPlan: plan },
        endpoint: "remote",
        $t: (key: string) => key,
        $root: { emitAgent: (...args: unknown[]) => calls.push(args) },
    };
    let accepted = false;
    let message = "";
    const { updateGitBuild } = vm.runInNewContext("({" + source + "})", {
        confirm: (text: string) => {
            message = text;
            return accepted;
        },
    });
    updateGitBuild.call(state, "all");
    assert.equal(calls.length, 0);
    accepted = true;
    for (const mode of [ "git", "images", "all" ]) {
        updateGitBuild.call(state, mode);
        assert.equal(message.includes("git pull --ff-only · app"), mode !== "images");
        assert.equal(message.includes("pull · db"), mode !== "git");
        assert.deepEqual(calls.at(-1)?.slice(0, 5), [ "remote", "updateGitBuild", "demo", mode, plan ]);
    }
});
