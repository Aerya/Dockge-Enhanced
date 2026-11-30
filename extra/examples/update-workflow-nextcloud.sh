#!/bin/sh
# Example for the official Nextcloud FPM image. No Docker socket is required.
set -eu
cd /var/www/html
owner=config/.dockge-update-owner

status_ok() {
    php occ status --output=json | php -r '
        $s = json_decode(stream_get_contents(STDIN), true);
        exit(is_array($s) && !empty($s["installed"]) && empty($s["needsDbUpgrade"]) ? 0 : 1);
    '
}

case "${1:-entrypoint}" in
    entrypoint)
        # Also mount this executable in the official image's before-starting
        # hook directory. An image-managed upgrade can clear maintenance;
        # reassert it before PHP-FPM begins accepting requests.
        if test -e "$owner"; then
            php occ maintenance:mode --on
        fi
        ;;
    before)
        : "${DOCKGE_UPDATE_ID:?Run this hook through Dockge Update}"
        # Refuse existing maintenance or an unfinished previous operation.
        # Never assume this workflow owns a backup/operator maintenance window.
        test ! -e "$owner"
        php occ status --output=json | php -r '
            $s = json_decode(stream_get_contents(STDIN), true);
            exit(is_array($s) && !empty($s["installed"]) && empty($s["maintenance"])
                && empty($s["needsDbUpgrade"]) ? 0 : 1);
        '
        (set -C; printf '%s\n' "$DOCKGE_UPDATE_ID" > "$owner")
        php occ maintenance:mode --on
        ;;
    ready)
        # `occ` alone may work while the image entrypoint is still initialising.
        tr '\000' ' ' < /proc/1/cmdline | grep -q '^php-fpm'
        status_ok
        ;;
    after)
        : "${DOCKGE_UPDATE_ID:?Run this hook through Dockge Update}"
        test "$(cat "$owner")" = "$DOCKGE_UPDATE_ID"
        status_ok
        php occ maintenance:mode --off
        rm -- "$owner"
        ;;
    *)
        echo 'Expected entrypoint, before, ready or after.' >&2
        exit 1
        ;;
esac
