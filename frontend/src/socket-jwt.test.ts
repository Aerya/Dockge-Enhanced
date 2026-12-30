import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import jwt from "jsonwebtoken";
import socket from "./mixins/socket";

function readPayload(token?: string) {
    return socket.methods!.getJWTPayload.call({ storage: () => ({ token }) });
}

test("lit le nom utilisateur du jeton de session, y compris les caractères Unicode", () => {
    const username = "Élodie 東京";
    const token = jwt.sign({ username }, randomUUID());
    assert.equal(readPayload(token)?.username, username);
});

test("ignore les sessions sans jeton et le marqueur de connexion automatique", () => {
    assert.equal(readPayload(), undefined);
    assert.equal(readPayload(""), undefined);
    assert.equal(readPayload("autoLogin"), undefined);
});
