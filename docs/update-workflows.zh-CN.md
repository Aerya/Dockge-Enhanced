# 手动更新工作流

[English](update-workflows.md) · [Français](update-workflows.fr.md) · [Deutsch](update-workflows.de.md) · [Español](update-workflows.es.md) · [简体中文](update-workflows.zh-CN.md)

管理员可添加顶层 Compose 扩展 `x-dockge-update`，使 **Update** 和 **Pull & Recreate** 按顺序执行工作流。未配置扩展时保留原有行为。继续使用官方镜像；脚本以只读方式挂载，应用无需 Docker socket。

## 配置与执行

赋予脚本执行权限（`chmod 755 update-workflow-nextcloud.sh`），并在 **app** 中额外挂载到 `/docker-entrypoint-hooks.d/before-starting/90-dockge-maintenance.sh:ro`。不带参数运行时，脚本在镜像完成迁移后、PHP-FPM 启动前，重新启用属于本工作流的维护模式。启用工作流前先部署两个挂载；使用官方 hooks，无需替换 entrypoint。

将 [Nextcloud 示例](../extra/examples/update-workflow-nextcloud.yaml) 合并到现有 Compose 中。通过 `./update-workflow-nextcloud.sh:/opt/dockge/update-workflow.sh:ro` 将[脚本](../extra/examples/update-workflow-nextcloud.sh)挂载到 **app**，并在启用前部署挂载。保留存储、凭据、服务定义及镜像标签。cron 检查仅确认进程存在，请按需补充检查。

版本 `1` 要求按所需顺序指定 `services`，并为每个服务提供 `readiness` hook。`stop` 包含组内的工作进程服务；`before`、`after`、`failure` 是可选列表。每个 hook 指定 `service`、argv 数组形式的 `command`，以及可选的 `user`、`workingDir`、`timeoutSeconds`（默认 60，范围 1–600）。最多八个服务，每阶段最多十六个 hooks。需要 shell 时显式使用 `sh -ec`。readiness 探针必须可重复执行且只读；超时是轮询预算，每次调用最多十秒，容器检查及客户端超时可能增加总耗时。

工作流验证基于镜像的单副本服务及运行中的容器，下载并保护镜像，执行 `before`，停止工作进程，然后使用 `--no-deps` 按顺序重建服务，等待各项探针通过。相同镜像引用只解析一次，并在临时 override 中固定为不可变镜像 ID。未选中的数据库和代理不会被重建。组内必须包含所有 namespace 依赖服务。容器必须提供 `timeout` 以终止命令；脚本不得脱离执行或委派无时间限制的任务。

`after` 仅在就绪检查通过后执行。失败时跳过成功 hooks；如果 `before` 已开始，则尝试执行 `failure`。不会隐式关闭维护模式、重启工作进程或还原数据库。进度和审计隐藏命令及输出，仅显示阶段和状态。`DOCKGE_UPDATE_ID` 标识本次操作。不要在参数或日志中放置秘密。

## 范围与恢复

此版本仅覆盖托管实例上的 stack 手动 Update；也应更新关联代理。单服务更新、ImageWatcher（包括手动操作）和 API/webhook 更新会拒绝这些 stacks，但继续检测更新。Start、Stop、Restart、Recreate、计划生命周期操作和直接 Docker 命令保持原有含义，不执行 hooks。请停用冲突的计划任务/auto-heal，并协调外部备份。保留 stack/Docker 内部预留机制；不添加外部主机锁，也不自动备份数据库。

只有管理员应修改 hooks。整个 stack 的 Update 权限会委派已配置的工作流，包括其他服务的 hooks；单服务权限不能绕过工作流。Nextcloud 示例拒绝已有的维护窗口，并记录维护模式的所有者。镜像 entrypoint 处理受支持的迁移；使用前检查兼容性和备份。

最新状态以 0600 权限保存到 `/app/data/update-workflows/<stack绝对路径的SHA256>.json`。失败或未完成的状态会阻止重试；重启后的 `running` 表示操作被中断。检查容器、日志、备份、阶段及 Nextcloud 标记 `config/.dockge-update-owner`。有意识地恢复应用后，才可删除该 stack 的状态日志和标记进行重试。不要在启动时自动删除它们，也不要自动关闭维护模式。完成的日志会在下次执行时替换。请测试完整还原；保留镜像并不能恢复数据。
