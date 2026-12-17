# Stack 更新工作流

[English](update-workflows.md) · [Français](update-workflows.fr.md) · [Deutsch](update-workflows.de.md) · [Español](update-workflows.es.md) · [简体中文](update-workflows.zh-CN.md)

管理员可添加顶层 Compose 扩展 `x-dockge-update`，使 **Update** 和 **Pull & Recreate** 按顺序执行工作流。未配置扩展时保留原有行为。继续使用官方镜像；脚本以只读方式挂载，应用无需 Docker socket。

## 配置与执行

赋予脚本执行权限（`chmod 755 update-workflow-nextcloud.sh`），并在 **app** 中额外挂载到 `/docker-entrypoint-hooks.d/before-starting/90-dockge-maintenance.sh:ro`。不带参数运行时，脚本在镜像完成迁移后、PHP-FPM 启动前，重新启用属于本工作流的维护模式。启用工作流前先部署两个挂载；使用官方 hooks，无需替换 entrypoint。

将 [Nextcloud 示例](../extra/examples/update-workflow-nextcloud.yaml) 合并到现有 Compose 中。通过 `./update-workflow-nextcloud.sh:/opt/dockge/update-workflow.sh:ro` 将[脚本](../extra/examples/update-workflow-nextcloud.sh)挂载到 **app**，并在启用前部署挂载。保留存储、凭据、服务定义及镜像标签。cron 检查仅确认进程存在，请按需补充检查。

版本 `1` 要求按所需顺序指定 `services`，并为每个服务提供 `readiness` hook。`stop` 包含组内的工作进程服务；`before`、`after`、`failure` 是可选列表。每个 hook 指定 `service`、argv 数组形式的 `command`，以及可选的 `user`、`workingDir`、`timeoutSeconds`（默认 60，范围 1–600）。最多八个服务，每阶段最多十六个 hooks。需要 shell 时显式使用 `sh -ec`。readiness 探针必须可重复执行且只读；超时是轮询预算，每次调用最多十秒，容器检查及客户端超时可能增加总耗时。

工作流验证基于镜像的单副本服务及运行中的容器，下载并保护镜像，执行 `before`，停止工作进程，然后使用 `--no-deps` 按顺序重建服务，等待各项探针通过。相同镜像引用只解析一次，并在临时 override 中固定为不可变镜像 ID。工作流组外的服务不会被重建。组内必须包含所有 namespace 依赖服务。容器必须提供 `timeout` 以终止命令；脚本不得脱离执行或委派无时间限制的任务。

`after` 仅在就绪检查通过后执行。失败时跳过成功 hooks；如果 `before` 已开始，则尝试执行 `failure`。不会隐式关闭维护模式、重启工作进程或还原数据库。进度和审计隐藏命令及输出，仅显示阶段和状态。`DOCKGE_UPDATE_ID` 标识本次操作。不要在参数或日志中放置秘密。

## 范围与恢复

Stack **Update** 在托管实例执行已配置的工作流。ImageWatcher 自动执行需要管理员显式设置 `automatic: true`；省略或设为 `false` 时仍仅允许手动执行。从**镜像**页面手动更新时，会为所选镜像执行工作流，无需 `automatic: true`；其他工作流镜像保持当前运行版本。单服务和堆栈 API/webhook 更新仍被拒绝。Start、Stop、Restart、Recreate、计划生命周期操作及直接 Docker 命令保留原意，不执行 hooks。关联代理也须更新。停用冲突的计划/自动修复并协调外部备份；不会隐式添加主机锁或数据库备份。

批量更新开始前，Dockge 会记录每个堆栈解析后的 Compose 配置指纹。若处理镜像前配置发生变化，批量更新会停止。请检查堆栈后再重试。如果操作日志显示工作流失败或中断，为恢复保留的镜像在 24 小时后仍受保护。完成恢复并移除日志后，恢复正常的保留期限。

只有管理员应修改 hooks。整个 stack 的 Update 权限会委派已配置的工作流，包括其他服务的 hooks；单服务权限不能绕过工作流。Nextcloud 示例拒绝已有的维护窗口，并记录维护模式的所有者。镜像 entrypoint 处理受支持的迁移；使用前检查兼容性和备份。

最新状态以 0600 权限保存到 `/app/data/update-workflows/<stack绝对路径的SHA256>.json`。失败或未完成的状态会阻止重试；重启后的 `running` 表示操作被中断。检查容器、日志、备份、阶段及 Nextcloud 标记 `config/.dockge-update-owner`。有意识地恢复应用后，才可删除该 stack 的状态日志和标记进行重试。不要在启动时自动删除它们，也不要自动关闭维护模式。完成的日志会在下次执行时替换。请测试完整还原；保留镜像并不能恢复数据。

## 自动更新与外部协调

在现有完整 `x-dockge-update` 中加入 `automatic: true`，然后在 **Images** 设置镜像策略，例如按实例时区选择 **已计划** `03:00`。保存时间并不会把 **立即**变为**已计划**。此功能适用于任意应用，复用手动 Update 的 hooks、顺序、就绪检查、镜像保留、stack 锁和 Docker 预留。

同一 stack 已到期的镜像合并为一次工作流。Off、Ignored、暂停、跳过的 digest 及尚未到期的镜像不会升级：对应服务固定为实际运行的镜像 ID，即使本地标签已改变。**`services` 中所有服务仍会按顺序重建**，组外服务不变。包含共享选中镜像的所有服务及 namespace 依赖；共享引用仅解析一次。没有扩展的 stacks 保持原有行为，手动镜像更新通过同一工作流引擎执行，仅选择请求的镜像。单服务和堆栈 API/webhook 不会获得绕过方式。

可选 `preflight` 列表使用与 `before` 相同的 argv/user/workingDir/timeout 格式。检查必须只读、可重复，且可安全执行两次：下载前以及 `before` 前。退出码 `75` 表示外部操作繁忙：不执行维护/重建/失败 hooks，也不留下失败日志。其他错误会终止本次尝试并隐藏敏感输出。被检查或锁推迟的已计划任务仍然到期，会在后续分钟重试，重启后也可继续。真实的工作流失败/中断仍需人工恢复。

单次探测**不是互斥锁**，备份可能在其后启动。应用 before hook 与外部备份还须使用共享锁或所有权协议，保护容器替换期间的互斥。只挂载必要锁和状态，不添加主机 shell hook 或应用 Docker socket。原生备份/恢复也会推迟自动工作流。即使备份为 02:00、更新为 03:00，仍须协调。

立即任务推迟后会在下次启用的定向检查（默认五分钟）或完整扫描时重试。禁用定向检查可能使重试等待到完整扫描；立即任务不会保存到每分钟运行的持久队列。

原生备份/恢复和工作流在整个操作期间使用共享同步准入，包括最后一次策略检查之后。该互斥覆盖当前运行的后端进程；外部脚本和其他实例仍需自行共享所有权协议。自动工作流的 Portabase 保护在日志/preflight 准入后准备；之后若因策略或外部 preflight 推迟，下一次尝试可能需要新的 Portabase 备份。
