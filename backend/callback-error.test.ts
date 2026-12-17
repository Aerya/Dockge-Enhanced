import assert from "node:assert/strict";
import test from "node:test";
import { ERROR_TYPE_VALIDATION } from "../common/util-common";
import { callbackError, ValidationError } from "./util-server";

test("only validation errors carry the validation type", () => {
    const replies: unknown[] = [];
    const reply = (result: unknown) => replies.push(result);
    callbackError(new ValidationError("invalid"), reply);
    callbackError(new Error("other"), reply);
    assert.deepEqual(replies, [
        { ok: false,
            type: ERROR_TYPE_VALIDATION,
            msg: "invalid",
            msgi18n: true },
        { ok: false,
            msg: "other",
            msgi18n: true },
    ]);
});
