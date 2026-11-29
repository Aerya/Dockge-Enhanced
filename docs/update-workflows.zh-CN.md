# 手动更新工作流

[English](update-workflows.md) · [Français](update-workflows.fr.md) · [Deutsch](update-workflows.de.md) · [Español](update-workflows.es.md) · [简体中文](update-workflows.zh-CN.md)

管理员可在 Compose 顶层加入 `x-dockge-update`，使 **Update** 和 **Pull & Recreate** 按顺序执行工作流。没有该扩展时，原有行为不变。通过只读绑定挂载脚本即可继续使用官方镜像，无需向应用容器提供 Docker socket。

## 配置与执行

将脚本设为可执行（`chmod 755 update-workflow-nextcloud.sh`），并在 **app** 中另行只读挂载到 `/docker-entrypoint-hooks.d/before-starting/90-dockge-maintenance.sh:ro`。无参数运行时，它会在镜像升级逻辑完成后、PHP-FPM 启动前重新启用工作流拥有的维护模式。启用前须部署两个挂载；使用官方 entrypoint hook，不替换 entrypoint。

将 [Nextcloud 示例](../extra/examples/update-workflow-nextcloud.yaml) 合并到现有 Compose，并在 **app** 中添加 `./update-workflow-nextcloud.sh:/opt/dockge/update-workflow.sh:ro` 挂载。先部署挂载，再启用工作流；保留现有存储、凭据、服务定义和镜像标签。cron 就绪检查仅确认进程存活，必要时补充应用级检查。

版本 `1` 必须包含有序 `services`，并为每个服务提供 `readiness` hook。可选 `stop` 指定组内后台服务；`before`、`after`、`failure` 为可选列表。每个 hook 包含 `service`、argv 数组形式的 `command`，以及可选 `user`、`workingDir`、`timeoutSeconds`（默认 60，范围 1–600）。最多八个更新服务，每阶段最多十六个 hook。需要 shell 时显式使用 `sh -ec`。就绪检查必须可重复且只读；超时为轮询预算，每次最多运行十秒，容器检查和客户端期限可能增加少量耗时。

工作流验证基于镜像的单副本服务及运行中的容器，拉取并保护镜像，执行 `before`，停止后台服务，随后使用 `--no-deps` 依次重建并检查就绪。共享镜像引用只解析一次，通过临时 Compose override 固定为不可变 ID。未选择的数据库/代理不会重建。命名空间依赖服务必须包含在组内。容器内必须有 `timeout`，以终止实际命令而非仅关闭 Docker 客户端；hook 不应自行后台化或委派无限期任务。

就绪检查通过后才执行 `after`。失败时跳过成功 hook；若 `before` 已开始，则尽力执行显式 `failure` hook。不会自动关闭维护模式、重启后台服务或回滚数据库。进度/审计仅记录阶段和状态，隐藏命令及输出。hook 内通过 `DOCKGE_UPDATE_ID` 识别操作。不要将秘密放入命令参数或日志。

## 范围与恢复

首版仅支持托管实例上的手动整栈 Update；关联代理也须更新。单服务更新、ImageWatcher（含手动镜像更新）和 API/webhook 更新会拒绝已配置工作流的栈，但镜像监控继续运行。Start、Stop、Restart、Recreate、计划生命周期操作及直接 Docker 命令保留原意，不执行 hook。启用前应关闭冲突的计划/自动修复，并协调外部备份脚本。保留现有进程内栈锁及 Docker 更新预留，不自动提供外部主机锁或数据库备份。

只有管理员应编辑 hook。整个栈的委派 Update 权限授权运行管理员配置的完整工作流，包括其他服务的 hook；单服务权限无法绕过它。Nextcloud 示例会拒绝已有维护模式，并记录维护所有权。镜像 entrypoint 负责受支持的升级；使用前须验证兼容性和备份。

最近一次操作以 0600 权限记录在 `/app/data/update-workflows/<绝对栈路径的SHA256>.json`。失败或未完成的记录阻止再次更新；重启后的 `running` 表示操作中断，而非成功。检查容器、日志、备份、阶段及 Nextcloud 的 `config/.dockge-update-owner` 标记。明确恢复应用后，才可删除对应记录和标记以重试。不要在启动时自动删除记录或关闭维护模式。已完成记录会被下次操作替换，不会持续累积。仍须测试完整恢复；镜像保留不能恢复数据。
