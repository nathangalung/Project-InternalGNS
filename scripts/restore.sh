#!/usr/bin/env bash
# Restore and verify a snapshot.
# shellcheck disable=SC2016
set -euo pipefail
umask 077

PG_CONTAINER=${PG_CONTAINER:-internalgns-postgres}
MINIO_CONTAINER=${MINIO_CONTAINER:-internalgns-minio}

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=scripts/backup-lib.sh
. "$SCRIPT_DIR/backup-lib.sh"

[ $# -ge 2 ] || die "usage: restore.sh SNAPSHOT_DIR TARGET_DB [TARGET_BUCKET]"
snap=$(cd "$1" && pwd)
db=$2
bucket=${3:-}
[[ "$db" =~ ^[a-z_][a-z0-9_]*$ ]] || die "TARGET_DB must be a plain lowercase identifier"
[ -z "$bucket" ] || [[ "$bucket" =~ ^[a-z0-9][a-z0-9.-]{2,62}$ ]] || die "TARGET_BUCKET is not a valid bucket name"

log "verifying checksums in $snap"
(cd "$snap" && sha256sum --quiet -c SHA256SUMS) || die "checksum mismatch in $snap"

pg=$(container_for "$PG_CONTAINER")
minio=$(container_for "$MINIO_CONTAINER")
minio_image=$(podman inspect -f '{{.Config.Image}}' "$minio")

# Refuse before writing anything.
targets=$bucket
[ -n "$targets" ] || targets=$(find "$snap/minio" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort)
exists=$(podman exec "$pg" sh -c 'psql -X -At -U "$POSTGRES_USER" -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '"'$db'"'"')
[ -z "$exists" ] || die "database $db already exists; restore only into a new database"
mcli_run "$minio" "$minio_image" '
  for b in $TARGETS; do
    if mcli ls "src/$b" >/dev/null 2>&1 && [ -n "$(mcli ls --recursive "src/$b")" ]; then
      echo "bucket $b is not empty" >&2
      exit 1
    fi
  done' -e "TARGETS=$targets" || die "restore only into empty buckets"

log "restoring postgres into $db"
podman exec "$pg" sh -c 'exec createdb -U "$POSTGRES_USER" -O "$POSTGRES_USER" "$1"' sh "$db"
podman exec -i "$pg" sh -c 'exec pg_restore -U "$POSTGRES_USER" -d "$1" --no-owner --exit-on-error' sh "$db" \
  <"$snap/postgres.dump"

restored_rows=$(mktemp)
restored_objects=$(mktemp)
trap 'rm -f "$restored_rows" "$restored_objects"' EXIT
pg_row_counts "$pg" "$db" >"$restored_rows"

log "restoring objects"
if [ -n "$bucket" ]; then
  mcli_run "$minio" "$minio_image" '
    mcli mb --ignore-existing "src/$BUCKET" >/dev/null
    mcli mirror --quiet /snap "src/$BUCKET" >/dev/null' \
    -e "BUCKET=$bucket" -v "$snap/minio:/snap:ro,z"
  minio_object_counts "$minio" "$minio_image" "$bucket" >"$restored_objects"
else
  mcli_run "$minio" "$minio_image" '
    for d in /snap/*/; do
      b=$(basename "$d")
      mcli mb --ignore-existing "src/$b" >/dev/null
      mcli mirror --quiet "$d" "src/$b" >/dev/null
    done' -v "$snap/minio:/snap:ro,z"
  minio_object_counts "$minio" "$minio_image" >"$restored_objects"
fi

fail=0
if ! diff <(sort "$snap/postgres.counts") <(sort "$restored_rows"); then
  log "row counts differ (snapshot on the left, restored on the right)"
  fail=1
fi
# Compare only non-empty buckets.
if ! diff <(awk '$2 > 0' "$snap/minio.counts" | sort) <(sort "$restored_objects"); then
  log "object counts differ (snapshot on the left, restored on the right)"
  fail=1
fi
[ "$fail" -eq 0 ] || die "restore of $snap does not match its manifest"

log "restore ok: $(wc -l <"$restored_rows") tables, $(awk '{n += $2} END {print n + 0}' "$restored_rows") rows, $(awk '{n += $2; s += $3} END {print n + 0 " objects, " s + 0 " bytes"}' "$restored_objects")"
