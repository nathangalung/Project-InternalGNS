# Deploy to the VPS

Production runs on a single AlmaLinux 10 VPS as rootful Podman containers managed
by systemd through Quadlet units. Caddy terminates TLS and routes the 2
hostnames. Backups are in `backup_restore.md`.

Files in the repository:

| Path | Purpose |
|---|---|
| `deploy/quadlet/` | Networks, volumes and containers, installed to `/etc/containers/systemd/` |
| `deploy/caddy/Caddyfile` | Edge config, installed to `/etc/internalgns/Caddyfile` |
| `deploy/env/*.env.example` | Templates for `/etc/internalgns/{postgres,minio,api,caddy}.env` |
| `scripts/deploy.sh` | Moves the api and web to a release tag over SSH |
| `.github/workflows/release.yml` | Builds, scans and publishes the images |
| `compose.dev.yml` | Local development only, never used on the server |

## Topology

| Unit | Container | Role |
|---|---|---|
| `internalgns-postgres.service` | `internalgns-postgres` | Postgres 18, volume `internalgns_pgdata` |
| `internalgns-minio.service` | `internalgns-minio` | MinIO (Silo fork), volume `internalgns_minio` |
| `internalgns-api.service` | `internalgns-api` | Go API on :8080 |
| `internalgns-web.service` | `internalgns-web` | nginx serving the SPA on :80 |
| `internalgns-caddy.service` | `internalgns-caddy` | Caddy on 80, 443 and 443/udp |

The networks:

- `internalgns` is internal (no internet): Postgres, MinIO and the API.
- `internalgns-edge`: Caddy, the API and the web.

Only Caddy publishes ports. Postgres and MinIO are unreachable from outside.

Startup order comes from the units. The api `Wants` and starts after
`internalgns-postgres` and `internalgns-minio`. It is not `Requires`, which would leave the
api stopped for good after a failed start of either. An api that finds no
database exits and systemd starts it again every 5 seconds until it connects.
Stop the api before you stop Postgres or MinIO by hand, since a restarting api
starts them again. Caddy `Wants` the api and web and starts after them. Every
container with a health check uses `Notify=healthy`, so systemd treats it
as started only once it is healthy. CPU and memory limits are set with
`PodmanArgs`. Every unit has `WantedBy=multi-user.target`, so it starts
at boot. Quadlet units are generated, so `systemctl enable` is not used.

The api and web units carry no `Image=`. `scripts/deploy.sh` writes it to
`/etc/containers/systemd/internalgns-<svc>.container.d/10-image.conf`. Until
the first deploy both services do not exist.

## Section 1. Publish a Release

`VITE_API_URL` is baked into the web image, so set it before the first tag:
GitHub repo settings, Variables, Actions, `VITE_API_URL` =
`https://<API_HOST>/api/v1`. It must match `API_HOST` in `caddy.env` exactly,
because the content policy's `connect-src` names that host.

```bash
git checkout main && git pull
git tag v0.4.0
git push origin v0.4.0
```

After `ci` passes on the tag push, `release.yml` does this for each image:

1. `podman build`, then `podman save` to an archive.
2. Trivy scans the archive and fails on a fixed CRITICAL or HIGH finding.
   Nothing is pushed before the scan passes.
3. Pushes `ghcr.io/<owner>/internalgns-{api,web}:vX.Y.Z` and `:sha-<short>`,
   and fails if the tags got different digests.
4. Attests build provenance and a CycloneDX SBOM to that digest.

There is no `latest` tag. To rebuild a release (for base image patches), run
the `release` workflow by hand from `main` with the tag. It refuses a tag that
is not `vX.Y.Z`, does not exist, or has no successful `ci` run for its push,
and overwrites that tag's images.

## Section 2. Prepare the Server (Once)

`deploy/host/setup.sh` does sections 2 and 3 in a single idempotent run: packages,
timezone, SELinux enforcing, an admin user with key-only SSH on port 2222
(`ADMIN_USER`, `SSH_PORT`), firewalld, persistent journald, security updates
through dnf-automatic, then the units, Caddyfile, backup scripts and the backup
timer. Env files are written from the templates only when missing, so a rerun
keeps your values. Run it as root from the archive of the release you deploy,
and again with each release that changes `deploy` or `scripts`:

```bash
git archive v0.4.0 deploy scripts | ssh <user>@<vps> 'rm -rf /tmp/gns && mkdir /tmp/gns && tar -x -C /tmp/gns'
ssh <user>@<vps> 'sudo bash /tmp/gns/deploy/host/setup.sh'
```

The rest of sections 2 and 3 lists what it does by hand.

DNS: point an `A` record for each of `WEB_HOST` and `API_HOST` at the VPS.
Caddy cannot get certificates until both resolve.

Run as root on the server:

```bash
dnf install podman
firewall-cmd --permanent --add-service=http --add-service=https
firewall-cmd --permanent --add-port=443/udp   # HTTP/3
firewall-cmd --reload
```

AlmaLinux 10 ships Podman 6.1. `podman-compose` is not needed. SELinux stays
enforcing: the Caddyfile mount is relabelled with `:Z` and the backup mounts
with `:z`.

If the GHCR packages are private, log in once with a token that has
`read:packages`. The default root auth file is under `/run` and is lost at
reboot, so write it to root's config directory:

```bash
podman login --authfile /root/.config/containers/auth.json ghcr.io
```

The SSH user that runs `scripts/deploy.sh` needs passwordless sudo, since the
script runs `sudo -n`.

## Section 3. Install Units and Config

Copy the files of the release you deploy from your machine:

```bash
# on your machine, repository root
git archive v0.4.0 deploy scripts | ssh <user>@<vps> 'rm -rf /tmp/gns && mkdir /tmp/gns && tar -x -C /tmp/gns'
```

On the server, as root:

```bash
install -m 644 /tmp/gns/deploy/quadlet/* /etc/containers/systemd/
install -d -m 700 /etc/internalgns
for f in postgres minio api caddy; do
  install -m 600 /tmp/gns/deploy/env/$f.env.example /etc/internalgns/$f.env
done
install -m 644 /tmp/gns/deploy/caddy/Caddyfile /etc/internalgns/Caddyfile
```

Fill every value in the 4 env files:

- `postgres.env`: database name, user and a strong password.
- `minio.env`: root user and password.
- `api.env`: `DATABASE_URL` with the same user and password as
  `postgres.env`, `MINIO_ACCESS_KEY` and `MINIO_SECRET_KEY` with the same pair
  as `minio.env`, `JWT_SECRET`, the superadmin, `CORS_ALLOWED_ORIGINS`
  (`https://<WEB_HOST>`), the Coretax seller and the PDF fields.
- `caddy.env`: `ACME_EMAIL`, `API_HOST`, `WEB_HOST`.

```bash
openssl rand -hex 32                 # JWT_SECRET
openssl rand -base64 24 | tr -d /=+  # passwords
```

The api checks its config at start and exits with `load config` in its log
when a value is missing or a template. It refuses:

- a `JWT_SECRET` shorter than 32 bytes, the template or the dev value
- a missing, template or dev `SUPERADMIN_PASSWORD`
- a `CORS_ALLOWED_ORIGINS` that is empty, contains `*`, or holds anything but
  exact origins (`https://host`, no path, no trailing slash)
- `minioadmin` or `CHANGE_ME` as the MinIO user or password
- an empty or `-` `PDF_BANK_ACCOUNT_NO`, or a template `PDF_INVOICE_SIGNER_NAME`

Install the nightly backup now, before real data goes in
(`backup_restore.md`).

## Section 4. First Start

On the server:

```bash
systemctl daemon-reload
systemctl start internalgns-caddy.service
```

The api and web units do not exist yet, so this starts only Caddy, which
requests its certificates. Then deploy the release from your machine
(section 6):

```bash
DEPLOY_SSH=<user>@<vps> scripts/deploy.sh v0.4.0
```

Restarting the api pulls in Postgres and MinIO. On boot the api runs the
embedded goose migrations, creates its 6 buckets (`po-docs`,
`client-logos`, `vendor-logos`, `item-images`, `invoice-attachments`,
`purchase-receipts`) and, on the first boot, the superadmin from `SUPERADMIN_*`. From now on
`systemctl start internalgns-caddy.service` brings up the whole stack.

Then:

1. Open `https://<WEB_HOST>` and log in as the superadmin.
2. Change the superadmin password at once.
3. Load the units, which products and quotation lines need. The seed is
   idempotent. From the repository root on your machine:

   ```bash
   ssh <user>@<vps> 'sudo -n podman exec -i internalgns-postgres sh -c "PGCLIENTENCODING=UTF8 psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -v ON_ERROR_STOP=1"' \
     < apps/api/db/seeds/01_master.sql
   ```

   Load no other seed on production. Historical data goes in only through
   `docs/historical_data_import.md`.

## Section 5. Smoke Checklist

| Check | Expected |
|---|---|
| `curl https://<API_HOST>/healthz` | `200 ok` |
| `curl https://<API_HOST>/readyz` | `200` (database reachable) |
| `curl -sI https://<API_HOST>/healthz` | `strict-transport-security: max-age=31536000` |
| `curl -sI https://<WEB_HOST>/login` | `strict-transport-security` and `content-security-policy` (not `-report-only`) |
| `curl -sI http://<WEB_HOST>/login` | `308`, `location: https://<WEB_HOST>/login` |
| `curl -sI http://<API_HOST>/healthz` | `308`, `location: https://<API_HOST>/healthz` |
| Log in as superadmin | dashboard opens |
| Reload a signed-in page | still signed in |
| Upload a client logo | the logo shows |
| Export a quotation PDF | signer and bank fields present |
| Refresh from a foreign origin (below) | `403`, no `set-cookie` |

`/healthz` and `/readyz` sit at the API host root, not under `/api/v1`.

```bash
curl -si -X POST https://<API_HOST>/api/v1/auth/refresh \
  -H 'Origin: https://evil.example' -H 'X-GNS-CSRF: 1' | head -1
```

## Section 6. Deploy a Release

Run the section 7 checks first. Then, from your machine:

```bash
DEPLOY_SSH=<user>@<vps> scripts/deploy.sh v0.5.0
# add DEPLOY_SSH_PORT=<port> when sshd is not on 22
```

`DEPLOY_SSH` and `DEPLOY_SSH_PORT` can live in `.deploy.local` at the repo
root (gitignored). Values in the environment win. `GHCR_OWNER` overrides the
image owner.

The script refuses a tag that is not `vX.Y.Z`. On the server it pulls both
images first, so a missing tag changes nothing. It then writes the 2
`10-image.conf` drop-ins, prints the old and new image of each, runs
`systemctl daemon-reload` and restarts the api, then the web. Each restart
waits for the container to be healthy. It ends with `systemctl is-active` for
the api, web and Caddy, which fails the script if any of them is down.

A deploy restarts the api in place. Expect a short outage while the old
container drains (up to 80 s) and the new container passes its health check.

Changing a unit (for example a new Postgres or Silo pin) is not a release.
Copy the units again as in section 3, then:

```bash
systemctl daemon-reload
systemctl restart internalgns-minio.service   # the unit that changed
```

After editing `/etc/internalgns/Caddyfile`, run
`systemctl reload internalgns-caddy.service`. Keep it equal to
`deploy/caddy/Caddyfile`, which the CSP test reads. A file with an error makes
the reload fail, and Caddy keeps serving the last good config.

### Renaming the Server Units (v0.46.0)

Only for the release that renames `gns-postgres` and `gns-minio`. The
data volumes and networks keep their names, so no data moves. The api is down
from step 2 to step 7. Run it after working hours. Ask everyone to save open
work first and to reload the page after the deploy, since a tab opened before it
can no longer search products.

The old and the new units use the same volumes. Never have both installed: a
reboot or the nightly backup would start 2 Postgres servers on the same data
folder. So do not run `deploy/host/setup.sh` from v0.46.0 before step 3 is
done. Until step 2 the section 7 checks need the old names: `gns-postgres`,
and `/opt/internalgns-ops` for the scripts.

Copy the release files to `/tmp/gns` with the `git archive` command of section
3 and the tag `v0.46.0`. Then, as root on the server:

1. Pull the new images while the old units still run, so a pull problem shows
   before anything stops. Each line must print an image ID:

   ```bash
   grep -h '^Image=' /tmp/gns/deploy/quadlet/*.container | cut -d= -f2- | xargs -n1 podman pull -q
   ```

   Take a backup and pin it as in section 7, Just Before Deploy. Confirm
   `backup ok` before you go on. Keep a copy of every file the next steps
   change:

   ```bash
   OLD=/root/before-v0.46.0
   mkdir -m 700 "$OLD"
   cp -a /etc/containers/systemd /etc/internalgns/api.env \
     /etc/systemd/system/internalgns-backup.service /opt/internalgns-ops "$OLD"/
   podman exec gns-postgres sh -c 'psql -At -U "$POSTGRES_USER" "$POSTGRES_DB" -c "SELECT count(*) FROM quotations"'
   ```

2. Stop the api and web, then the old units:

   ```bash
   systemctl stop internalgns-backup.timer internalgns-api.service internalgns-web.service
   systemctl stop gns-postgres.service gns-minio.service
   ```

3. Remove the 2 old unit files, then install the new units:

   ```bash
   rm /etc/containers/systemd/gns-postgres.container /etc/containers/systemd/gns-minio.container
   install -m 644 /tmp/gns/deploy/quadlet/* /etc/containers/systemd/
   ```

4. Change the 2 host names and the 2 PDF keys in `api.env`. A PDF key left
   under its old name is ignored, and the api prints its default instead:

   ```bash
   sed -i -e 's/@gns-postgres:/@internalgns-postgres:/' \
     -e 's/^MINIO_ENDPOINT=gns-minio:/MINIO_ENDPOINT=internalgns-minio:/' \
     -e 's/^PDF_SIGNER_NAME=/PDF_INVOICE_SIGNER_NAME=/' \
     -e 's/^PDF_BANK_ACCOUNT_NM=/PDF_BANK_ACCOUNT_NAME=/' /etc/internalgns/api.env
   # Expected: DATABASE_URL, MINIO_ENDPOINT, PDF_INVOICE_SIGNER_NAME, PDF_BANK_ACCOUNT_NAME.
   grep -E '@internalgns-postgres:|^MINIO_ENDPOINT=internalgns-minio:|^PDF_INVOICE_SIGNER_NAME=|^PDF_BANK_ACCOUNT_NAME=' \
     /etc/internalgns/api.env | cut -d= -f1
   # Expected: nothing. Remove any line it prints.
   grep -E '^(PG|MINIO)_CONTAINER=' /etc/internalgns/backup.env
   ```

5. Move the backup scripts and install the new scripts and backup unit:

   ```bash
   mv /opt/internalgns-ops /opt/internalgns-backup
   install -m 755 /tmp/gns/scripts/backup.sh /tmp/gns/scripts/restore.sh /opt/internalgns-backup/
   install -m 644 /tmp/gns/scripts/backup-lib.sh /opt/internalgns-backup/
   install -m 644 /tmp/gns/deploy/systemd/* /etc/systemd/system/
   restorecon -R /etc/containers/systemd /etc/internalgns /opt/internalgns-backup \
     /etc/systemd/system/internalgns-backup.*
   ```

6. Load the units, start Postgres and MinIO, and check that the data is there.
   Do not start the api: its unit still names the old image.

   ```bash
   systemctl daemon-reload
   systemctl start internalgns-postgres.service internalgns-minio.service
   systemctl is-active internalgns-postgres.service internalgns-minio.service
   # Expected: the count step 1 printed.
   podman exec internalgns-postgres sh -c 'psql -At -U "$POSTGRES_USER" "$POSTGRES_DB" -c "SELECT count(*) FROM quotations"'
   ```

7. From your machine, `scripts/deploy.sh v0.46.0`. It starts the api and web.
   Then run the section 5 checklist, and look at the signer and the bank
   account name on an invoice PDF.
8. On the server, run a backup with the new names and start its timer again:

   ```bash
   systemctl start internalgns-backup.service
   journalctl -u internalgns-backup.service -n 20   # ends with "backup ok: ..."
   systemctl start internalgns-backup.timer
   podman ps --format '{{.Names}}'                  # 5 names, all internalgns-
   ```

To go back: if the v0.46.0 api has started, its migrations ran, so first do
steps 1 to 6 of section 8 while the new units still run. Then put the old files
back:

```bash
OLD=/root/before-v0.46.0
systemctl stop internalgns-backup.timer internalgns-api.service internalgns-web.service
systemctl stop internalgns-postgres.service internalgns-minio.service
rm -f /etc/containers/systemd/internalgns-postgres.container /etc/containers/systemd/internalgns-minio.container
cp -a "$OLD"/systemd/. /etc/containers/systemd/
cp -a "$OLD"/api.env /etc/internalgns/
cp -a "$OLD"/internalgns-backup.service /etc/systemd/system/
rm -rf /opt/internalgns-backup
cp -a "$OLD"/internalgns-ops /opt/
restorecon -R /etc/containers/systemd /etc/internalgns /opt/internalgns-ops \
  /etc/systemd/system/internalgns-backup.*
systemctl daemon-reload
systemctl start gns-postgres.service gns-minio.service internalgns-backup.timer
```

Then, from your machine, `scripts/deploy.sh <old tag>`. Remove
`/root/before-v0.46.0` once the release has run well, since it holds a copy of
the secrets in `api.env`.

## Section 7. Pre-Deploy Checks

Run these before every deploy that carries migrations.

### Migration Order

- Versions 00049, 00058 and 00060 are retired. They must never be created. Goose skips
  the gaps.
- Goose runs without out-of-order, so deploy only release tags, never an
  image built from a branch with migrations missing below its highest.

Read-only checks against production:

```bash
podman exec -it internalgns-postgres sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB"'
```

```sql
BEGIN READ ONLY;
-- Expected: 0 rows.
SELECT version_id FROM goose_db_version WHERE version_id IN (49, 58, 60);
-- Expected: the last migration of the running tag.
SELECT max(version_id) FROM goose_db_version WHERE is_applied;
ROLLBACK;
```

A retired version in the table means an unmerged build ran. Stop and restore
the last good backup.

### Migration Dry Run on a Restored Copy

Restore last night's snapshot into a throwaway database and bucket, then run
the new image's `-bootstrap` (migrate, seed the superadmin, exit) against it.
Production data is only read. As root on the server:

```bash
set -a; . /etc/internalgns/backup.env; set +a
NEW_IMAGE=ghcr.io/<owner>/internalgns-api:<new tag>
SNAP=$(ls -d "$BACKUP_ROOT"/daily/*/ | tail -1)
/opt/internalgns-backup/restore.sh "$SNAP" gns_predeploy predeploy-check

podman pull "$NEW_IMAGE"
PGUSER=$(podman exec internalgns-postgres printenv POSTGRES_USER)
PGPASSWORD=$(podman exec internalgns-postgres printenv POSTGRES_PASSWORD)
DATABASE_URL="postgres://$PGUSER:$PGPASSWORD@127.0.0.1:5432/gns_predeploy?sslmode=disable" \
JWT_SECRET=$(openssl rand -hex 32) SUPERADMIN_PASSWORD=$(openssl rand -hex 16) \
podman run --rm --network container:internalgns-postgres --read-only --tmpfs /tmp -e HOME=/tmp \
  -e DATABASE_URL -e JWT_SECRET -e SUPERADMIN_PASSWORD "$NEW_IMAGE" -bootstrap
# Expected: "bootstrap done" and exit 0.
```

The read-only checks above, against `gns_predeploy`, should then show the new
max version. Clean up with the rehearsal cleanup in `backup_restore.md`, using
`gns_predeploy` and `predeploy-check`. A failed dry run means production would
fail the same way on boot. Fix the release, not the database.

### Image Pulls

A registry can withdraw an image (MinIO did). Confirm every pinned image still
pulls:

```bash
grep -h '^Image=' /etc/containers/systemd/*.container | cut -d= -f2- | xargs -n1 podman pull -q
```

Each line must print an image ID, not `denied` or `manifest unknown`. The api
and web images are checked by `deploy.sh` itself.

### Just Before Deploy

1. Take a backup now: `systemctl start internalgns-backup.service`, then
   confirm `backup ok` in `journalctl -u internalgns-backup.service`.
2. Note the running tag (`cat /etc/containers/systemd/internalgns-api.container.d/10-image.conf`)
   and pin that snapshot outside `daily/`, where retention would prune it:

   ```bash
   SNAP=$(ls -d /var/backups/internalgns/daily/*/ | tail -1)
   mkdir /var/backups/internalgns/predeploy-<new tag> &&
     cp -al "$SNAP"/. /var/backups/internalgns/predeploy-<new tag>/
   ```

   `File exists` means an earlier try pinned a snapshot under this tag. Rename
   that folder, then run the command again.

Every later snapshot carries the new schema, so the rollback target is this
pair, not the tag alone.

## Section 8. Rollback

Migrations only go forward, and an older image can break on a newer schema
(an image from before 00066 cannot log anyone in on a migrated database).
Prefer a fix-up release. A rollback restores the pinned snapshot and deploys
the old tag on it, so it discards everything written since that backup,
filed invoices included. Step 2 keeps a copy of that work, and operations
decides how each document written after the deploy is handled, since a filed
invoice is never restated.

Restoring rewinds the numbering. Quotation, delivery-note and invoice numbers
come from a counter per type and year in `doc_counters`, and client numbers
from `company_client_number_seq`. Without step 3 and step 6 the first document
after the rollback would reuse a number already filed with a client or DJP.
A PO's number is the client's own and needs no counter.

Run as root on the server:

```bash
set -a; . /etc/internalgns/backup.env; set +a
SNAP=/var/backups/internalgns/predeploy-<failed tag>/
NUM=$BACKUP_ROOT/numbering-<failed tag>
PG=internalgns-postgres; MINIO=internalgns-minio
q() { podman exec -i "$PG" sh -c 'exec psql -X -q -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' sh "$@"; }

# Step 1. Stop the writers.
systemctl stop internalgns-api.service internalgns-web.service

# Step 2. Back up what the failed release wrote. Confirm "backup ok" in journalctl.
systemctl start internalgns-backup.service

# Step 3. Save the counters and the top version of each quotation chain.
#    Stop if a command fails. If the failed release never started
#    (its migrations failed), nothing was numbered: skip 3 and 6.
q -c "COPY (SELECT doc_type, year, last_seq FROM doc_counters) TO STDOUT" >"$NUM.tsv"
q -F ' ' -c "SELECT last_value, is_called FROM company_client_number_seq" >"$NUM.seq"
q -c "COPY (SELECT min(id), regexp_replace(quotation_no, ' Rev\.[0-9]+\$', ''), max(version)
  FROM quotations GROUP BY 2) TO STDOUT" >"$NUM.rev"

# Step 4. Empty what restore.sh refuses to overwrite: the database and the
#    snapshot's buckets. The restore and the api's boot recreate buckets.
DB=$(podman exec "$PG" printenv POSTGRES_DB)
podman exec "$PG" sh -c 'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
for b in $(ls "$SNAP/minio"); do
  podman exec "$MINIO" sh -c 'mcli alias set l http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && mcli rb --force "l/$1"' sh "$b"
done

# Step 5. Restore. The last line reads "restore ok: ...".
/opt/internalgns-backup/restore.sh "$SNAP" "$DB"

# Step 6. Raise the counters to the saved values, never lower. It prints each
#    counter it raised, or that the restored release has no doc_counters,
#    and each quotation revised after the deploy.
raise() {
  read -r last called <"$NUM.seq"
  { printf '%s\n' 'BEGIN;' \
      'CREATE TEMP TABLE seen (doc_type text, year int, last_seq int);' \
      'COPY seen FROM STDIN;'
    cat "$NUM.tsv"
    printf '%s\n' '\.' 'CREATE TEMP TABLE revs (base_id bigint, base text, version int);' \
      'COPY revs FROM STDIN;'
    cat "$NUM.rev"
    printf '%s\n' '\.'
    cat <<SQL
DO \$\$
DECLARE r record;
BEGIN
  IF to_regclass('public.doc_counters') IS NULL THEN
    RAISE NOTICE 'doc_counters missing: run raise again after 00098 is deployed';
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'doc_counters'
               AND column_name = 'year') THEN
    FOR r IN
      INSERT INTO doc_counters AS d (doc_type, year, last_seq)
      SELECT doc_type, year, last_seq FROM seen
      -- Before 00143 no PB counter.
      WHERE doc_type <> 'PB' OR to_regclass('public.purchases') IS NOT NULL
      ON CONFLICT (doc_type, year) DO UPDATE
        SET last_seq = EXCLUDED.last_seq, updated_at = now()
        WHERE EXCLUDED.last_seq > d.last_seq
      RETURNING d.doc_type, d.year, d.last_seq
    LOOP
      RAISE NOTICE '% % counter raised to %', r.doc_type, r.year, r.last_seq;
    END LOOP;
  ELSE
    FOR r IN
      UPDATE doc_counters d SET last_seq = s.last_seq, updated_at = now()
      FROM (SELECT doc_type, max(last_seq) AS last_seq FROM seen GROUP BY 1) s
      WHERE s.doc_type = d.doc_type AND s.last_seq > d.last_seq
      RETURNING d.doc_type, d.last_seq
    LOOP
      RAISE NOTICE '% counter raised to %', r.doc_type, r.last_seq;
    END LOOP;
  END IF;
END
\$\$;
SELECT 'client number sequence raised to ' || setval(r, last, called)
FROM (SELECT to_regclass('company_client_number_seq') AS r,
             $last AS last, '$called'::boolean AS called) x
WHERE r IS NOT NULL
  AND last + called::int > coalesce(pg_sequence_last_value(r) + 1, 1);
COMMIT;
SELECT 'revised after the deploy ' || cur.base || ' (sent as ' || r.base || ')'
FROM revs r
JOIN (SELECT min(id) AS base_id,
             regexp_replace(quotation_no, ' Rev\.[0-9]+$', '') AS base,
             max(version) AS version
      FROM quotations GROUP BY 2) cur USING (base_id)
WHERE cur.version < r.version;
SQL
  } | q
}
raise
```

7. From your machine, `scripts/deploy.sh <old tag>`. The restored schema is
   what that image last ran, so nothing migrates. The script starts the
   stopped api and web.
8. Check `https://<API_HOST>/readyz`, log in, and open a quotation PDF and a
   client logo. Login writes a refresh token, which is what a tag-only
   rollback breaks.

A revision takes its number from the quotation it revises (`Rev.<n>`), not
from a counter, so no raise protects it. Do not revise a quotation that
`raise` listed as `revised after the deploy`: the next revision would reuse a
`Rev` number already sent. Issue a new quotation instead.

Targets older than the yearly counters need another step:

- Before 00098 there is no `doc_counters`, and `raise` changes no counter.
  When 00098 is deployed again it starts each counter at the highest
  new-format number left in the database, which no longer holds the failed
  release's. Keep `$NUM.tsv` and run `raise` again right after that deploy,
  before anyone issues a document. In a new shell, run the preamble first
  (the env file, `NUM`, `PG`, `q`) and paste the `raise` definition.
- From 00098 to 00100 there is a single counter per type across years, and `raise`
  lifts each to the highest saved year. Deploying 00101 again renumbers every
  document within its year, so documents written since the rollback can take
  numbers the failed release issued. Prefer a fix-up release. If it happens,
  run `raise` right after 00101 is deployed, before anyone issues a document,
  and compare the new numbers with the step 2 backup before sending any.
- Without `company_client_number_seq` (before 00056) the sequence line is
  skipped.

The database and the buckets come from the same snapshot, so the orphan-blob
warning in `backup_restore.md` does not apply here.

### Drill

Rehearse before the first deploy of a release that carries a new migration,
on a separate VM with the same units, never on production: the steps drop the
database and the buckets. Seed it from a dev database dump, never from
production data. Point `DEPLOY_SSH` at the VM.

1. Deploy the previous tag and seed it.
2. Run a backup and pin its snapshot, as in section 7.
3. Deploy the new tag and log in. Create a quotation for a seeded client. Add
   a client, create a quotation for it, and note both quotation numbers and
   the new client's number. Revise a seeded `sent` quotation. Record a
   purchase, so step 6 also meets a PB counter.
4. Run rollback steps 1 to 8 with `SNAP` at the pinned copy.
5. Create a quotation for the same seeded client, and add a new client.

The drill passes when:

- Login succeeds on the old tag.
- Both step 3 quotations are gone.
- Step 6 printed `Q <year> counter raised to`, `client number sequence raised
  to` and `revised after the deploy` for the quotation revised in step 3.
- Neither the step 5 quotation nor the step 5 client reuses a number from
  step 3.

## Section 9. Operations

| Task | How |
|---|---|
| Deploy | `scripts/deploy.sh vX.Y.Z` from your machine (section 6) |
| Rollback | section 8, never a tag alone |
| Status | `systemctl status internalgns-api.service`, `podman ps` |
| Logs | `journalctl -u internalgns-api` (also `-web`, `-caddy`, `internalgns-postgres`, `internalgns-minio`) |
| Restart | `systemctl restart internalgns-api.service` |
| DB shell | `podman exec -it internalgns-postgres sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB"'` |
| Buckets | `podman exec internalgns-minio sh -c 'mcli alias set l http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && mcli ls l'` |
| Orphan blob sweep | `podman exec internalgns-api /app/orphan-blobs --dry-run`, never purge against a restored older database |
| Backup, restore | `backup_restore.md` |
| Web UI (optional) | `dnf install cockpit-podman`, `systemctl enable --now cockpit.socket` |

The MinIO console is not exposed.

## Section 10. Monitoring

`Restart=always` restarts a container that exits. The api and web containers
are also killed and restarted after 3 failed health checks. The api check
needs Postgres, so an api that keeps restarting often means the database is
down. Nothing acts on an unhealthy Postgres or MinIO, and Caddy has no health
check. Watch from outside the VPS (UptimeRobot, or Uptime Kuma
on another machine):

- `https://<API_HOST>/readyz` every 1 to 5 minutes. It answers 200 only when
  the API reaches Postgres, so it covers Caddy, the API and the database.
- `https://<WEB_HOST>/healthz` at the same interval.
- Alert after 2 consecutive failures.

`/readyz` does not check MinIO. A MinIO outage shows as failed uploads and as
`unhealthy` in `podman ps --filter health=unhealthy`. The backup job's
dead-man switch covers missed backups and a disk over 85% full.

## Section 11. Security Headers

Caddy is the only layer that terminates TLS, so it sets the edge headers
(`deploy/caddy/Caddyfile`):

- Automatic HTTPS from Let's Encrypt, using `ACME_EMAIL`, and a redirect from
  `http://` to `https://` on both hosts.
- `Strict-Transport-Security: max-age=31536000` on both hosts, with no
  `includeSubDomains` or `preload`.
- An enforced `Content-Security-Policy` on the web host. It allows the SPA's
  own scripts, styles and fonts, `blob:` and `data:` images, `blob:` frames
  (the PO file preview) and `https://<API_HOST>` for API calls. The API sends
  its own `default-src 'none'` policy. The Caddyfile is the only copy of the
  web policy, since policies set by 2 layers would intersect.

The whole Playwright suite runs under this policy. `make e2e-csp` and the CI
e2e job read it from `deploy/caddy/Caddyfile`, with the local API in
`connect-src`, and fail on any violation. A change that loads something new
fails there first. Fix the cause or widen only the directive it names, and
never add `'unsafe-inline'` or `'unsafe-eval'`.

If users report an unstyled or dead screen after a deploy, DevTools shows
`Refused to ... because it violates the following Content Security Policy
directive`. To stop enforcing in an emergency, rename the header to
`Content-Security-Policy-Report-Only` in `/etc/internalgns/Caddyfile`, run
`systemctl reload internalgns-caddy.service`, and make the same change on
`main`.

## Section 12. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `deploy.sh` fails at `podman pull` | Tag not published yet, or private packages without a login (section 2) |
| `internalgns-api.service` not found | No drop-in yet. Run `scripts/deploy.sh` |
| api exits with `load config` | A section 3 value is missing, a template, or `minioadmin`. The log names it |
| api restarts in a loop | `journalctl -u internalgns-api`, usually Postgres is down (`systemctl status internalgns-postgres.service`), a migration failed or `DATABASE_URL` does not match `postgres.env` |
| No certificate | DNS does not resolve to the VPS yet, or ports 80 and 443 are closed in firewalld. `journalctl -u internalgns-caddy` names it |
| Browser refuses every API call | `VITE_API_URL` does not match `https://<API_HOST>/api/v1`. Fix the variable and rebuild the release |
| Login 401 right after the first deploy | Superadmin not created. Look for `bootstrap superadmin` in the api log |
| Postgres out of memory on a large import | Raise `--memory` in `PodmanArgs` of `internalgns-postgres.container`, reinstall the unit, `daemon-reload`, restart |
| Disk full | `du -sh /var/backups/internalgns /var/lib/containers`, then the orphan sweep dry run |
