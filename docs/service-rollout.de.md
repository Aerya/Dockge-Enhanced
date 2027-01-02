# Updates ohne Dienstunterbrechung

[English](service-rollout.md) · [Français](service-rollout.fr.md) · [Deutsch](service-rollout.de.md) · [Español](service-rollout.es.md) · [简体中文](service-rollout.zh-CN.md)

Standardmäßig deaktiviert. Enhanced startet den neuen Container, bevor der alte beendet wird: Zwei Exemplare derselben Anwendung laufen vorübergehend gleichzeitig, nicht zwei Enhanced-Instanzen. Dabei dürfen keine Datenkonflikte, doppelten Aufgaben oder inkompatiblen Datenbankmigrationen entstehen. Enhanced kann das nicht automatisch feststellen: Ein Healthcheck prüft die Erreichbarkeit des Containers, nicht die Sicherheit dieses Parallelbetriebs.

Wenn Sie nicht den kompatiblen Traefik-Modus verwenden, bereiten Sie ein Relay vor: einen kleinen Zwischencontainer, der die Zugangsadresse beibehält und Verbindungen zur richtigen Version leitet. Der Assistent ändert nur den Entwurf und verschiebt veröffentlichten Port sowie Traefik/PlugNPiN-Labels zum Relay. Prüfen und ausdrücklich bereitstellen. Ein Proxy mit Host-IP und diesem Port kann sein Ziel behalten; verwendet er den Anwendungsdienstnamen, muss das Ziel auf den Relay-Namen geändert werden. Enhanced konfiguriert Ihren Proxy nicht automatisch um. Verbindungen kommen von der Relay-Adresse; keine Verwaltungs-API wird bereitgestellt.

Prüfen Sie diese Kompatibilität vor dem Aktivieren. Die Anzahl der Anwendungscontainer verdoppelt sich vorübergehend. Ausreichend CPU/RAM einplanen. Feste Containernamen und beschreibbare Mounts werden abgelehnt. Das Relay ergänzt einen Container und ein Konfigurationsvolume. Bei der Erstinstallation wird der Zugangsport verschoben. Dabei kann es zu einer Unterbrechung kommen. Danach Aktualisieren verwenden. Recreate, Neustarts und Rollback garantieren keine offenen Verbindungen. Nur TCP, kein UDP/QUIC. Keine allgemeine Garantie für unterbrechungsfreien Betrieb.

## Einrichtung

Nutzen Sie natives Traefik, wenn Docker-Erkennung und Verbindungsabbau bereits passen. Andernfalls im Diensteditor den **internen TCP-Port** eingeben und **Optionales Relay vorbereiten** wählen. Vor Speichern und Bereitstellen den Entwurf prüfen: veröffentlichter Port und Traefik/PlugNPiN-Labels wechseln auf einen separaten Relay-Dienst. Die erste Bereitstellung kann unterbrechen. Ein Proxy-Ziel mit Host-IP und veröffentlichtem Port bleibt erhalten; ein Ziel mit dem Anwendungsdienstnamen muss ausdrücklich auf den Relay-Namen geändert werden.

Das Relay verwendet Nginx stream ohne TLS-Terminierung oder Verwaltungs-API. HTTP, TLS und WebSocket können über TCP laufen; UDP/QUIC wird nicht unterstützt. Keine NPM-, Caddy- oder HAProxy-API-Zugangsdaten erforderlich. Protokollkompatibilität bedeutet keine Zertifizierung jeder Produktversion. Die native Integration unterstützt derzeit Traefik. Das Relay erhält ein persistentes Konfigurationsvolume und ein eigenes Netzwerk/Alias; während der Nutzung nicht löschen. Die Konfiguration zusammen mit der Stack sichern.

## Isolierte Gesundheitsvorschau

Ein bis vier Dienste, Image oder striktes Compose. Kein Netzwerk, veröffentlichte Ports, gemeinsame Mounts, externe Ressourcen, Builds oder Privilegien. Schreibgeschütztes Root-Dateisystem, begrenzte CPU/RAM, private temporäre Daten. Bis zu 60 s Gesundheitsprüfung nach Start, dann Entfernung. Wiederherstellung bereinigt Reste nach Neustart. Keine Browserumgebung und kein Datenbank- oder Migrationstest. Fehlende Images können heruntergeladen werden. Image-Cache bleibt erhalten.

## Canary-Modus

Canary setzt ein vorhandenes verwaltetes TCP-Relay, gesunde Replikate und die ausdrückliche Bestätigung voraus, dass keine Migration erforderlich ist. Alle beschreibbaren Mounts werden abgelehnt, auch private. Das Relay leitet 10 %, 25 %, 50 % und schließlich 100 % der neuen Verbindungen zur neuen Version. Der Anteil der Anfragen kann abweichen. Ein unterbrechungsfreier Betrieb ist nicht garantiert. Die Integrität wird je Stufe mindestens 30 Sekunden lang alle 2 Sekunden geprüft. Die manuelle Freigabe läuft nach 30 Minuten je Stufe ab. Bei Fehler oder Neustart vor der Freigabe kann die Wiederherstellung über das Journal nur dann zur alten Route zurückkehren, wenn alle bisherigen Replikate vorhanden, aktiv, nicht pausiert und gesund sind. Andernfalls können beide Versionen weiterhin Verbindungen erhalten, bis die Wiederherstellung manuell erfolgt.

## Wiederherstellung und Grenzen

Healthchecks und zusätzliche CPU/RAM-Kapazität sind erforderlich. Feste Containernamen, beschreibbare Mounts und Namespace-Verbraucher bleiben inkompatibel. Der Assistent lehnt mehrdeutige Portvariablen/-bereiche, profiles und extends ab. Vorhandene CPU/RAM-Limits bleiben erhalten. Verbindungen sehen die Relay-IP. Anwendungen mit Bedarf an der ursprünglichen Client-IP benötigen eine separat geprüfte Trusted-Proxy-Konfiguration.

Bei Anwendungsupdates wird das Relay nicht neu erstellt. Neue Verbindungen wechseln nur zu gesunden Ersatzcontainern. Verbindungen über die Wartezeit im Vordergrund hinaus bleiben offen; alte Container werden automatisch entfernt, sobald ihre Worker-Generationen beendet sind. Lange Verbindungen allein schalten neue Anfragen nicht auf die alte Version zurück. Relay-Neustart, Recreate und expliziter Rollback bleiben unterbrechend.

Beide Seiten verknüpfter Instanzen aktualisieren. Eingeschränkte Konten brauchen Update-Rechte für Anwendung **und Relay**. Öffnen des Editors ändert nichts; Vorbereiten ändert nur den Entwurf. Das Deaktivieren von Updates ohne Dienstunterbrechung entfernt weder Relay noch Portmigration. Diese Rückmigration ausdrücklich prüfen. Keine produktive Proxy-Konfiguration wird automatisch verändert.

Updates ohne Dienstunterbrechung ergänzen weder Compose-Override noch temporäres Label; ein unverändertes Deploy behält den Container. Das Journal wird vor Docker-Mutationen atomar gespeichert. Nach Unterbrechung werden nicht festgeschriebene Transaktionen abgebrochen; festgeschriebene Vorgänge setzen nur die Entfernung gespeicherter alter IDs fort. Identität und Gesundheit werden erneut geprüft; bei fehlerhaftem Ersatz kann der Verkehr zur gespeicherten gesunden Vorgängergeneration zurückkehren. Gleichzeitige Stack-Mutationen sind gesperrt, passiver Verbindungsabbau gibt aber die globale Updatesperre frei. Absichtlich entwässerte Replikate lösen keine automatische Reparatur aus. Das Journal gehört in persistente Enhanced-Daten und Backups; nicht zum Entsperren löschen. Geänderte Identitäten oder ungesunde verbleibende Replikate stoppen Löschungen und zeigen eine Warnung. Der Verlauf vermerkt den zum Anwendungszeitpunkt aufgeschobenen Abbau; der Dienst zeigt den aktuellen Zustand. Beim Relay-Start ersetzt die validierte Compose-Startkonfiguration eine ungültige gespeicherte Route; gültige Routen bleiben erhalten.

[Wowu/docker-rollout](https://github.com/Wowu/docker-rollout) · [Dockge #170](https://github.com/louislam/dockge/pull/170) · [Nginx](https://nginx.org/en/docs/control.html)
