import test from "node:test";
import assert from "node:assert/strict";
import { recreateTimeoutMs } from "../recreate-timeout";
import { recreateAndVerify, captureServiceImageTargets, resolveServiceImageTargets, verifyServiceImageTargets } from "./image-update-verification";

const old = `sha256:${"a".repeat(64)}`;
const next = `sha256:${"b".repeat(64)}`;
const replica = (service: string, image = next, running = true) => ({ Image: image,
    State: { Running: running },
    Config: { Labels: { "com.docker.compose.service": service } } });
function fixture() {
    const state = { app: [ replica("app", old), replica("app", old) ],
        browser: [ replica("browser", old) ] };
    const compose = async (args: string[]) => args.includes("config")
        ? JSON.stringify({ services: { app: { image: "fixture/app:latest" },
            browser: { image: "fixture/browser:latest" } } })
        : state[args.at(-1) as keyof typeof state].map((_, i) => `${args.at(-1)}-${i}`).join("\n");
    const docker = async (args: string[]) => args[0] === "image" ? next
        : args.slice(4).map(id => {
            const [ name, index ] = id.split("-");
            return JSON.stringify(state[name as keyof typeof state][Number(index)]);
        }).join("\n");
    return { state,
        compose,
        docker };
}

test("a successful Compose exit with only browser recreated is rejected", async () => {
    const f = fixture();
    const targets = await captureServiceImageTargets(f.compose, f.docker, [ "app", "browser" ]);
    await resolveServiceImageTargets(targets, f.docker);
    f.state.browser = [ replica("browser") ];
    await assert.rejects(verifyServiceImageTargets(targets, f.compose, f.docker), /app.*expected image/);
    f.state.app = [ replica("app"), replica("app") ];
    await verifyServiceImageTargets(targets, f.compose, f.docker);
});

test("each replica must exist, run and use the captured immutable ID", async () => {
    const f = fixture();
    const targets = await captureServiceImageTargets(f.compose, f.docker, [ "app" ]);
    await resolveServiceImageTargets(targets, f.docker);
    for (const replicas of [[], [ replica("app") ], [ replica("app"), replica("app", old) ],
        [ replica("app"), replica("app", next, false) ], [ replica("app"), replica("other") ]]) {
        f.state.app = replicas;
        await assert.rejects(verifyServiceImageTargets(targets, f.compose, f.docker));
    }
});

test("inspection failure and malformed output cannot become successful verification", async () => {
    const f = fixture();
    const targets = await captureServiceImageTargets(f.compose, f.docker, [ "app" ]);
    await assert.rejects(resolveServiceImageTargets(targets, async () => ""), /Cannot resolve/);
    await assert.rejects(verifyServiceImageTargets(targets, f.compose, async () => "invalid JSON"));
    await assert.rejects(verifyServiceImageTargets(targets, f.compose, async () => {
        throw new Error("Docker unavailable");
    }), /Docker unavailable/);
});

test("instance timeout in seconds is bounded and defaults to five minutes", () => {
    for (const value of [ "", "29", "1801", "-1", "3e2", "30.5", "60s" ]) {
        assert.equal(recreateTimeoutMs(value), 300000);
    }
    assert.equal(recreateTimeoutMs("30"), 30000);
    assert.equal(recreateTimeoutMs("1800"), 1800000);
});

function recoveryFixture() {
    const labels = { "com.docker.compose.service": "app",
        "com.docker.compose.project": "test" };
    const previous = { Id: "a".repeat(64),
        ...replica("app", old),
        Config: { Labels: labels } };
    const replacement = { Id: "b".repeat(64),
        Image: next,
        Config: { Labels: { ...labels } },
        State: { Status: "created",
            Running: false,
            StartedAt: "0001-01-01T00:00:00Z" } };
    const state = { replacement,
        previous,
        interrupted: true,
        allowed: true,
        stuck: false,
        starts: 0,
        up: false };
    const compose = async (args: string[], timeout: number) => {
        if (args[0] === "up") {
            assert.deepEqual(args, [ "up", "-d", "--force-recreate", "--no-deps", "app" ]);
            assert.equal(timeout, recreateTimeoutMs());
            state.up = true;
            if (state.interrupted) {
                throw new Error("Compose timeout");
            }
        }
        return state.up ? replacement.Id : previous.Id;
    };
    const docker = async (args: string[]) => {
        if (args[0] === "start") {
            assert.deepEqual(args, [ "start", replacement.Id ]);
            state.starts++;
            if (!state.stuck) {
                replacement.State.Running = true;
                replacement.State.Status = "running";
            }
        }
        return JSON.stringify(state.up ? replacement : previous);
    };
    return { state,
        run: () => recreateAndVerify([{ service: "app",
            image: "app",
            imageId: next,
            replicas: 1 }], compose, docker, () => !state.up || state.allowed) };
}

test("recover exactly once on interrupted or silently incomplete up and verify again", async () => {
    for (const interrupted of [ true, false ]) {
        const { run, state } = recoveryFixture();
        state.interrupted = interrupted;
        await run();
        assert.equal(state.starts, 1);
    }
    const { run, state } = recoveryFixture();
    state.stuck = true;
    await assert.rejects(run(), /stopped/);
    assert.equal(state.starts, 1);
});

test("never revive old, stopped, foreign, ignored or unexpected replicas", async () => {
    const changes: ((state: ReturnType<typeof recoveryFixture>["state"]) => void)[] = [
        s => {
            s.allowed = false;
        },
        s => {
            s.replacement.State.Status = "exited";
        },
        s => {
            s.replacement.Id = s.previous.Id;
        },
        s => {
            s.replacement.Image = old;
        },
        s => {
            s.replacement.Config.Labels["com.docker.compose.project"] = "other";
        },
        s => {
            s.replacement.State.StartedAt = "2026-01-01T00:00:00Z";
        },
    ];
    for (const change of changes) {
        const { run, state } = recoveryFixture();
        change(state);
        await assert.rejects(run(), /Compose timeout/);
        assert.equal(state.starts, 0);
    }
});

test("starting does not count as healthy and a later crash is reported", async () => {
    const f = fixture();
    const targets = await captureServiceImageTargets(f.compose, f.docker, [ "browser" ]);
    await resolveServiceImageTargets(targets, f.docker);
    let polls = 0;
    await assert.rejects(verifyServiceImageTargets(targets, f.compose, async () => JSON.stringify({
        ...replica("browser"),
        State: { Running: true,
            Health: { Status: ++polls === 1 ? "starting" : "unhealthy" } },
    })), /unhealthy/);
    assert.equal(polls, 2);
});
