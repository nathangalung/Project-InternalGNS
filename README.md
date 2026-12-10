# InternalGNS

Internal operations and finance tool for PT Global Niaga Sakti. It runs the
quotation, purchase order and invoice flow and exports tax documents for
Indonesian Coretax.

## Stack

- **Frontend**: React 19, strict TypeScript, Vite 8, Tailwind CSS v4,
  TanStack Router (file-based) and TanStack Query. Bun, Biome, Vitest,
  Playwright.
- **Backend**: Go 1.27 modular monolith with chi v5, pgx v5, goose v3
  (embedded migrations), JWT (HS256) with bcrypt, and hand-written SQL loaded
  from `db/queries`. PDFs render through lualatex; spreadsheets through
  excelize.
- **Database**: PostgreSQL 18 with `pg_trgm`, GENERATED STORED totals,
  row-version triggers for optimistic locking, and plpgsql functions for the
  status machines and document numbers.
- **Infra**: Podman Compose for dev. Production is one AlmaLinux VPS running
  rootful Podman containers from Quadlet units, with Caddy for automatic
  HTTPS and MinIO for uploaded files.

`CLAUDE.md` holds the conventions, the status model and the testing rules.

## Layout

```
apps/
  web/                React SPA (Vite, Bun)
    e2e/              Playwright suite
  api/                Go API
    cmd/              api, orphan-blobs, pdfsmoke
    internal/         feature packages + shared
    db/migrations/    goose schema history
    db/queries/       named SQL, loaded at startup
    db/functions/     current body of every database function
    db/seeds/         master and historical data (dev only)
    db/import/        Excel-to-seed tool (uv)
    templates/        LaTeX templates, fonts, Coretax workbook
docs/                 deploy, backup, architecture, ERD, audits
deploy/               Quadlet units, Caddyfile, env templates
scripts/              deploy.sh, backup.sh, restore.sh
compose.dev.yml       dev stack
Makefile              every task; `make help` lists them
```

## Run locally

### 1. Prerequisites

| Tool | Version | Notes |
|------|---------|-------|
| Go | 1.27+ | https://go.dev/dl/ |
| Bun | 1.3+ | `curl -fsSL https://bun.sh/install \| bash` |
| Podman | with `podman compose` | runs Postgres, MinIO and pgweb |
| Make | any | Windows: use WSL2 |
| psql | 14+ | seeds are loaded as raw SQL (`postgresql-client`) |
| lualatex | TeX Live | only for PDF export and the PDF layout tests |

`make setup` installs `goose` v3.30.2 with `go install` when it is missing.

### 2. First-time setup

```bash
make setup
```

It checks for `go`, `bun` and `podman`, copies `apps/api/.env.example` to
`apps/api/.env` and `apps/web/.env.example` to `apps/web/.env` when missing,
installs goose, and runs `go mod tidy` and `bun install`.

Then edit `apps/api/.env`:

- `JWT_SECRET`: the API refuses to start with the placeholder. Use
  `openssl rand -hex 32`.
- `SUPERADMIN_EMAIL` and `SUPERADMIN_PASSWORD`: the superadmin created on
  first boot. An existing account keeps its password when these change.

### 3. Database and dev data

```bash
make seed-dev
```

In order, it:

1. Starts Postgres (`compose.dev.yml`).
2. Runs `go run ./cmd/api -bootstrap`: applies every migration and creates
   the superadmin from `SUPERADMIN_*`.
3. Builds `03_historical.sql` on this machine (`make seed-sql`).
4. Loads every file in `apps/api/db/seeds/`:
   - `01_master.sql`: 41 units (Coretax UM codes) and 251 countries.
   - `03_historical.sql`: clients, contacts, vendors, products, the 2024 to
     2026 quotations, the client POs with their delivery notes and the
     invoices.

The historical seed carries client data, so it is never committed: it is
built from `Data/` and the decision files in `apps/api/db/import/local/`,
which exist only on the operator's machine (`apps/api/db/import/README.md`).
Without them `make seed-dev` stops and lists what is missing; run `make
migrate seed` for an empty database with the master data only.

The master seed is idempotent. `03_historical.sql` loads only into empty
business tables and refuses otherwise; `make reimport-dev` replaces the
business data of a local database with it in one transaction, keeping
users, units and countries. `make seed` loads only the master data.

### 4. Start

```bash
make dev
```

Starts Postgres and MinIO, then runs the API on http://localhost:8080 and the
SPA on http://localhost:5174. Vite proxies `/api` to the API. `Ctrl+C` stops
both.

### 5. Log in

Open http://localhost:5174 and sign in with `SUPERADMIN_EMAIL` and
`SUPERADMIN_PASSWORD` from `apps/api/.env`. Create operational and finance
users in Manajemen Pengguna.

`make stack-up` runs the API in a container instead, with the values in
`compose.dev.yml`. On a fresh volume that creates the superadmin
`admin@globalsakti.com` / `AdminGNS123!`; an account that already exists
keeps its password.

## Common commands

| Command | Purpose |
|---------|---------|
| `make help` | List every target |
| `make setup` | Prepare env files, tools and dependencies |
| `make db-up` / `make db-down` | Start or stop Postgres |
| `make deps-up` | Start Postgres and MinIO |
| `make db-logs` / `make db-shell` | Tail Postgres logs / open psql |
| `make db-ui` / `make db-ui-down` | pgweb on http://localhost:8081 |
| `make migrate` | Apply migrations and create the superadmin |
| `make migrate-up` / `migrate-status` / `migrate-down` | Raw goose commands |
| `make migrate-new NAME=xxx` | New migration file |
| `make db-functions-dump` | Refresh `db/functions` after a function change |
| `make seed` / `make seed-dev` | Master data only / migrate plus every seed |
| `make seed-build` / `make seed-sql` | Rebuild the historical seed from `Data/` and `db/import/local/` / only rewrite its SQL |
| `make check-reconcile` | Run the verification queries in `db/checks` |
| `make db-erd` | Regenerate `docs/erd/` with tbls |
| `make api` / `make web` / `make dev` | API, SPA, or both |
| `make stack-up` / `stack-down` / `stack-logs` / `ps` | Containerized dev stack |
| `make reset` | Remove the dev stack and its volumes |
| `make build` | API binary and web bundle |
| `make test` | Go tests, web typecheck and Vitest |
| `make test-api` | Go tests on the throwaway `gns_citest` database |
| `make test-web` | Web typecheck and Vitest |
| `make e2e` | Playwright against the running dev stack |
| `make cover` | Go and web coverage gates |
| `make lint` / `make lint-fix` | go vet, golangci-lint, Biome / auto-fix |
| `make fmt` / `make types` | Format / web typecheck |
| `make gen-types` | Regenerate `apps/web/src/types/generated.ts` from the Go DTOs |
| `make hooks-install` / `hooks-run` | pre-commit hooks |
| `make images` / `image-api` / `image-web` | API and web images |
| `make orphan-blobs-dry` / `orphan-blobs-purge` | Find / delete unreferenced MinIO objects |
| `make backup` / `make restore` | Host backups, see `docs/backup_restore.md` |
| `make clean` | Remove build output |

## Troubleshooting

**Postgres will not start, or a migration fails after a pull:**
```bash
make reset && make seed-dev   # wipes the dev volumes
```

**Port 5432, 8080 or 5174 in use:** `lsof -i :5432`, then stop that process.

**API exits with `JWT_SECRET ...`:** replace the placeholder in
`apps/api/.env` (step 2).

**`psql: command not found`:** `sudo apt install postgresql-client` (Linux,
WSL2) or `brew install libpq && brew link --force libpq` (macOS).

**`goose: command not found`:** `go install
github.com/pressly/goose/v3/cmd/goose@v3.30.2` and put `$(go env GOPATH)/bin`
on `PATH`.

**Native Windows:** not supported. Use WSL2.

## Documents

- `CLAUDE.md`: conventions, status model, testing.
- `docs/deploy_vps.md`: production deploy and pre-deploy checks.
- `docs/backup_restore.md`: backups, restore rehearsal, disaster restore.
- `docs/architecture.md`, `docs/tech_stack.md`, `docs/backend_dev_guide.md`.
- `docs/erd/`: schema reference generated by tbls.
- `apps/api/db/migrations/README.md`, `apps/api/db/import/README.md`.
- `docs/architecture-audit*.md`, `docs/round*_plan.md`, `docs/coretax-review.md`:
  dated audits and plans, kept as records.

## Deploy

Production runs the Quadlet units in `deploy/quadlet` behind Caddy, with the
env templates in `deploy/env`. `docs/deploy_vps.md` is the guide. A tag push
publishes `ghcr.io/<owner>/internalgns-api` and
`ghcr.io/<owner>/internalgns-web`, and `scripts/deploy.sh vX.Y.Z` moves the
server to it.
