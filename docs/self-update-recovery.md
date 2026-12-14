# Recover a blocked self-update

[en](self-update-recovery.md) · [fr](self-update-recovery.fr.md) · [de](self-update-recovery.de.md) · [es](self-update-recovery.es.md) · [zh-CN](self-update-recovery.zh-CN.md)

The original procedure covers “Duplicate mount point” when launching the sidecar. Fix #607 is published in the official `:latest` image. The old version cannot install it itself. I apologise for this regression.

## ImageWatcher recovery (#713)

If ImageWatcher left Enhanced stopped, use the recovery procedure below from the Docker host, preserving all Compose files and environment options. Until the corrected version is installed, disable ImageWatcher auto-update for the Enhanced image. A failed-digest retry block belongs to the dedicated self-update mechanism: inspect its failure before a manual retry; do not delete its state files.

## Before running commands

Use the Docker host terminal, not a terminal inside Enhanced. Keep a recent data backup. Do not run `down -v`, pruning or data deletion. Only Enhanced will be briefly interrupted; do not recreate other services.

## Identify your installation

Replace `ENHANCED_CONTAINER` with the actual container name. These commands only read Compose metadata:

```bash
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.project"}}'
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.service"}}'
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}'
```

Preserve the project name, service, working directory and ALL listed Compose/override files, in order. Keep your usual `--env-file` options and profiles too. Do not publish configuration or secrets.

## Update a Compose installation

In the identified working directory, create a durable `recovery-image.yaml` containing the following. Replace `SERVICE` with the Enhanced service name, not its container name:

```yaml
services:
  SERVICE:
    image: ghcr.io/aerya/dockge-enhanced:latest
```

In EVERY command below, replace `PROJECT`, `BASE_COMPOSE` and `SERVICE`. Between the base file and `recovery-image.yaml`, add a `-f` for EVERY existing override, in its original order. The recovery file must be last: it overrides only the image, even if an old override pins a digest. Stop if a file is missing or you cannot identify the correct files.

```bash
docker compose -p PROJECT -f BASE_COMPOSE -f recovery-image.yaml config --images
```

Check that the image list contains `ghcr.io/aerya/dockge-enhanced:latest`. Then:

```bash
docker compose -p PROJECT -f BASE_COMPOSE -f recovery-image.yaml pull SERVICE
docker compose -p PROJECT -f BASE_COMPOSE -f recovery-image.yaml up -d --no-deps SERVICE
```

Do not delete `recovery-image.yaml` afterwards: Docker records its path in Compose metadata and future operations may read it. Preserve existing overrides; never remove them blindly. After checking the interface and health, future updates will use the corrected mechanism.

## Other installations and support

Without Compose metadata (for example an Unraid template or another management tool), update through the original tool using the official `:latest` image, retaining all settings, ports, networks and mounts. Do not apply these Compose commands to a non-Compose installation. If needed, open an issue with the error and installation method, without secrets. Custom images must include #607; they are not automatically covered by this alert’s targeting.


## Synology compatibility mode

**Startup timeout** — The sidecar waits up to 15 minutes in Synology compatibility mode and 3 minutes otherwise. A fixed value of 1 to 30 minutes takes precedence across mode changes. Time for Dockge-Enhanced to start and remain ready for 15 seconds after an update. The same limit applies to rollback.

Uses json-file with rotation (3 files of 10 MB) for Dockge-Enhanced and its updater on subsequent updates and recoveries. Independent of monitoring low-power mode. Does not change the Docker daemon or other stacks.

The current driver does not change immediately: the container must be recreated. Its first stop still uses the old driver and may require manual recovery if Docker is already stuck. Disabling this option leaves the current container unchanged; the next update uses the original Compose logging configuration. Logs remain accessible in Dockge; their display in Container Manager may differ.

Updater Docker calls have deadlines, including inspections and API recovery. This protection cannot unlock an already frozen daemon or protect against other containers still using db. The setting is off by default; enabling it also replaces any custom Dockge logging driver on the next recreation.

[Docker: json-file](https://docs.docker.com/engine/logging/drivers/json-file/)
