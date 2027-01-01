# Shared backup and restore functions.
# shellcheck shell=bash

# Keep the backup lock private.
podman() { command podman "$@" 9>&-; }

log() { printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$*" >&2; }

die() {
  log "error: $*"
  exit 1
}

# Require a running container.
container_for() {
  [ "$(podman inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = true ] || die "container $1 is not running"
  printf '%s\n' "$1"
}

# Read a container variable.
minio_env() {
  podman exec "$1" printenv "$2" || die "$2 is not set in container $1"
}

# Run mcli beside MinIO.
mcli_run() {
  # MinIO network, credentials via env.
  local minio=$1 image=$2 script=$3
  shift 3
  # Rootless keeps host mount ids.
  local ids=(--user "$(id -u):$(id -g)")
  [ "$(id -u)" -eq 0 ] || ids=(--userns=keep-id)
  MINIO_ROOT_USER=$(minio_env "$minio" MINIO_ROOT_USER) \
    MINIO_ROOT_PASSWORD=$(minio_env "$minio" MINIO_ROOT_PASSWORD) \
    podman run --rm --network "container:$minio" "${ids[@]}" \
    -e MC_CONFIG_DIR=/tmp/mc -e MINIO_ROOT_USER -e MINIO_ROOT_PASSWORD "$@" \
    --entrypoint sh "$image" -c \
    'set -e; command -v mcli >/dev/null 2>&1 || mcli() { mc "$@"; }
    mcli alias set src http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && '"$script"
}

# Per-table count query.
pg_count_sql() {
  # Prints "<schema.table> <rows>" per table.
  cat <<'SQL'
SELECT format('SELECT %L, count(*) FROM %I.%I', n.nspname || '.' || c.relname, n.nspname, c.relname)
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r'
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
ORDER BY 1
\gexec
SQL
}

# Exact rows per table.
pg_row_counts() {
  # Args: container, database or empty.
  pg_count_sql | podman exec -i "$1" sh -c \
    'exec psql -X -q -At -F " " -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "${1:-$POSTGRES_DB}"' sh "$2"
}

# Objects and bytes per bucket.
minio_object_counts() {
  # Prints "<bucket> <objects> <bytes>" sorted.
  mcli_run "$1" "$2" 'mcli ls --recursive --json "src/'"${3:-}"'"' |
    awk -F'"' '
      { key = ""; size = 0
        for (i = 1; i < NF; i++) {
          if ($i == "key") key = $(i + 2)
          if ($i == "size") { s = $(i + 1); gsub(/[^0-9]/, "", s); size = s }
        }
        if (key == "" || key ~ /\/$/) next
        split(key, parts, "/"); b = parts[1]; n[b]++; bytes[b] += size }
      END { for (b in n) printf "%s %d %d\n", b, n[b], bytes[b] }' | sort
}

# Files and bytes per directory.
dir_object_counts() {
  local d
  for d in "$1"/*/; do
    [ -d "$d" ] || continue
    printf '%s %d %d\n' "$(basename "$d")" \
      "$(find "$d" -type f | wc -l)" \
      "$(find "$d" -type f -printf '%s\n' | awk '{s += $1} END {print s + 0}')"
  done
}

# Keep the newest N snapshots.
prune() {
  local dir=$1 keep=$2
  find "$dir" -mindepth 1 -maxdepth 1 -type d ! -name '*.partial' | sort | head -n "-$keep" |
    while read -r old; do
      log "pruning $old"
      rm -rf -- "$old"
    done
}
