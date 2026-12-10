[English](portabase.md) · [Français](portabase.fr.md) · [Deutsch](portabase.de.md) · [Español](portabase.es.md) · [简体中文](portabase.zh-CN.md)

# Portabase

Unter Sicherungen eine vorhandene [Portabase](https://github.com/Portabase/portabase)-Installation mit HTTP(S)-Ursprung und API-Schlüssel verbinden. API v1 mit `x-api-key`, anhand des Upstream-Commits `02e248815e2582ee71c9fc1c0da7e14d9b9442f0` geprüft. Standardmäßig deaktiviert; die Verbindung allein installiert keine Dienste. Die geführte Installation wird unten beschrieben.

1. In Portabase `API_ENABLED=true` aktivieren und Portabase neu starten, bevor ein Standard-API-Schlüssel (`sk_`) für die Integration erstellt wird. Datenbanken, Agenten, Speicher und Aufbewahrung in Portabase konfigurieren. Schlüsselrechte begrenzen; HTTPS in nicht vertrauenswürdigen Netzen verwenden.
2. Verbindung speichern. Der Schlüssel bleibt serverseitig in `portabase-settings.json` (0600). Leer behält ihn nur bei gleicher URL; eine andere URL verlangt einen neuen Schlüssel. Keine Verschlüsselung der Datei im Ruhezustand: Dockge-Daten und Sicherungen schützen.
3. Datenbanken aktualisieren und ausdrücklich lokalen Stacks zuordnen. Mehrere Datenbanken je Stack möglich. Nur Administratoren; jede Dockge-Instanz separat konfigurieren.
4. Optional vor Updates sichern. Jede zugeordnete Datenbank erhält eine neue Sicherung; Dockge verfolgt deren genaue ID. Nur `success` erlaubt das Update. Gesamtwartezeit 30–3600 Sekunden für alle Datenbanken. Fehler, unerwartete Antworten, konkurrierende Sicherungen oder Zugriffsausfall blockieren. Ein abgelaufener POST wird nicht automatisch wiederholt; zuvor Portabase prüfen.

Geschützt sind Stack-/Service-Updates und Pull & Recreate, ImageWatcher sowie Automatisierung/API/Webhooks. Keine Ersetzung der Dockge-Selbstupdate-Wiederherstellung, kein Schutz expliziter Start-/Stop-/Neustart-/Recreate-Aktionen und kein Backup vor Image-Rollback. Entfernen der Zuordnung oder Abwählen des Schutzes entfernt die Schutzpflicht. Deaktivierte Verbindung mit geschützten Zuordnungen blockiert weiter. Externe Portabase-Zeitpläne bleiben unabhängig; keine anwendungsübergreifende Wartungssperre. Andere Stacks können weiterhin auf eine gemeinsam verwendete Datenbank schreiben.

Die Tabelle zeigt den neuesten Status und letzten Erfolg innerhalb der letzten 50 Sicherungen. Explizit aktualisieren; Warteschlange bedeutet keinen Erfolg. Unbekannter Verlauf gilt nicht als Schutz. Direkte Links verwenden die Projektroute, sonst das Dashboard. Gegebenenfalls die passende Portabase-Organisation wählen. Wiederherstellung erfolgt in Portabase. Die referenzierte Version unterstützt keine Redis-/Valkey-Wiederherstellung.

Eine erfolgreiche Datenbanksicherung ist weder ein vollständiger Anwendungssnapshot noch ein Wiederherstellungstest. Restic/Zerobyte für andere Dateien behalten und Wiederherstellungen vor Schema-Rollbacks separat testen. Kein Abdeckungsnachweis im Dockge-Volume-Bericht und keine automatische Datenbankwiederherstellung bei Updatefehlern.

API: `GET /api/v1/databases`, `GET/POST /api/v1/databases/{id}/backup`, `GET /api/v1/databases/{id}/backup/{backupId}`. Keine Weiterleitungen; Zeitlimits, maximal 2 MiB Antwort, nur Zusammenfassungsfelder im Browser. Keine Geheimnisse oder entfernten Fehlertexte in Antworten/Logs. Konfigurationsänderungen und manuelle Sicherungsanforderungen werden auditiert.

## Optionales Portabase und geführte Installation

Portabase übernimmt die Darstellung von Zerobyte: Datenbanksymbol, Überschrift, Abstände und Schalter "Aktivieren" rechts. Deaktivierte Einstellungen bleiben verborgen. Das Öffnen speichert oder aktiviert keine unvollständige Verbindung; Speichern aktiviert sie, während das Deaktivieren einer bestehenden Verbindung sofort gespeichert wird.

"Neuen Portabase-Server installieren" bereitet Portabase mit PostgreSQL 17 und zufälligen Geheimnissen im Compose-Editor vor; Port und Stack-Namen vor der Bereitstellung prüfen. Konto, API-Schlüssel, Agenten und Ziele bleiben in Portabase zu konfigurieren. .env und beide persistenten Volumes schützen. Bestehende Server werden nicht automatisch verändert.

[Docker Compose](https://portabase.io/docs/installation/docker)
