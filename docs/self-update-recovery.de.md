# Blockierte Selbstaktualisierung wiederherstellen

[en](self-update-recovery.md) · [fr](self-update-recovery.fr.md) · [de](self-update-recovery.de.md) · [es](self-update-recovery.es.md) · [zh-CN](self-update-recovery.zh-CN.md)

Die ursprüngliche Anleitung betrifft „Duplicate mount point“ beim Start des Sidecars. Die Korrektur #607 ist im offiziellen Image `:latest` veröffentlicht. Die alte Version kann sie nicht selbst installieren. Ich entschuldige mich für diese Regression.

## Wiederherstellung nach ImageWatcher (#713)

Wenn ImageWatcher Enhanced gestoppt zurückgelassen hat, führen Sie die folgende Wiederherstellung auf dem Docker-Host aus und behalten Sie alle Compose-Dateien und Umgebungsoptionen bei. Deaktivieren Sie bis zur Installation der korrigierten Version das automatische ImageWatcher-Update für das Enhanced-Image. Die Digest-Wiederholungssperre gehört zum eigenen Selbstupdate: Prüfen Sie den Fehler vor einem manuellen Neuversuch; löschen Sie keine Statusdateien.

## Vor den Befehlen

Verwenden Sie das Terminal des Docker-Hosts, nicht ein Terminal innerhalb von Enhanced. Bewahren Sie eine aktuelle Datensicherung auf. Kein `down -v`, keine Bereinigung und keine Datenlöschung. Nur Enhanced wird kurz unterbrochen; erstellen Sie andere Dienste nicht neu.

## Installation identifizieren

Ersetzen Sie `ENHANCED_CONTAINER` durch den tatsächlichen Containernamen. Diese Befehle lesen nur Compose-Metadaten:

```bash
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.project"}}'
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.service"}}'
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'
docker inspect ENHANCED_CONTAINER --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}'
```

Behalten Sie Projektname, Dienst, Arbeitsverzeichnis und ALLE angegebenen Compose-/Override-Dateien in ihrer Reihenfolge bei. Behalten Sie auch Ihre üblichen `--env-file`-Optionen und Profile. Veröffentlichen Sie weder Konfiguration noch Geheimnisse.

## Compose-Installation aktualisieren

Erstellen Sie im ermittelten Arbeitsverzeichnis die dauerhafte Datei `recovery-image.yaml` mit folgendem Inhalt. Ersetzen Sie `SERVICE` durch den Enhanced-Dienstnamen, nicht den Containernamen:

```yaml
services:
  SERVICE:
    image: ghcr.io/aerya/dockge-enhanced:latest
```

Ersetzen Sie in JEDEM Befehl `PROJECT`, `BASE_COMPOSE` und `SERVICE`. Fügen Sie zwischen Basisdatei und `recovery-image.yaml` für JEDES vorhandene Override ein `-f` in der ursprünglichen Reihenfolge ein. Die Wiederherstellungsdatei muss zuletzt stehen: Sie ersetzt nur das Image, auch wenn ein altes Override einen Digest festlegt. Fahren Sie nicht fort, wenn eine Datei fehlt oder unklar ist.

```bash
docker compose -p PROJECT -f BASE_COMPOSE -f recovery-image.yaml config --images
```

Prüfen Sie, dass die Imageliste `ghcr.io/aerya/dockge-enhanced:latest` enthält. Danach:

```bash
docker compose -p PROJECT -f BASE_COMPOSE -f recovery-image.yaml pull SERVICE
docker compose -p PROJECT -f BASE_COMPOSE -f recovery-image.yaml up -d --no-deps SERVICE
```

Löschen Sie `recovery-image.yaml` anschließend nicht: Docker speichert den Pfad in den Compose-Metadaten; spätere Vorgänge können die Datei lesen. Behalten Sie bestehende Overrides und löschen Sie nichts ungeprüft. Nach Prüfung der Oberfläche und des Zustands verwenden künftige Aktualisierungen den korrigierten Mechanismus.

## Andere Installationen und Hilfe

Ohne Compose-Metadaten (etwa Unraid-Template oder anderes Verwaltungswerkzeug) aktualisieren Sie mit dem ursprünglichen Werkzeug auf das offizielle Image `:latest`. Behalten Sie alle Einstellungen, Ports, Netzwerke und Einbindungen. Wenden Sie diese Compose-Befehle nicht auf andere Installationsarten an. Erstellen Sie bei Bedarf ein Issue mit Fehler und Installationsart, ohne Geheimnisse. Eigene Images müssen #607 enthalten; die Zielauswahl dieser Meldung erfasst sie nicht automatisch.


## Synology-Kompatibilitätsmodus

**Zeitlimit für den Start** — Der Sidecar wartet im Synology-Kompatibilitätsmodus bis zu 15 Minuten, sonst 3 Minuten. Ein fester Wert von 1 bis 30 Minuten hat auch nach einem Moduswechsel Vorrang. Zeit für den Start von Dockge-Enhanced und 15 Sekunden stabile Betriebsbereitschaft nach dem Update. Beim Rollback gilt dasselbe Zeitlimit.

Verwendet json-file mit Rotation (3 Dateien mit je 10 MB) für Dockge-Enhanced und seinen Updater bei folgenden Updates und Wiederherstellungen. Unabhängig vom Energiesparmodus der Überwachung. Ändert weder den Docker-Daemon noch andere Stacks.

Der aktuelle Treiber ändert sich nicht sofort: Der Container muss neu erstellt werden. Beim ersten Stoppen wird noch der alte Treiber verwendet; bei blockiertem Docker kann eine manuelle Wiederherstellung nötig sein. Beim Deaktivieren bleibt der aktuelle Container unverändert; das nächste Update verwendet die Protokollkonfiguration der ursprünglichen Compose-Datei. Protokolle bleiben in Dockge verfügbar; die Anzeige in Container Manager kann abweichen.

Docker-Aufrufe des Updaters haben Zeitlimits, einschließlich Inspektionen und API-Wiederherstellung. Dies entsperrt keinen bereits blockierten Daemon und schützt nicht vor anderen Containern mit db. Standardmäßig deaktiviert; die Aktivierung ersetzt bei der nächsten Neuerstellung auch einen benutzerdefinierten Dockge-Protokolltreiber.

[Docker: json-file](https://docs.docker.com/engine/logging/drivers/json-file/)
