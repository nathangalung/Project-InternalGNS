# Backup and Restore

Production keeps filed invoices, the ledger and every uploaded document on a single
VPS disk. This page covers the nightly copy, how to restore it, and how to
prove a restore works. The scripts are `scripts/backup.sh`,
`scripts/restore.sh` and `scripts/backup-lib.sh`.

## What a Backup Contains

`backup.sh` runs as root on the host, outside the containers, since the
`internalgns` network has no way out. It finds the containers by name:
`PG_CONTAINER` (default `internalgns-postgres`) and `MINIO_CONTAINER` (default
`internalgns-minio`), and stops if either is not running.

1. `pg_dump -Fc` of the application database, run in `internalgns-postgres`.
   `pg_restore -l` reads the dump back, and the run fails on an empty table of
   contents.
2. Exact row counts for every table, taken in the same repeatable-read
   snapshot that `pg_dump --snapshot` reads, so they match the dump even while
   the api writes.
3. Every object in every bucket, copied as plain files by `mcli mirror`. The
   copy runs in a throwaway container from the MinIO image that shares the
   `internalgns-minio` network namespace. If the copy holds fewer objects than MinIO
   held before it started, the run fails.
4. Object count and bytes per bucket, and a `SHA256SUMS` over every file.

The database is dumped before the objects are copied, so every key in the dump
points at an object that existed when the copy ran.

Layout under `BACKUP_ROOT` (default `/var/backups/internalgns`, mode 700):

```
daily/<YYYY-MM-DDTHHMMSS>/   the last 7 runs (KEEP_DAILY)
weekly/<...>/                Sunday runs, hard-linked, the last 4 (KEEP_WEEKLY)
.lock                        flock against overlapping runs
```

A run writes into `<stamp>.partial` and renames it only when every step
passed, so a half-written snapshot never counts. Files never change after the
rename, so the weekly hard links stay independent.

The run refuses to start when the backup filesystem or Podman's storage root
is at or above `DISK_MAX_PCT` (default 85), so a dump never starves Postgres
of space for its WAL. Check `du -sh /var/backups/internalgns` after the first
week and size the retention from that.

## Install on the VPS

Once, as root. Copy the scripts from the release you deploy, with the same
`git archive` as `deploy_vps.md` section 3, so they sit in `/tmp/gns`:

```bash
install -d -m 755 /opt/internalgns-backup
install -m 755 /tmp/gns/scripts/backup.sh /tmp/gns/scripts/restore.sh /opt/internalgns-backup/
install -m 644 /tmp/gns/scripts/backup-lib.sh /opt/internalgns-backup/
install -d -m 700 /var/backups/internalgns
```

`/etc/internalgns/backup.env` (mode 600):

```ini
BACKUP_ROOT=/var/backups/internalgns
# Dead-man switch, optional but recommended (see Alerts)
BACKUP_PING_URL=https://hc-ping.com/<uuid>
```

The timer runs at 01:30 WIB whatever the host clock is set to, and
`Persistent=true` catches up on a run missed while the host was down.

```ini
# /etc/systemd/system/internalgns-backup.service
[Unit]
Description=InternalGNS nightly backup
Requires=internalgns-postgres.service internalgns-minio.service
After=internalgns-postgres.service internalgns-minio.service

[Service]
Type=oneshot
EnvironmentFile=/etc/internalgns/backup.env
ExecStart=/opt/internalgns-backup/backup.sh
```

```ini
# /etc/systemd/system/internalgns-backup.timer
[Unit]
Description=InternalGNS nightly backup at 01:30 WIB

[Timer]
OnCalendar=*-*-* 01:30:00 Asia/Jakarta
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
systemctl daemon-reload
systemctl enable --now internalgns-backup.timer
systemctl start internalgns-backup.service      # first run now
journalctl -u internalgns-backup.service -n 20  # ends with "backup ok: ..."
```

Both are plain systemd units, not Quadlet, so `enable` applies. From a
checkout, `make backup` runs the same script.

## Alerts

`BACKUP_PING_URL` turns the job into a dead-man switch. The script calls
`<url>/start` when it begins, `<url>` on success and `<url>/fail` on any
failure, the disk guard included. healthchecks.io uses exactly these suffixes
on its free plan. Set the check's period to 1 day and its grace to 2
hours, and give the URL without a trailing slash. Without it the only signal
is `journalctl`.

## Off-Box Copy (Not Automated Yet)

Every copy above is on the same disk as the data. It covers a deleted volume,
a bad migration or a deleted row, not the loss of the disk or the VPS. Once a
second location exists, run restic after the backup, for example as a second
`ExecStart=` line:

```bash
# once: restic -r sftp:backup@<other-host>:/srv/restic/internalgns init
restic -r sftp:backup@<other-host>:/srv/restic/internalgns backup /var/backups/internalgns/daily
restic -r sftp:backup@<other-host>:/srv/restic/internalgns forget --keep-daily 7 --keep-weekly 4 --prune
```

Keep the restic password off the VPS, for example in the company password
manager.

## Restore Rehearsal (Monthly, and Before a Risky Deploy)

Restore the newest snapshot next to production, into a new database and a new
bucket, and compare it with the manifest. Production data is only read.

```bash
set -a; . /etc/internalgns/backup.env; set +a
SNAP=$(ls -d "$BACKUP_ROOT"/daily/*/ | tail -1)
/opt/internalgns-backup/restore.sh "$SNAP" gns_restore_check restore-rehearsal
```

`restore.sh` verifies `SHA256SUMS` first. It refuses a database that already
exists and a bucket that is not empty, both before writing anything. After
loading, it prints a `diff` wherever the restored row counts, object counts or
bytes differ from `postgres.counts` and `minio.counts`, and exits with an error. A
good run ends with:

```
restore ok: 22 tables, 24806 rows, 73 objects, 130194 bytes
```

Clean up the same day, or the next backup copies the rehearsal bucket too:

```bash
podman exec internalgns-postgres sh -c 'dropdb -U "$POSTGRES_USER" gns_restore_check'
podman exec internalgns-minio sh -c 'mcli alias set l http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && mcli rb --force l/restore-rehearsal'
```

Add the date and the `restore ok` line to the log below.

## Disaster Restore

For when the volumes are gone or unusable.

1. Install the units and config as in `deploy_vps.md` sections 2 and 3. Use
   the tag the backup was taken on, or a newer tag: the api migrates forward
   on boot, never back.
2. Start only the data services, and stop the api and web if they run:

   ```bash
   systemctl stop internalgns-api.service internalgns-web.service
   systemctl start internalgns-postgres.service internalgns-minio.service
   ```

3. Drop the empty database Postgres created on first start:
   `podman exec internalgns-postgres sh -c 'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB"'`.
4. Restore into that name. Without a bucket argument, objects go back to their
   own buckets:

   ```bash
   /opt/internalgns-backup/restore.sh <snapshot> "$(podman exec internalgns-postgres printenv POSTGRES_DB)"
   ```

5. Start the stack with `systemctl start internalgns-caddy.service` (on a
   host that never ran a deploy, run `scripts/deploy.sh <tag>` from your
   machine after it), then check `https://<API_HOST>/readyz`, log in, and open
   a quotation PDF and a client logo.

Never run the orphan-blob sweeper with deletion on
(`orphan-blobs --dry-run=false`) against a database restored from an older
backup. Objects uploaded after that backup have no row in it, so the sweeper
would delete exactly the files the database is missing. Take a fresh backup of
the restored system first, and review a dry run before any purge.

MinIO object metadata such as Content-Type is not kept. The api derives the
type from the allow-listed file extension when it serves a download.

## Rehearsal Log

| Date | Where | Result |
|---|---|---|
| 2026-09-25 to 2026-09-26 | Local Docker stacks, before the move to Podman | Backup and rehearsal restore matched on every table and bucket, and a disaster restore served login, a quotation PDF and a client logo |
| (first run) | Podman VPS | pending |
