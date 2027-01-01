#!/usr/bin/env bash
# Nightly backup, see docs/backup_restore.md.
# shellcheck disable=SC2016
set -euo pipefail
umask 077

BACKUP_ROOT=${BACKUP_ROOT:-/var/backups/internalgns}
PG_CONTAINER=${PG_CONTAINER:-internalgns-postgres}
MINIO_CONTAINER=${MINIO_CONTAINER:-internalgns-minio}
KEEP_DAILY=${KEEP_DAILY:-7}
KEEP_WEEKLY=${KEEP_WEEKLY:-4}
DISK_MAX_PCT=${DISK_MAX_PCT:-85}
BACKUP_PING_URL=${BACKUP_PING_URL:-}

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=scripts/backup-lib.sh
. "$SCRIPT_DIR/backup-lib.sh"

# Report outcome to the monitor.
ping_monitor() {
  [ -n "$BACKUP_PING_URL" ] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null "${BACKUP_PING_URL}$1" || log "ping ${BACKUP_PING_URL}$1 failed"
}

# Alert on any failure.
on_exit() {
  local rc=$?
  [ "$rc" -eq 0 ] && return
  log "backup FAILED (exit $rc)"
  ping_monitor /fail
}
trap on_exit EXIT

mkdir -p "$BACKUP_ROOT/daily" "$BACKUP_ROOT/weekly"
exec 9>"$BACKUP_ROOT/.lock"
flock -n 9 || die "another backup holds $BACKUP_ROOT/.lock"
ping_monitor /start

# Refuse on a full disk.
for path in "$BACKUP_ROOT" "$(podman info -f '{{.Store.GraphRoot}}')"; do
  used=$(df --output=pcent "$path" | tail -1 | tr -dc '0-9')
  [ "$used" -lt "$DISK_MAX_PCT" ] || die "disk at ${used}% on $path (limit ${DISK_MAX_PCT}%)"
done

pg=$(container_for "$PG_CONTAINER")
minio=$(container_for "$MINIO_CONTAINER")
minio_image=$(podman inspect -f '{{.Config.Image}}' "$minio")

stamp=$(TZ=Asia/Jakarta date +%Y-%m-%dT%H%M%S)
snap="$BACKUP_ROOT/daily/$stamp"
work="$snap.partial"
rm -rf "$BACKUP_ROOT"/daily/*.partial
mkdir -p "$work/minio"

# Dump and count together.
log "dumping postgres from $pg"
coproc PSQL { podman exec -i "$pg" sh -c 'exec psql -X -q -At -F " " -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'; }
# Bash unsets coproc vars.
# shellcheck disable=SC2153 # PSQL_PID is set by coproc
psql_pid=$PSQL_PID psql_out=${PSQL[0]} psql_in=${PSQL[1]}
printf '%s\n' 'BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;' 'SELECT pg_export_snapshot();' >&"$psql_in"
IFS= read -r -t 30 snapshot <&"$psql_out" || die "could not export a database snapshot"
podman exec "$pg" sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --snapshot="$1"' sh "$snapshot" \
  >"$work/postgres.dump"
{ pg_count_sql; printf '%s\n' '\echo __counts_end__' 'COMMIT;'; } >&"$psql_in"
counted=0
while IFS= read -r -t 300 line <&"$psql_out"; do
  if [ "$line" = __counts_end__ ]; then
    counted=1
    break
  fi
  printf '%s\n' "$line"
done >"$work/postgres.counts"
exec {psql_in}>&-
wait "$psql_pid" || die "psql snapshot session failed"
[ "$counted" -eq 1 ] || die "row counts did not complete"
podman exec -i "$pg" pg_restore -l <"$work/postgres.dump" >"$work/postgres.toc"
[ -s "$work/postgres.toc" ] || die "pg_restore -l returned an empty table of contents"

log "copying objects from $minio"
before=$(minio_object_counts "$minio" "$minio_image" | awk '{n += $2} END {print n + 0}')
# Copy every bucket.
mcli_run "$minio" "$minio_image" '
  buckets=$(mcli ls src)
  printf "%s\n" "$buckets" | while IFS= read -r line; do
    [ -n "$line" ] || continue
    b=${line##* }
    b=${b%/}
    mkdir -p "/mirror/$b"
    mcli mirror --quiet "src/$b" "/mirror/$b" >/dev/null
  done' -v "$work/minio:/mirror:z"
dir_object_counts "$work/minio" >"$work/minio.counts"
copied=$(awk '{n += $2} END {print n + 0}' "$work/minio.counts")
# Fewer objects means loss.
[ "$copied" -ge "$before" ] || die "copied $copied objects, MinIO held $before before the copy"

# shellcheck disable=SC2094 # SHA256SUMS is excluded from the list
(cd "$work" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum >SHA256SUMS)
mv "$work" "$snap"

if [ "$(TZ=Asia/Jakarta date +%u)" = 7 ]; then
  cp -al "$snap" "$BACKUP_ROOT/weekly/$stamp"
fi
prune "$BACKUP_ROOT/daily" "$KEEP_DAILY"
prune "$BACKUP_ROOT/weekly" "$KEEP_WEEKLY"

log "backup ok: $snap ($(du -sh "$snap" | cut -f1), $(wc -l <"$snap/postgres.counts") tables, $copied objects)"
ping_monitor ""
