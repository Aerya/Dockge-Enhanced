[English](git-ssh.md) · [Français](git-ssh.fr.md) · [Deutsch](git-ssh.de.md) · [Español](git-ssh.es.md) · [简体中文](git-ssh.zh-CN.md) · [Русский](git-ssh.ru.md)

# 为每个 Git 仓库配置独立的 SSH 密钥

在托管堆栈的实例上配置此选项。它适用于 Git 面板中的 `pull` 和 `push`，以及本地构建仓库的 `pull`。请先克隆仓库并配置跟踪分支，确保工作区干净。

**仅在可信主机上为可信仓库使用此挂载。** Docker 管理员可以访问这些密钥。请将密钥存放在堆栈、构建上下文及其备份之外。切勿挂载个人的 `~/.ssh` 目录。

## 准备密钥并验证服务器

在主机上为每个仓库创建独立的部署密钥。请选择未使用的名称，并设置合适的文件所有者，确保 Dockge 能读取文件。传输时不使用 SSH 代理，也不会提示输入密钥口令。

```sh
install -d -m 700 /etc/dockge/git-ssh
ssh-keygen -t ed25519 -N "" -f /etc/dockge/git-ssh/wiki.key -C dockge-wiki
chmod 600 /etc/dockge/git-ssh/wiki.key
```

在 Git 托管平台上，仅为该仓库登记公钥 `wiki.key.pub`。除非需要 `push`，否则只授予读取权限。向 Git 管理员索取 `git.example.org` 的 OpenSSH 主机密钥条目，保存到 `wiki.known_hosts`。传输前请检查主机名，并通过独立渠道获取指纹进行比对。

```sh
ssh-keygen -F git.example.org -f /etc/dockge/git-ssh/wiki.known_hosts
ssh-keygen -lf /etc/dockge/git-ssh/wiki.known_hosts
```

## 关联克隆目录并挂载密钥目录

创建 `/etc/dockge/git-ssh/repositories.json`（最大 256 KiB）。即使堆栈位于子目录中，也请填写容器内 Git 仓库的真实根路径。如果构建仓库是独立的克隆，请填写该仓库自身的根路径。`identity` 字段允许使用 1 到 64 个 ASCII 字母、数字、连字符或下划线。

```json
{
  "/opt/stacks/wiki": {
    "identity": "wiki",
    "remote": "git@git.example.org:team/wiki.git"
  }
}
```

在 Dockge 现有的卷列表中加入此挂载，然后重新创建容器。请使用普通文件，避免符号链接。如需更改容器内的路径，请将 `DOCKGE_GIT_SSH_DIR` 设为挂载点的绝对路径。

```yaml
services:
  dockge:
    volumes:
      - /etc/dockge/git-ssh:/run/dockge-git-ssh:ro
```

在已同步的分支上测试 `pull`。经过 Git 地址重写后，实际 SSH 目标必须与 `remote` 一致，`push` 也一样。如果使用自定义端口，例如 `ssh://git@git.example.org:2222/team/wiki.git`，请在主机密钥文件中使用 `[git.example.org]:2222`。未知或变更的主机密钥会阻止传输。替换条目前请核实新指纹。

已关联仓库的传输会禁用 Git 钩子，且不支持 Git LFS。如果没有默认挂载且未设置变量，或有效清单中未列出仓库根路径，Git 将保持原有行为。显式配置的路径不存在或清单无法读取时，传输会被阻止。

Git 面板拒绝含有 HTTP 凭据、密码、查询参数或片段的 URL。已有远程仓库的查询参数和片段会被隐藏，不会更改原有配置。IPv6 地址请使用 `ssh://git@[2001:db8::1]:2222/team/wiki.git`。
