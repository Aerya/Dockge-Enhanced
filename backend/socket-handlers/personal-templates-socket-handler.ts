import { randomUUID } from "node:crypto";
import { R } from "redbean-node";
import { SocketHandler } from "../socket-handler";
import type { DockgeSocket } from "../util-server";
import { authorizeStackGroups } from "./stack-groups-socket-handler";
import { templateVariables } from "../../common/personal-template";

export class PersonalTemplatesSocketHandler extends SocketHandler {
    create(socket: DockgeSocket) {
        socket.on("personalTemplates", async (input: unknown, callback) => {
            if (typeof callback !== "function") {
                return;
            }
            try {
                const userId = await authorizeStackGroups(socket);
                const owned = () => R.knex("personal_templates").where({ user_id: userId });
                const request = input as { action?: unknown;
                    id?: unknown;
                    name?: unknown;
                    compose?: unknown };
                if (request?.action === "list") {
                    return callback({ ok: true,
                        items: await owned().select("id", "name").orderBy("name") });
                }
                if (request?.action === "create") {
                    const { name, compose } = request;
                    if (typeof name !== "string" || !name.trim() || name.length > 80 || typeof compose !== "string") {
                        throw new Error("personal.invalid");
                    }
                    templateVariables(compose);
                    const id = randomUUID();
                    await R.knex("personal_templates").insert({ id,
                        user_id: userId,
                        name: name.trim(),
                        compose });
                    return callback({ ok: true,
                        id });
                }
                if (typeof request?.id === "string" && request.id.length === 36) {
                    const row = owned().where({ id: request.id });
                    if (request.action === "read") {
                        const item = await row.first("compose", "name");
                        return callback({ ok: !!item,
                            item });
                    }
                    if (request.action === "delete") {
                        return callback({ ok: await row.delete() === 1 });
                    }
                }
                callback({ ok: false });
            } catch {
                // SQL errors may include the Compose source. Never send or log them.
                callback({ ok: false });
            }
        });
    }
}
