# Stack-Update-Workflows

[English](update-workflows.md) · [Français](update-workflows.fr.md) · [Deutsch](update-workflows.de.md) · [Español](update-workflows.es.md) · [简体中文](update-workflows.zh-CN.md)

Administratoren können die Compose-Erweiterung `x-dockge-update` auf oberster Ebene ergänzen. **Update** und **Pull & Recreate** führen dann einen geordneten Workflow aus; ohne Erweiterung bleibt das bisherige Verhalten. Offizielle Images bleiben nutzbar: Hook-Skripte werden schreibgeschützt eingebunden, ohne Docker-Socket im Anwendungscontainer.

## Konfiguration und Ausführung

Das Skript ausführbar machen (`chmod 755 update-workflow-nextcloud.sh`) und zusätzlich in **app** unter `/docker-entrypoint-hooks.d/before-starting/90-dockge-maintenance.sh:ro` einbinden. Ohne Argument setzt es den workflow-eigenen Wartungsmodus nach der Image-Migration und vor PHP-FPM erneut. Beide Mounts vor Aktivierung bereitstellen; die offiziellen Entrypoint-Hooks werden genutzt, der Entrypoint bleibt erhalten.

Das [Nextcloud-Beispiel](../extra/examples/update-workflow-nextcloud.yaml) in die bestehende Compose-Datei übernehmen. Das [Skript](../extra/examples/update-workflow-nextcloud.sh) in **app** als `./update-workflow-nextcloud.sh:/opt/dockge/update-workflow.sh:ro` einbinden und diese Einbindung vor der Aktivierung bereitstellen. Speicherpfade, Zugangsdaten, Definitionen und Tags erhalten. Der cron-Test prüft nur den laufenden Prozess; bei Bedarf ergänzen.

Version `1` verlangt geordnete `services` und je einen `readiness`-Hook. `stop` benennt Worker aus dieser Gruppe; `before`, `after`, `failure` sind optionale Listen. Hooks enthalten `service`, `command` als argv-Array sowie optional `user`, `workingDir`, `timeoutSeconds` (Standard 60, Bereich 1–600). Höchstens acht Dienste und sechzehn Hooks je Phase. Für Shell-Befehle explizit `sh -ec` verwenden. Readiness-Prüfungen müssen wiederholbar und nur lesend sein; ihr Zeitlimit ist das Abfragebudget mit maximal zehn Sekunden pro Aufruf und möglichem Inspektions-/Client-Overhead.

Der Workflow prüft laufende Container einzelner Replikate mit Images, lädt Images und schützt die Wiederherstellung, führt `before` aus, stoppt Worker und erstellt Dienste nacheinander mit `--no-deps` neu. Nach jedem Dienst wird die Bereitschaft geprüft. Gemeinsame Image-Referenzen werden einmal aufgelöst und in einem temporären Override über unveränderliche IDs fixiert. Nicht ausgewählte Datenbanken/Proxys bleiben bestehen. Namespace-Abhängige müssen zur Gruppe gehören. `timeout` im Container ist Voraussetzung, damit der eigentliche Befehl beendet wird; Hooks dürfen sich nicht abkoppeln oder unbegrenzte Arbeit delegieren.

`after` läuft erst nach erfolgreichen Bereitschaftsprüfungen. Bei Fehlern entfallen Erfolgs-Hooks; `failure` wird versucht, wenn `before` begonnen hat. Kein implizites Aufheben des Wartungsmodus, Worker-Neustart oder Datenbank-Rollback. Fortschritt/Audit enthalten Phase und Status, nicht Befehle oder Ausgaben. `DOCKGE_UPDATE_ID` identifiziert den Vorgang. Keine Geheimnisse in Argumenten oder Protokollen ablegen.

## Umfang und Wiederherstellung

Stack-**Update** führt den Workflow auf der ausführenden Instanz aus. Automatischer ImageWatcher-Aufruf erfordert `automatic: true`; ohne Feld oder mit `false` bleibt die manuelle Sperre erhalten. Einzelservice-, manuelle ImageWatcher- und API/Webhook-Updates bleiben gesperrt. Start, Stop, Restart, Recreate, geplante Lebenszyklusaktionen und direkte Docker-Befehle behalten ihre Bedeutung ohne Hooks. Verknüpfte Agents ebenfalls aktualisieren. Konfliktierende Zeitpläne/Auto-Heal abschalten und externe Backups koordinieren; kein impliziter Host-Lock oder Datenbank-Dump.

Nur Administratoren sollten Hooks bearbeiten. Ein delegiertes Update-Recht für den gesamten Stack autorisiert dessen konfigurierten Workflow einschließlich anderer Dienst-Hooks; einzelne Dienstrechte umgehen ihn nicht. Das Nextcloud-Beispiel verweigert einen bestehenden Wartungsmodus und vermerkt den Eigentümer. Der Image-Entrypoint übernimmt unterstützte Upgrades; vorher Kompatibilität und Backups prüfen.

Der letzte Vorgang liegt mit Modus 0600 unter `/app/data/update-workflows/<SHA256-des-absoluten-Stack-Pfads>.json`. Fehlgeschlagene/unfertige Journale sperren Wiederholungen; `running` bedeutet nach Neustart unterbrochen. Container, Logs, Backups, Phase und Nextcloud-Marker `config/.dockge-update-owner` prüfen. Erst nach bewusster Wiederherstellung das zugehörige Journal und den Marker entfernen. Niemals beim Start automatisch löschen oder den Wartungsmodus aufheben. Abgeschlossene Journale werden ersetzt und sammeln sich nicht an. Vollständige Wiederherstellung testen; Image-Aufbewahrung ist keine Datenwiederherstellung.

## Automatische Updates und externe Koordination

`automatic: true` in die bestehende vollständige `x-dockge-update`-Definition aufnehmen und unter **Images** die Image-Richtlinien einstellen, etwa Scheduled um `03:00` in der Instanz-Zeitzone. Eine gespeicherte Uhrzeit macht Immediate nicht zu Scheduled. Unabhängig von der Anwendung nutzt die Automatik dieselben Hooks, Reihenfolge, Prüfungen, Image-Aufbewahrung, Stack-Sperre und Docker-Reservierung wie manuelles Update.

Fällige Images einer Stack werden zusammen ausgeführt. Off, Ignored, pausierte, per Digest übersprungene oder erst später fällige Images werden nicht aktualisiert: ihre Workflow-Dienste bleiben auf die tatsächlich laufenden Image-IDs fixiert, auch wenn der lokale Tag bereits verschoben wurde. **Alle Dienste in `services` werden dennoch der Reihe nach neu erstellt**; Dienste außerhalb bleiben unberührt. Alle Dienste eines ausgewählten Images und alle Namespace-Abhängigen müssen enthalten sein; gemeinsame Referenzen werden einmal aufgelöst. Stacks ohne Erweiterung behalten ihr Verhalten. Kein neuer Einzelservice-/manueller ImageWatcher-/API-/Webhook-Umgehungsweg.

Die optionale Liste `preflight` verwendet das argv/user/workingDir/timeout-Format von `before`. Prüfungen müssen schreibgeschützt, wiederholbar und zweimal sicher ausführbar sein: vor dem Pull und unmittelbar vor `before`. Exit `75` meldet einen belegten externen Vorgang: keine Wartungs-/Neuerstellungs-/Fehler-Hooks und kein fehlerhaftes Journal. Andere Fehler brechen mit bereinigter Ausgabe ab. Durch Prüfung oder Sperre verschobene geplante Aufgaben bleiben fällig und werden in späteren Minuten, auch nach Neustart, erneut versucht. Echte Workflow-Fehler/Unterbrechungen verlangen weiterhin bewusste Wiederherstellung.

Eine Probe allein **ist kein Mutex**: ein Backup könnte danach starten. Anwendungsspezifischer Before-Hook und Backup müssen über eine gemeinsame Sperre oder ein Besitzprotokoll auch Container-Ersetzungen koordinieren. Nur benötigte Sperr-/Statusdateien einbinden; keine Host-Shell und kein Anwendungs-Docker-Socket. Native Backups/Wiederherstellungen verschieben automatische Workflows ebenfalls. Auch Backup um 02:00 und Update um 03:00 brauchen diese Koordination.

Sofortige Verschiebungen warten auf die nächste aktivierte gezielte Prüfung (standardmäßig fünf Minuten) oder den Gesamtscan. Bei deaktivierten gezielten Prüfungen kann es bis zum Gesamtscan dauern; sofortige Verschiebungen werden nicht als persistente Minutenaufträge gespeichert.

Native Backups/Wiederherstellungen und Workflows verwenden während des gesamten Vorgangs eine gemeinsame synchrone Zulassung, auch nach der letzten Prüfung. Dies gilt im laufenden Backend-Prozess; externe Skripte und andere Instanzen benötigen ein eigenes gemeinsames Besitzprotokoll. Bei automatischen Workflows wird Portabase-Schutz nach Journal-/Preflight-Zulassung vorbereitet; spätere Richtlinien- oder externe Preflight-Verschiebungen können beim nächsten Versuch ein neues Portabase-Backup erfordern.
