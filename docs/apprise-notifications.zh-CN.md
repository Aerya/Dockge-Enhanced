# Apprise 通道与诊断消息

[English](apprise-notifications.md) · [Français](apprise-notifications.fr.md) · [Deutsch](apprise-notifications.de.md) · [Español](apprise-notifications.es.md) · [简体中文](apprise-notifications.zh-CN.md)

只有配置了共享服务器 URL 和当前通道至少一个目标 URL 时，Apprise 才会发送。空列表或仅含空白的列表会禁用发送，不再发出空的 `/notify/` 请求。备份目标与镜像、Trivy 目标相互独立。

在通知设置中先保存共享服务器 URL，再在备份区域添加并保存目标 URLs，保存后测试该区域。通用测试按钮使用第一个非空列表（依次为镜像、Trivy、备份），因此即使备份通知已禁用，通用测试仍可能成功。测试编辑中的值不会保存配置。请分别配置每个关联实例。

备份从实例数据目录读取已保存的备份通道 URLs。通知器使用带显式 URLs 的无状态 Apprise 发送方式，不使用服务器端默认目标。服务器诊断消息始终为英语，与界面语言无关。已知界面错误和清理结果使用所选语言；路径、资源名称及 Docker/Restic 原始输出保持不变。通知内容保留配置的语言。Apprise 错误日志只显示 HTTP 状态，不打印可能含有目标凭据的供应商响应。
