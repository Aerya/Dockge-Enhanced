[English](git-ssh.md) · [Français](git-ssh.fr.md) · [Deutsch](git-ssh.de.md) · [Español](git-ssh.es.md) · [简体中文](git-ssh.zh-CN.md) · [Русский](git-ssh.ru.md)

# One SSH key per Git repository

Configure this option on the instance hosting the stack. It covers Git panel `pull` and `push` operations and `pull` for local build repositories. The clone and tracking branch must already exist. Start with a clean working tree.

**Use this mount only with trusted hosts and repositories.** Docker administrators can access the keys. Keep them outside stacks, build contexts and their backups. Never mount your personal `~/.ssh` directory.

## Prepare a key and verify the server

On the host, create a separate deploy key for each repository. Pick an unused name and an owner that allows Dockge to read the files. Transfers run without an SSH agent or passphrase prompt.

```sh
install -d -m 700 /etc/dockge/git-ssh
ssh-keygen -t ed25519 -N "" -f /etc/dockge/git-ssh/wiki.key -C dockge-wiki
chmod 600 /etc/dockge/git-ssh/wiki.key
```

Register only `wiki.key.pub` with the Git host for this repository. Grant read-only access unless you need `push`. Obtain the OpenSSH entry for `git.example.org` from the Git administrator and save it in `wiki.known_hosts`. Check the hostname and compare the fingerprint with one obtained through an independent channel before any transfer.

```sh
ssh-keygen -F git.example.org -f /etc/dockge/git-ssh/wiki.known_hosts
ssh-keygen -lf /etc/dockge/git-ssh/wiki.known_hosts
```

## Map the clone and mount the directory

Create `/etc/dockge/git-ssh/repositories.json` (maximum 256 KiB). Use the actual Git root inside the container, even if the stack is in a subdirectory. For a separate build clone, specify its own root. The `identity` field accepts 1 to 64 ASCII letters, digits, hyphens or underscores.

```json
{
  "/opt/stacks/wiki": {
    "identity": "wiki",
    "remote": "git@git.example.org:team/wiki.git"
  }
}
```

Add the mount to Dockge’s existing volumes, then recreate its container. Use regular files without symbolic links. To change the internal path, set `DOCKGE_GIT_SSH_DIR` to the absolute mount path.

```yaml
services:
  dockge:
    volumes:
      - /etc/dockge/git-ssh:/run/dockge-git-ssh:ro
```

Verify that `pull` succeeds on an up-to-date branch. The effective SSH destination must match `remote` after any Git rewrites, including for `push`. For a custom port, use e.g. `ssh://git@git.example.org:2222/team/wiki.git` and `[git.example.org]:2222` in the hosts file. Unknown or changed host keys block the transfer. Verify the new fingerprint before replacing the entry.

Mapped transfers disable Git hooks and do not support Git LFS. Git retains its usual behavior if both the default mount and variable are absent, or for a root missing from a valid manifest. An explicitly configured but missing path or an unreadable manifest blocks transfers.

The Git panel rejects HTTP credentials, passwords, query strings and fragments in URLs. It hides queries and fragments on existing remotes without changing their configuration. For IPv6, use `ssh://git@[2001:db8::1]:2222/team/wiki.git`.
