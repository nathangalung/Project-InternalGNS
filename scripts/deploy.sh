#!/usr/bin/env bash
# Deploy a release over SSH.
set -euo pipefail

tag="${1:-}"
if [[ ! "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "usage: DEPLOY_SSH=user@host $0 vX.Y.Z" >&2
  exit 2
fi

# Read unset values from .deploy.local.
local_env="$(cd "$(dirname "$0")/.." && pwd)/.deploy.local"
if [[ -f "$local_env" ]]; then
  while IFS='=' read -r key value; do
    value="${value%$'\r'}"
    case "$key" in
      DEPLOY_SSH) [[ -z "${DEPLOY_SSH:-}" ]] && DEPLOY_SSH="$value" ;;
      DEPLOY_SSH_PORT) [[ -z "${DEPLOY_SSH_PORT:-}" ]] && DEPLOY_SSH_PORT="$value" ;;
    esac
  done <"$local_env"
fi

host="${DEPLOY_SSH:-}"
if [[ -z "$host" ]]; then
  echo "DEPLOY_SSH is not set; export the VPS login or put DEPLOY_SSH=user@host in .deploy.local" >&2
  exit 2
fi
if [[ ! "$host" =~ ^[A-Za-z0-9._-]+(@[A-Za-z0-9._-]+)?$ || ! "${DEPLOY_SSH_PORT:-22}" =~ ^[0-9]+$ ]]; then
  echo "invalid DEPLOY_SSH or DEPLOY_SSH_PORT" >&2
  exit 2
fi
# Pass -p only when set.
ssh_opts=(-o BatchMode=yes)
if [[ -n "${DEPLOY_SSH_PORT:-}" ]]; then
  ssh_opts+=(-p "$DEPLOY_SSH_PORT")
fi
owner="${GHCR_OWNER:-nathangalung}"
if [[ ! "$owner" =~ ^[A-Za-z0-9-]+$ ]]; then
  echo "invalid GHCR_OWNER" >&2
  exit 2
fi

# Root runs the Quadlet units.
ssh "${ssh_opts[@]}" "$host" sudo -n bash -s -- "$tag" "$owner" <<'REMOTE'
set -euo pipefail
tag="$1" owner="${2,,}"
units=/etc/containers/systemd

# Pull first, fail before changes.
for svc in api web; do
  podman pull -q "ghcr.io/$owner/internalgns-$svc:$tag" >/dev/null
done

for svc in api web; do
  dir="$units/internalgns-$svc.container.d"
  mkdir -p "$dir"
  before=$(sed -n 's/^Image=//p' "$dir/10-image.conf" 2>/dev/null || true)
  printf '[Container]\nImage=ghcr.io/%s/internalgns-%s:%s\n' "$owner" "$svc" "$tag" >"$dir/10-image.conf"
  echo "$svc: ${before:-none} -> $tag"
done

systemctl daemon-reload
# Restart waits for healthy.
systemctl restart internalgns-api.service
systemctl restart internalgns-web.service
systemctl is-active internalgns-api.service internalgns-web.service internalgns-caddy.service

# Healthy, so drop older releases.
podman images --format '{{.Repository}}:{{.Tag}}' --filter "reference=ghcr.io/$owner/internalgns-*" |
  while read -r img; do
    [[ "$img" == *":$tag" || "$img" == *":<none>" ]] || podman untag "$img" "$img"
  done
# Prune skips images in use.
podman image prune -f >/dev/null
REMOTE
