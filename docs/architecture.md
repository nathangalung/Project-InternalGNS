# Architecture

See `CLAUDE.md` for the conventions and the status model.

## Context

PT Global Niaga Sakti ships marine supplies. Internal staff issue
**quotations** (with revisions), turn an accepted quotation into a
**purchase order**, deliver it with a **delivery note**, and close the loop
with an **invoice** that exports to the Coretax (DJP) XML and XLSX formats.

## System structure

Modular monolith. A single Go binary (`apps/api`) serves HTTP under `/api/v1`,
applies its embedded goose migrations on boot, and talks to Postgres and
MinIO. The React SPA (`apps/web`) is built to static files and served by
nginx in its own container, on its own host name.

```
[browser] -> Caddy -+-> ${WEB_HOST}  internalgns-web (nginx, static SPA)
                    +-> ${API_HOST}  internalgns-api (Go, :8080) -+-> internalgns-postgres (Postgres 18)
                                                                  +-> internalgns-minio (MinIO)
```

Postgres and MinIO sit on an internal-only network. The browser never reaches
MinIO: the upload and download URLs the API issues point at its own
authenticated `/storage/object` proxy (`internal/storage`), which streams to
MinIO.

The API process runs 2 background loops: the refresh-token purge and
the quotation change listener. Both stop with the server.

## Backend packages (`apps/api/internal/`)

| Package | Purpose |
|---|---|
| `app` | Config, router, middleware (auth, RBAC, rate limit, logging, CORS, body limit, timeouts), background loops. |
| `auth` | Login, JWT, refresh-token rotation, login throttling, session version. |
| `users` | User management (superadmin only), superadmin seed. |
| `clients` | `company_client` and `company_contacts`, logos, client numbers. |
| `vendors` | Vendors, logos, items per vendor. |
| `items` | Product catalog, vendor prices, fuzzy search and request matching, images. |
| `units`, `countries` | Read-only master data. |
| `quotations` | Quotation header and lines, status machine, revisions, item requests, live editing, PDF. |
| `purchaseorders` | PO lines, file upload, status machine and history, delivery-note PDF. |
| `invoices` | Invoice lines, status machine and history, payment proof, replacement, Coretax export, PDF. |
| `purchases` | Purchases from vendors, Tambah Pembelian, the list per PO and its PDF, cost spread, stock moves. |
| `stock` | Stock ledger, opening, adjustments and stock takes. |
| `profit` | Actual and estimated profit per PO, the report and its export. |
| `cashentries` | Kas & Bank entries and their history. |
| `ledger` | Accounts, payments, receivables, payables and Rekap Pajak. |
| `dashboard` | Summary, time series, tasks, findings, rankings, open bills and XLSX export, gated by role. |
| `pdfgen` | lualatex rendering of the LaTeX templates. |
| `storage` | MinIO client, bucket policy, object proxy. |
| `shared/*` | `db` (pool, migrations, tx, SQLSTATEs), `httperr` (RFC 7807), `httpx`, `paginate`, `listq`, `assetproxy`, `sheet`, `tz`, `deps`, `live`, `roles`, `rolegate`, `session`, `validate`. |
| `testutil` | Test server, pool, cleanup and seed helpers. |

Each feature package holds `routes.go`, `handler.go`, `repo.go` and `dto.go`,
plus its tests and, for most, an `acceptance/` godog suite. SQL lives in
`db/queries/*.sql` as named queries (`-- name: <feature>.<key>`), loaded once
at startup; `db/queries/required.go` lists every key a repo reads.

## Data flow: accepting a quotation

1. `PATCH /api/v1/quotations/{id}/status` with `{"status":"accepted"}`
   reaches `quotations.Handler.ChangeStatus` behind
   `rolegate.Deny`, which leaves it to superadmin.
2. The repo calls `fn_change_quotation_status`. The function locks the row,
   checks the move against its transition table (mirrored by
   `quotations.Transitions`), refuses unpriced product lines, updates the
   status and writes `quotation_status_history`.
3. In the same transaction, `fn_create_purchase_order` snapshots the lines
   into a new PO in PENDING.
4. A refused move raises P0012 or P0014, which `httperr` turns into a 422
   whose detail is the function's Indonesian message.

Business rules that must hold under concurrency (status machines, document
numbers, invoice creation) live in plpgsql functions. `db/functions/` keeps
the current body of each function, checked against the database by a drift test.

## Design rules

- **Money:** `NUMERIC` in the database; Go uses `shopspring/decimal` where it
  does arithmetic. Tax is rounded per line, then
  summed.
- **Snapshots, not FKs:** client, contact, item and price fields on documents
  are copied at write time, so a later master-data edit never changes a
  filed document.
- **Optimistic locking:** `row_version` triggers bump a version on each
  update. Quotation, PO and invoice edits send the version they read in
  `If-Match`, and a stale version gets a 409.
- **Timezone:** timestamps are stored as `timestamptz`; the pool session is
  pinned to Asia/Jakarta, so `CURRENT_DATE` and document periods are WIB.
- **History:** status changes are recorded in `quotation_status_history`,
  `po_status_history` and `invoice_status_history`. There is no generic audit
  log.

## Deploy

A single AlmaLinux VPS runs rootful Podman containers as systemd services from the
Quadlet units in `deploy/quadlet/`. Caddy terminates TLS with automatic
HTTPS and routes `${API_HOST}` to the api and `${WEB_HOST}` to the web
container. Steps and pre-deploy checks: `deploy_vps.md`. Backups:
`backup_restore.md`.
