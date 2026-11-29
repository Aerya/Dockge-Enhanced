# Manuelle Update-Workflows

[English](update-workflows.md) · [Français](update-workflows.fr.md) · [Deutsch](update-workflows.de.md) · [Español](update-workflows.es.md) · [简体中文](update-workflows.zh-CN.md)

Administratoren können die Compose-Erweiterung `x-dockge-update` auf oberster Ebene ergänzen. **Update** und **Pull & Recreate** führen dann einen geordneten Workflow aus; ohne Erweiterung bleibt das bisherige Verhalten. Offizielle Images bleiben nutzbar: Hook-Skripte werden schreibgeschützt eingebunden, ohne Docker-Socket im Anwendungscontainer.

## Konfiguration und Ausführung

Das Skript ausführbar machen (`chmod 755 update-workflow-nextcloud.sh`) und zusätzlich in **app** unter `/docker-entrypoint-hooks.d/before-starting/90-dockge-maintenance.sh:ro` einbinden. Ohne Argument setzt es den workflow-eigenen Wartungsmodus nach der Image-Migration und vor PHP-FPM erneut. Beide Mounts vor Aktivierung bereitstellen; die offiziellen Entrypoint-Hooks werden genutzt, der Entrypoint bleibt erhalten.

Das [Nextcloud-Beispiel](../extra/examples/update-workflow-nextcloud.yaml) in die bestehende Compose-Datei übernehmen. Das [Skript](../extra/examples/update-workflow-nextcloud.sh) in **app** als `./update-workflow-nextcloud.sh:/opt/dockge/update-workflow.sh:ro` einbinden und diese Einbindung vor der Aktivierung bereitstellen. Speicherpfade, Zugangsdaten, Definitionen und Tags erhalten. Der cron-Test prüft nur den laufenden Prozess; bei Bedarf ergänzen.

Version `1` verlangt geordnete `services` und je einen `readiness`-Hook. `stop` benennt Worker aus dieser Gruppe; `before`, `after`, `failure` sind optionale Listen. Hooks enthalten `service`, `command` als argv-Array sowie optional `user`, `workingDir`, `timeoutSeconds` (Standard 60, Bereich 1–600). Höchstens acht Dienste und sechzehn Hooks je Phase. Für Shell-Befehle explizit `sh -ec` verwenden. Readiness-Prüfungen müssen wiederholbar und nur lesend sein; ihr Zeitlimit ist das Abfragebudget mit maximal zehn Sekunden pro Aufruf und möglichem Inspektions-/Client-Overhead.

Der Workflow prüft laufende Container einzelner Replikate mit Images, lädt Images und schützt die Wiederherstellung, führt `before` aus, stoppt Worker und erstellt Dienste nacheinander mit `--no-deps` neu. Nach jedem Dienst wird die Bereitschaft geprüft. Gemeinsame Image-Referenzen werden einmal aufgelöst und in einem temporären Override über unveränderliche IDs fixiert. Nicht ausgewählte Datenbanken/Proxys bleiben bestehen. Namespace-Abhängige müssen zur Gruppe gehören. `timeout` im Container ist Voraussetzung, damit der eigentliche Befehl beendet wird; Hooks dürfen sich nicht abkoppeln oder unbegrenzte Arbeit delegieren.

`after` läuft erst nach erfolgreichen Bereitschaftsprüfungen. Bei Fehlern entfallen Erfolgs-Hooks; `failure` wird versucht, wenn `before` begonnen hat. Kein implizites Aufheben des Wartungsmodus, Worker-Neustart oder Datenbank-Rollback. Fortschritt/Audit enthalten Phase und Status, nicht Befehle oder Ausgaben. `DOCKGE_UPDATE_ID` identifiziert den Vorgang. Keine Geheimnisse in Argumenten oder Protokollen ablegen.

## Umfang und Wiederherstellung

Zunächst nur manuelles Stack-Update auf der ausführenden Instanz; verknüpfte Agents ebenfalls aktualisieren. Dienst-Updates, ImageWatcher einschließlich manueller Image-Updates und API/Webhook-Updates lehnen konfigurierte Workflows ab; Überwachung bleibt aktiv. Start, Stop, Restart, Recreate, geplante Lebenszyklusaktionen und direkte Docker-Befehle behalten ihre Bedeutung und führen keine Hooks aus. Kollidierende Zeitpläne/Auto-Heal deaktivieren und externe Backup-Skripte koordinieren. Bestehende interne Stack-/Docker-Reservierungen bleiben erhalten; keine automatische externe Host-Sperre oder Datenbanksicherung.

Nur Administratoren sollten Hooks bearbeiten. Ein delegiertes Update-Recht für den gesamten Stack autorisiert dessen konfigurierten Workflow einschließlich anderer Dienst-Hooks; einzelne Dienstrechte umgehen ihn nicht. Das Nextcloud-Beispiel verweigert einen bestehenden Wartungsmodus und vermerkt den Eigentümer. Der Image-Entrypoint übernimmt unterstützte Upgrades; vorher Kompatibilität und Backups prüfen.

Der letzte Vorgang liegt mit Modus 0600 unter `/app/data/update-workflows/<SHA256-des-absoluten-Stack-Pfads>.json`. Fehlgeschlagene/unfertige Journale sperren Wiederholungen; `running` bedeutet nach Neustart unterbrochen. Container, Logs, Backups, Phase und Nextcloud-Marker `config/.dockge-update-owner` prüfen. Erst nach bewusster Wiederherstellung das zugehörige Journal und den Marker entfernen. Niemals beim Start automatisch löschen oder den Wartungsmodus aufheben. Abgeschlossene Journale werden ersetzt und sammeln sich nicht an. Vollständige Wiederherstellung testen; Image-Aufbewahrung ist keine Datenwiederherstellung.
