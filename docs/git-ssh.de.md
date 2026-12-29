[English](git-ssh.md) · [Français](git-ssh.fr.md) · [Deutsch](git-ssh.de.md) · [Español](git-ssh.es.md) · [简体中文](git-ssh.zh-CN.md) · [Русский](git-ssh.ru.md)

# Ein SSH-Schlüssel pro Git-Repository

Richten Sie diese Option auf der Instanz ein, die den Stack verwaltet. Sie gilt für `pull` und `push` im Git-Bereich und für `pull` bei lokalen Build-Repositories. Der Klon und der Tracking-Branch müssen bereits vorhanden sein. Das Arbeitsverzeichnis muss sauber sein.

**Verwenden Sie diese Einbindung nur mit vertrauenswürdigen Hosts und Repositories.** Docker-Administratoren können auf die Schlüssel zugreifen. Bewahren Sie sie außerhalb von Stacks, Build-Kontexten und deren Sicherungen auf. Binden Sie niemals Ihr persönliches Verzeichnis `~/.ssh` ein.

## Schlüssel erstellen und Server prüfen

Erstellen Sie auf dem Host für jedes Repository einen eigenen Deploy-Schlüssel. Wählen Sie einen freien Namen und einen Eigentümer, der Dockge Lesezugriff ermöglicht. Die Übertragung erfolgt ohne SSH-Agent und ohne Abfrage einer Passphrase.

```sh
install -d -m 700 /etc/dockge/git-ssh
ssh-keygen -t ed25519 -N "" -f /etc/dockge/git-ssh/wiki.key -C dockge-wiki
chmod 600 /etc/dockge/git-ssh/wiki.key
```

Hinterlegen Sie beim Git-Anbieter für dieses Repository nur `wiki.key.pub`. Beschränken Sie den Zugriff auf Lesen, sofern Sie kein `push` benötigen. Lassen Sie sich vom Git-Administrator den OpenSSH-Eintrag für `git.example.org` geben und speichern Sie ihn in `wiki.known_hosts`. Prüfen Sie vor der Übertragung den Hostnamen und vergleichen Sie den Fingerabdruck über einen unabhängigen Kanal.

```sh
ssh-keygen -F git.example.org -f /etc/dockge/git-ssh/wiki.known_hosts
ssh-keygen -lf /etc/dockge/git-ssh/wiki.known_hosts
```

## Klon zuordnen und Verzeichnis einbinden

Erstellen Sie `/etc/dockge/git-ssh/repositories.json` (maximal 256 KiB). Geben Sie das tatsächliche Git-Stammverzeichnis im Container an, auch wenn der Stack in einem Unterverzeichnis liegt. Ein separater Build-Klon benötigt sein eigenes Stammverzeichnis. Für `identity` sind 1 bis 64 ASCII-Buchstaben, Ziffern, Bindestriche oder Unterstriche zulässig.

```json
{
  "/opt/stacks/wiki": {
    "identity": "wiki",
    "remote": "git@git.example.org:team/wiki.git"
  }
}
```

Ergänzen Sie die vorhandenen Volumes von Dockge und erstellen Sie den Container neu. Verwenden Sie reguläre Dateien ohne symbolische Links. Für einen abweichenden internen Pfad setzen Sie `DOCKGE_GIT_SSH_DIR` auf den absoluten Einhängepfad.

```yaml
services:
  dockge:
    volumes:
      - /etc/dockge/git-ssh:/run/dockge-git-ssh:ro
```

Testen Sie `pull` mit einem bereits aktuellen Branch. Das tatsächliche SSH-Ziel muss nach allen Git-Umschreibungen mit `remote` übereinstimmen, auch bei `push`. Verwenden Sie für einen anderen Port etwa `ssh://git@git.example.org:2222/team/wiki.git` und `[git.example.org]:2222` in der Hostdatei. Unbekannte oder geänderte Hostschlüssel blockieren die Übertragung. Prüfen Sie den neuen Fingerabdruck, bevor Sie den Eintrag ersetzen.

Bei zugeordneten Übertragungen sind Git-Hooks deaktiviert und Git LFS wird nicht unterstützt. Fehlen sowohl die Standardeinbindung als auch die Variable oder fehlt ein Stammverzeichnis im gültigen Manifest, verhält sich Git wie bisher. Ein ausdrücklich konfigurierter, aber fehlender Pfad oder ein unlesbares Manifest blockiert Übertragungen.

Das Git-Panel lehnt HTTP-Zugangsdaten, Passwörter, Abfrageparameter und Fragmente in URLs ab. Bei vorhandenen Remotes blendet es Abfragen und Fragmente aus, ohne die Konfiguration zu ändern. Verwenden Sie für IPv6 `ssh://git@[2001:db8::1]:2222/team/wiki.git`.
