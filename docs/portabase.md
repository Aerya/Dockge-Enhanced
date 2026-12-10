[English](portabase.md) · [Français](portabase.fr.md) · [Deutsch](portabase.de.md) · [Español](portabase.es.md) · [简体中文](portabase.zh-CN.md)

# Portabase

In Backups, connect an existing [Portabase](https://github.com/Portabase/portabase) installation using its HTTP(S) origin and API key. The integration uses API v1 and `x-api-key`, verified against upstream commit `02e248815e2582ee71c9fc1c0da7e14d9b9442f0`. It is disabled by default; connecting alone does not deploy services. Guided installation is described below.

1. Enable `API_ENABLED=true` on Portabase and restart it before creating a standard API key (`sk_`) for the integration. Configure databases, agents, storage and retention in Portabase. Give the API key only the necessary access. Use HTTPS across untrusted networks.
2. Save the connection in Dockge. The key stays server-side in `portabase-settings.json` (mode 0600); blank preserves it only for the same URL. Changing the URL requires a new key. The file is not encrypted at rest; protect Dockge data and its backups.
3. Refresh the database list, add explicit associations to local stacks and save. Multiple databases per stack are supported. Only administrators can access the integration; configure each Dockge instance separately.
4. Optionally select backup before update. Dockge queues a new backup for each associated database, then polls its exact ID. Only `success` permits the update. The 30–3600 second total timeout includes all databases. Failure, unexpected response, pending conflicting backup or lost access blocks the update. A timed-out POST is never retried automatically: check Portabase before retrying.

Protection applies to stack Update/Pull & Recreate, service Update/Pull & Recreate, ImageWatcher updates and automation/API/webhook updates. It does not replace dedicated Dockge self-update recovery, protect explicit start/stop/restart/recreate, or run before image rollback. Removing an association or clearing its checkbox explicitly removes that protection. Disabling the connection with protected associations still configured blocks those updates. External Portabase schedules remain independent; there is no cross-application maintenance lock. A stack associated with an external database does not guarantee that another stack cannot write to that database.

The table shows the latest state and the last success within the latest 50 backup records. Refresh explicitly to update it; queuing a backup is not success. Unknown history is never presented as protection. The direct database link uses the Portabase project route where available; otherwise it opens the dashboard. Select the corresponding organization in Portabase if required. Restoration is performed in Portabase, not by Dockge. Redis/Valkey restoration is not supported by the referenced upstream version.

A successful database backup is not a full application snapshot or a tested restore. Keep Restic/Zerobyte for other files, and test restoration separately before relying on recovery after schema migration. This connector does not claim coverage in Dockge's volume coverage report or automatically restore a database on update failure.

API contract: `GET /api/v1/databases`, `GET/POST /api/v1/databases/{id}/backup`, `GET /api/v1/databases/{id}/backup/{backupId}`. Redirects are rejected, requests have deadlines, responses are bounded to 2 MiB and only summary fields reach the browser. Secrets and remote error bodies are never returned or logged. Saved configuration changes and manual backup requests are audited.

## Optional Portabase and guided installation

Portabase uses the same optional panel as Zerobyte: database icon, heading, spacing and an "Enable" switch on the right. Disabled settings stay hidden. Opening setup does not save or activate an incomplete connection; saving enables it, while disabling an existing connection is saved immediately.

"Install a new Portabase server" prepares Portabase with PostgreSQL 17 and random secrets in the Compose editor; check the port and stack name before deploying. Configure the account, API key, agents and destinations in Portabase. Protect .env and both persistent volumes. Existing servers are not modified automatically.

[Docker Compose](https://portabase.io/docs/installation/docker)
