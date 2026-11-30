# Apprise-Kanäle und Diagnosemeldungen

[English](apprise-notifications.md) · [Français](apprise-notifications.fr.md) · [Deutsch](apprise-notifications.de.md) · [Español](apprise-notifications.es.md) · [简体中文](apprise-notifications.zh-CN.md)

Apprise sendet nur, wenn die gemeinsame Server-URL und mindestens eine Ziel-URL des jeweiligen Kanals konfiguriert sind. Leere Listen oder reine Leerzeichen deaktivieren den Versand ohne leere `/notify/`-Anfrage. Backup-Empfänger sind von Image- und Trivy-Empfängern getrennt.

Speichern Sie unter Benachrichtigungen die gemeinsame Server-URL und anschließend die Ziel-URLs im Bereich Backups. Testen Sie danach diesen Bereich. Der allgemeine Test verwendet die erste nicht leere Liste (Images, Trivy, dann Backups) und kann erfolgreich sein, obwohl Backup-Benachrichtigungen deaktiviert sind. Ein Test speichert bearbeitete Werte nicht. Konfigurieren Sie jede verbundene Instanz separat.

Backups lesen die gespeicherten Kanal-URLs aus dem Datenverzeichnis der Instanz. Der Notifier nutzt zustandslosen Apprise-Versand mit expliziten URLs, keine serverseitigen Standardziele. Serverdiagnosen sind unabhängig von der Oberflächensprache auf Englisch. Bekannte Oberflächenfehler und Bereinigungsergebnisse folgen der gewählten Sprache; Pfade, Ressourcennamen und rohe Docker/Restic-Ausgaben bleiben unverändert. Benachrichtigungen behalten ihre konfigurierte Sprache. Apprise-Fehlerlogs zeigen den HTTP-Status, ohne Anbieterantworten mit möglichen Zugangsdaten auszugeben.
