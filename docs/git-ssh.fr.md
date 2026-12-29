[English](git-ssh.md) · [Français](git-ssh.fr.md) · [Deutsch](git-ssh.de.md) · [Español](git-ssh.es.md) · [简体中文](git-ssh.zh-CN.md) · [Русский](git-ssh.ru.md)

# Une clé SSH par dépôt Git

Configurez cette option sur l’instance qui héberge la stack. Elle couvre les opérations `pull` et `push` du panneau Git et le `pull` des dépôts de build locaux. Le clone et sa branche de suivi doivent déjà exister. Travaillez sur un dépôt propre.

**Réservez ce montage aux hôtes et dépôts de confiance.** Un administrateur Docker peut accéder aux clés. Conservez-les hors des stacks, des contextes de build et de leurs sauvegardes. Ne montez jamais votre dossier personnel `~/.ssh`.

## Préparer une clé et vérifier le serveur

Sur l’hôte, créez une clé de déploiement distincte par dépôt. Utilisez un nom neuf et un propriétaire qui permet à Dockge de lire les fichiers. Le transfert est non interactif, sans agent SSH ni saisie de phrase secrète.

```sh
install -d -m 700 /etc/dockge/git-ssh
ssh-keygen -t ed25519 -N "" -f /etc/dockge/git-ssh/wiki.key -C dockge-wiki
chmod 600 /etc/dockge/git-ssh/wiki.key
```

Enregistrez uniquement `wiki.key.pub` sur la forge pour ce dépôt, en lecture seule sauf si vous avez besoin de `push`. Demandez à l’administrateur de la forge l’entrée OpenSSH pour `git.example.org` et placez-la dans `wiki.known_hosts`. Contrôlez le nom et comparez l’empreinte à celle obtenue par un canal indépendant avant tout transfert.

```sh
ssh-keygen -F git.example.org -f /etc/dockge/git-ssh/wiki.known_hosts
ssh-keygen -lf /etc/dockge/git-ssh/wiki.known_hosts
```

## Associer le clone et monter le dossier

Créez `/etc/dockge/git-ssh/repositories.json` (256 Kio maximum). Utilisez la racine Git réelle dans le conteneur, même si la stack est dans un sous-dossier. Pour un clone de build séparé, indiquez sa propre racine. Le champ `identity` accepte de 1 à 64 lettres ASCII, chiffres, tirets ou traits de soulignement.

```json
{
  "/opt/stacks/wiki": {
    "identity": "wiki",
    "remote": "git@git.example.org:team/wiki.git"
  }
}
```

Ajoutez le montage aux volumes existants de Dockge, puis recréez son conteneur. Utilisez des fichiers ordinaires sans liens symboliques. Pour modifier le chemin interne, définissez `DOCKGE_GIT_SSH_DIR` sur le chemin absolu du montage.

```yaml
services:
  dockge:
    volumes:
      - /etc/dockge/git-ssh:/run/dockge-git-ssh:ro
```

Vérifiez qu’un `pull` sur une branche déjà à jour réussit. La destination SSH effective doit correspondre à `remote` après toute réécriture Git, y compris pour `push`. Pour un port personnalisé, utilisez par exemple `ssh://git@git.example.org:2222/team/wiki.git` et `[git.example.org]:2222` dans le fichier d’hôtes. Une clé d’hôte inconnue ou modifiée bloque le transfert. Vérifiez la nouvelle empreinte avant de remplacer l’entrée.

Les transferts associés désactivent les hooks Git et ne prennent pas en charge Git LFS. Sans montage par défaut ni variable, ou pour une racine absente d’un manifeste valide, Git conserve son comportement habituel. Un chemin explicitement configuré mais absent ou un manifeste illisible bloque les transferts.

Le panneau Git refuse les identifiants HTTP, les mots de passe, les paramètres de requête et les fragments dans les URL. Il masque les paramètres et fragments des dépôts existants sans modifier leur configuration. Pour IPv6, utilisez la forme `ssh://git@[2001:db8::1]:2222/team/wiki.git`.
