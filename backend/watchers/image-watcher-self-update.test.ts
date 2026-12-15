import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import axios from "axios";
import { workflowJournalPath } from "../update-workflow";
import type { ImageStatus, WatchedComposeStack } from "./image-watcher";

for (const image of [ "ghcr.io/aerya/dockge-enhanced:latest", "example/application:stable" ]) {
    test(`Badge follows running images after a digest-pinned update: ${image}`, async () => {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), "watcher-self-update-"));
        const savedPath = process.env.PATH;
        const adapter = axios.defaults.adapter;
        const oldId = `sha256:${"a".repeat(64)}`;
        const newId = `sha256:${"b".repeat(64)}`;
        const oldDigest = `sha256:${"c".repeat(64)}`;
        const newDigest = `sha256:${"d".repeat(64)}`;
        const stateFile = path.join(root, "state.json");
        const state = { tag: oldId,
            running: [ newId ],
            unknown: false,
            missingTag: false,
            inspectFailure: false };
        const persist = () => fs.writeFile(stateFile, JSON.stringify(state));
        let restoreSettings: (() => void) | undefined;
        try {
            const { Settings } = await import("../settings");
            const get = Settings.get;
            Settings.get = async () => null;
            restoreSettings = () => {
                Settings.get = get;
            };
            await persist();
            await fs.writeFile(path.join(root, "docker"), `#!${process.execPath}
const fs = require("node:fs");
const state = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const args = process.argv.slice(2);
if (args.includes("config")) console.log(JSON.stringify({services:{dockge:{image:${JSON.stringify(image)}}}}));
else if (args.includes("ps")) console.log(state.running.map((_, i) => "container-" + i).join("\\n"));
else if (args[0] === "container") {
    if (state.inspectFailure) process.exit(1);
    console.log(state.running.join("\\n"));
} else if (args[0] === "image") {
    const ref = args.at(-1);
    if (ref === ${JSON.stringify(image)} && state.missingTag) process.exit(1);
    const id = ref === ${JSON.stringify(image)} ? state.tag : ref;
    if (!/^(sha256:)?[a-f0-9]{64}$/.test(id)) process.exit(1);
    const digest = id.replace(/^sha256:/, "") === ${JSON.stringify(newId.slice(7))} ? ${JSON.stringify(newDigest)} : ${JSON.stringify(oldDigest)};
    console.log(JSON.stringify({Id:id,RepoDigests:state.unknown?[]:[${JSON.stringify(image.split(":")[0] + "@")} + digest],Os:"linux",Architecture:"amd64"}));
} else process.exit(1);
`, { mode: 0o700 });
            process.env.PATH = `${root}${path.delimiter}${savedPath}`;
            axios.defaults.adapter = async config => ({ data: { schemaVersion: 2 },
                status: 200,
                statusText: "OK",
                headers: { "docker-content-digest": newDigest },
                config });
            if (image.startsWith("example/")) {
                const journal = workflowJournalPath(root, root);
                await fs.mkdir(path.dirname(journal), { recursive: true });
                await fs.writeFile(journal, JSON.stringify({ state: "completed" }));
            }
            const { ImageWatcher } = await import("./image-watcher");
            const watcher = new ImageWatcher(root) as unknown as {
                checkOneImage(image: string, stack: string, watched: WatchedComposeStack): Promise<ImageStatus>;
            };
            const check = async () => {
                await persist();
                return watcher.checkOneImage(image, "dockge", { composePath: path.join(root, "compose.yaml") });
            };
            const updated = await check();
            assert.equal(updated.error, undefined);
            assert.equal(updated.hasUpdate, false, "a stale latest tag must not flag an already updated container");
            assert.equal(updated.localDigest, newDigest);
            state.running = [ newId.slice(7) ];
            const podman = await check();
            assert.equal(podman.error, undefined);
            assert.equal(podman.hasUpdate, false, "Podman bare image IDs are inspected without adding :latest");
            state.missingTag = true;
            const untagged = await check();
            assert.equal(untagged.error, undefined);
            assert.equal(untagged.hasUpdate, false, "a digest-pinned current image does not require a local latest tag");
            state.missingTag = false;
            state.tag = newId;
            state.running = [ oldId ];
            assert.equal((await check()).hasUpdate, true, "pulling latest alone does not update the container");
            state.running = [ newId, oldId ];
            assert.equal((await check()).hasUpdate, true, "one old replica must keep the badge");
            state.running = [ newId ];
            state.unknown = true;
            assert.ok((await check()).error, "missing runtime digests must not be treated as verified current");
            state.unknown = false;
            state.inspectFailure = true;
            assert.ok((await check()).error, "failed runtime inspection must remain unknown");
        } finally {
            restoreSettings?.();
            axios.defaults.adapter = adapter;
            if (savedPath === undefined) {
                delete process.env.PATH;
            } else {
                process.env.PATH = savedPath;
            }
            await fs.rm(root, { recursive: true,
                force: true });
        }
    });
}
