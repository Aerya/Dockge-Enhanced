/** Mounted after watcher authentication (administrators only). */
import express, { Request, Response } from "express";
import { DockgeServer } from "../dockge-server";
import { Stack } from "../stack";
import { AuditLogger } from "../audit-log";
import { portabaseFor } from "./portabase-manager";

export function createPortabaseRouter(server: DockgeServer) {
    const router = express.Router();
    const manager = portabaseFor(server.config.dataDir);
    const handle = (action: (req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
        try {
            res.json({ ok: true,
                data: await action(req) });
        } catch (error) {
            const message = error instanceof Error && /^portabase\.[a-zA-Z]+$/.test(error.message) ? error.message : "portabase.requestFailed";
            res.status(400).json({ ok: false,
                message });
        }
    };
    async function audit(req: Request, action: string, target: string | null = null) {
        await AuditLogger.getInstance().logFromRequest(req, { action: `portabase.${action}`,
            category: "integration",
            targetType: "portabase",
            target,
            status: "success" });
    }
    router.get("/settings", handle(() => manager.settings()));
    router.post("/settings", handle(async req => {
        const stacks = await Stack.getStackList(server);
        if (!Array.isArray(req.body?.bindings) || req.body.bindings.some((binding: { stack?: string }) => !binding || !stacks.has(binding.stack ?? ""))) {
            throw new Error("portabase.invalidSettings");
        }
        const result = await manager.save(req.body);
        await audit(req, "settings");
        return result;
    }));
    router.get("/stacks", handle(async () => [ ...(await Stack.getStackList(server)).keys() ]));
    router.get("/databases", handle(() => manager.databases()));
    router.post("/test", handle(async () => ({ count: (await manager.databases()).length })));
    router.get("/databases/:id/backups", handle(req => manager.history(req.params.id)));
    router.post("/databases/:id/backups", handle(async req => {
        if (req.body?.confirmation !== "BACKUP") {
            throw new Error("portabase.confirmationRequired");
        }
        const result = await manager.run(req.params.id);
        await audit(req, "backup", result.id);
        return result;
    }));
    return router;
}
