import assert from "node:assert/strict";
import test from "node:test";
import { R } from "redbean-node";
import { Stack } from "./stack";
import type { DockgeSocket } from "./util-server";
import { withStackMutation } from "./stack-mutation";

// Stub Docker execution at the mutation boundary; exercise the public stack
// and service entry points, queue keys, session checks and stack lock ordering.
test("stack and service updates share the queue and recheck queued sessions", async t => {
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => {
        entered = resolve;
    });
    const barrier = new Promise<void>(resolve => {
        release = resolve;
    });
    const messages: string[] = [];
    const socket = { userID: 1,
        connected: true,
        endpoint: "",
        emitAgent: (_event: string, _terminal: string, text: string) => messages.push(text) } as unknown as DockgeSocket;
    let role = "admin";
    t.mock.method(R, "findOne", async () => ({ role }));
    const executed: string[] = [];
    const fixture = (name: string) => {
        const stack = Object.create(Stack.prototype) as Stack;
        Object.defineProperties(stack, { name: { value: name },
            path: { value: `/tmp/${name}` } });
        Object.defineProperty(stack, "executePullAndRecreate", { value: () => withStackMutation(stack.operationProject, async () => {
            executed.push(name);
            entered();
            await barrier;
            return 0;
        }) });
        Object.defineProperty(stack, "executeServiceAction", { value: (_socket: DockgeSocket, service: string) => withStackMutation(stack.operationProject, async () => {
            executed.push(`${name}/${service}`);
            return [ service ];
        }) });
        return stack;
    };
    const a = fixture("a");
    const b = fixture("b");
    const running = a.update(socket);
    await started;
    const service = a.serviceAction(socket, "web", "update");
    const other = b.pullAndRecreate(socket);
    assert.deepEqual(executed, [ "a" ]);
    assert.equal(messages.filter(line => line.includes("queued;")).length, 2);
    await assert.rejects(a.pullAndRecreate(socket), /active or queued/);
    release();
    await Promise.all([ running, service, other ]);
    assert.deepEqual(executed, [ "a", "a/web", "b" ]);

    // Both operations are submitted synchronously: the second is queued even
    // when the first is short. No Docker action may run after demotion/logout.
    for (const reason of [ "demoted", "disconnected", "identity" ]) {
        const first = a.update(socket);
        const pending = b.update(socket);
        if (reason === "demoted") {
            role = "restricted";
        } else if (reason === "disconnected") {
            Object.assign(socket, { connected: false });
        } else {
            socket.userID = 2;
        }
        await assert.rejects(pending, /access.denied|session disconnected or changed/);
        await first;
        role = "admin";
        Object.assign(socket, { userID: 1,
            connected: true });
    }
    assert.equal(executed.filter(item => item === "b").length, 1);
});
