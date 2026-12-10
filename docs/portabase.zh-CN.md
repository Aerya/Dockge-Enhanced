[English](portabase.md) · [Français](portabase.fr.md) · [Deutsch](portabase.de.md) · [Español](portabase.es.md) · [简体中文](portabase.zh-CN.md)

# Portabase

在备份页面连接现有的 [Portabase](https://github.com/Portabase/portabase)，填写 HTTP(S) 源地址和 API 密钥。使用 API v1 和 `x-api-key`，已对照上游提交 `02e248815e2582ee71c9fc1c0da7e14d9b9442f0` 检查。默认禁用，仅连接不会部署服务。引导安装见下文。

1. 在 Portabase 中设置 `API_ENABLED=true` 并重启，然后为集成创建标准 API 密钥（`sk_`）。 在 Portabase 中配置数据库、代理、存储和保留策略。密钥只授予必要权限；不可信网络使用 HTTPS。
2. 保存连接。密钥保存在服务器端 `portabase-settings.json`（0600）；留空仅在 URL 不变时保留密钥。修改 URL 需要新密钥。文件不进行静态加密，请保护 Dockge 数据及其备份。
3. 刷新数据库并明确关联本地堆栈。每个堆栈可关联多个数据库。仅管理员可用；各 Dockge 实例分别配置。
4. 可选启用更新前备份。Dockge 为每个数据库创建新备份并跟踪准确 ID，仅 `success` 允许更新。总等待时间 30–3600 秒，涵盖所有数据库。失败、异常响应、并发备份或访问中断都会阻止更新。超时 POST 不自动重试，请先检查 Portabase。

保护适用于堆栈和服务更新、Pull & Recreate、ImageWatcher 及自动化/API/webhook 更新。不替代 Dockge 自身更新恢复，不保护明确的启动、停止、重启、重建操作，也不在镜像回滚前执行。移除关联或取消勾选会明确取消保护。禁用连接但保留受保护关联仍会阻止更新。Portabase 外部计划独立执行，不提供跨应用维护锁；其他堆栈仍可能写入共享数据库。

表格显示最近状态和最近 50 条记录中的最后成功时间。需手动刷新，排队不代表成功。未知历史不视为保护。直接链接使用项目路由，缺少项目时打开控制面板。必要时在 Portabase 选择正确组织。恢复在 Portabase 中完成。所引用版本不支持 Redis/Valkey 恢复。

成功的数据库备份并非完整应用快照，也不代表已验证恢复。其他文件继续使用 Restic/Zerobyte；依赖架构迁移回退前应单独测试恢复。此连接器不在 Dockge 卷覆盖报告中声明覆盖，也不会在更新失败后自动恢复数据库。

API：`GET /api/v1/databases`、`GET/POST /api/v1/databases/{id}/backup`、`GET /api/v1/databases/{id}/backup/{backupId}`。拒绝重定向，限制请求时间和 2 MiB 响应大小，仅摘要字段发送至浏览器。不返回或记录密钥和远程错误内容。配置更改和手动备份请求记录审计日志。

## 可选 Portabase 与引导安装

Portabase 采用与 Zerobyte 一致的数据库图标、标题、间距和右侧"启用"开关。禁用时隐藏设置。打开配置不会保存或启用尚未完成的连接；保存后启用，关闭现有连接则立即保存禁用状态。

"安装新的 Portabase 服务器"在 Compose 编辑器中准备 Portabase、PostgreSQL 17 和随机密钥；部署前检查端口及堆栈名称。账户、API 密钥、代理和目标仍需在 Portabase 中配置。保护 .env 和两个持久卷。不会自动修改现有服务器。

[Docker Compose](https://portabase.io/docs/installation/docker)
