# Apprise channels and diagnostic messages

[English](apprise-notifications.md) · [Français](apprise-notifications.fr.md) · [Deutsch](apprise-notifications.de.md) · [Español](apprise-notifications.es.md) · [简体中文](apprise-notifications.zh-CN.md)

Apprise sends only when the shared server URL and at least one destination URL for the relevant channel are configured. Empty or whitespace-only lists disable delivery without sending an empty `/notify/` request. Backup recipients are separate from image and Trivy recipients.

In Notifications, save the shared server URL, then add and save the destination URLs in Backups. Test that section after saving. The general Test button uses the first non-empty list (images, Trivy, then backups) and can succeed even when backup notifications are disabled. Testing edited values does not save them. Configure each linked instance separately.

Backup notifications read the persisted backup channel URLs from the instance data directory. The notifier uses stateless Apprise delivery with explicit URLs; it does not use server-side default destinations. Server diagnostic messages are in English regardless of the interface language. Known interface errors and cleanup results use the selected language; paths, resource names and raw Docker/Restic output remain unchanged. Notification bodies keep their configured language. Apprise error logs show HTTP status without printing provider responses that may contain destination credentials.
