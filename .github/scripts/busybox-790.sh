#!/usr/bin/env bash
set -euo pipefail

# Exception de publication pour la seule PR 790. Les relances manuelles
# après disponibilité du paquet Alpine repassent tous les contrôles.
[[ "$1" == arm64 ]] || exit 0
case "$GITHUB_EVENT_NAME:$GITHUB_REF" in
    pull_request:refs/pull/790/merge) ;;
    push:refs/heads/main)
        [[ "$(git log -1 --format=%s)" == *'(#790)' ]] || exit 0
        ;;
    *) exit 0 ;;
esac
[[ "$(date -u +%F)" < 2026-12-20 ]] || exit 0

file="$RUNNER_TEMP/trivy-790.yaml"
grep -qx 'vulnerabilities:' .trivyignore.yaml
sed '/^vulnerabilities:$/r /dev/stdin' .trivyignore.yaml > "$file" <<'YAML'
  - id: CVE-2026-124747
    expired_at: 2026-12-20
    statement: Alpine 3.25 aarch64 fournit encore BusyBox 1.38.0-r9. Reconstruire sans dérogation dès la disponibilité de r12 ou ultérieur.
YAML
echo "TRIVY_IGNORE_FILE=$file" >> "$GITHUB_ENV"
echo "::warning::Temporary ARM64 BusyBox exception for CVE-2026-124747 (PR 790, expires 2026-12-20 UTC)"
