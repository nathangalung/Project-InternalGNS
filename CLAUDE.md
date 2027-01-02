# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project Overview

InternalGNS is the internal quotation to purchase-order to invoice system for
PT Global Niaga Sakti. It is a Go REST API and a React single-page app in a
Bun-managed monorepo.

- Backend (`apps/api`): Go 1.27, Chi v5 router, pgx v5 against PostgreSQL,
  Goose migrations, JWT auth with role-based access, slog logging. SQL is
  hand-written in `.sql` files that are embedded and parsed at startup
  (`apps/api/db/queries`); there is no ORM or code generator.
- Frontend (`apps/web`): React 19 with strict TypeScript, Vite 8, TanStack
  Router and Query, Bun runtime, Biome for lint and format. Tables are plain
  markup; there is no table library.
- Styling is Tailwind CSS v4 only. `src/styles/tailwind.css` is the only
  stylesheet: the `@theme` tokens (the company blue as the brand scale), the
  `--tone-*` badge colours on `:root` (named in `src/lib/badge-tone.ts`), and a small base layer (reset, body, button, reduced
  motion). Preflight is off. Shared class strings live in `src/lib/ui.ts`.
  Inline `style` is only for colours computed at runtime (status badges, logo
  and avatar fills). Responsive down to 320px.
- Infra: PostgreSQL 18, MinIO for object storage, lualatex for PDF rendering,
  Podman everywhere (no Docker), Nginx to serve the built frontend. Images
  build from each app's `Containerfile`, multi-stage, every base named in full
  (`docker.io/library/...`) and pinned by digest, since Podman refuses short
  names. The MinIO server is the Silo fork (`pgsty/silo`), since MinIO, Inc.
  pulled its images; its client is `mcli`, not `mc`. The Go SDK stays
  `minio-go`. Local work runs `compose.dev.yml` through `podman compose`.
  Production is AlmaLinux with rootful Quadlet units (`deploy/quadlet`,
  installed in `/etc/containers/systemd`) behind Caddy
  (`deploy/caddy/Caddyfile`: automatic HTTPS, HSTS, the SPA content policy),
  with an env file per service under `/etc/internalgns`
  (`deploy/env/*.example`). `scripts/deploy.sh vX.Y.Z` pulls the release
  images, writes each image drop-in and restarts the API and web, whose
  `Notify=healthy` holds the restart until they pass their healthcheck. The API
  unit `Wants` Postgres and MinIO, never `Requires`, so a failed start of
  either does not leave it stopped. A restarting API starts them again, so stop
  the API before stopping either by hand. CI checks that the Postgres and Silo
  pins in `.github/actions/services`, `compose.dev.yml` and the Quadlet units
  match. Deployment steps live in `docs/deploy_vps.md`; backups and restores in
  `docs/backup_restore.md` (`make backup`, `make restore`).

## Roles

The 5 roles (migration 00104) are named in `shared/roles` with what each may
see or change. The backend enforces them at the router mount (`requireRole`,
`readOnlyFor` in `internal/app`), per route (`rolegate.Deny` inside a feature's
`Routes`), in the handlers that hide figures or keep stored prices, and at the
storage proxy, whose bucket gate (`authorizeBucket`) lets a role store only
what its routes attach (`storage.CanWriteObject`). The frontend mirrors them in
`src/lib/rbac.ts`, whose capability checks fail closed for an unknown role, and
in the route guard (`roleCanOpen`, which also keeps read-only roles out of the
editors). User management picks a role from a dropdown with an Indonesian label
and hint (`features/users/roles`).

- superadmin (Super Admin): everything, including user management. Only
  superadmin cancels a delivered PO, and only superadmin moves a quotation
  (Dikirim, Disetujui, Ditolak, Dibatalkan) and revises it
  (`roles.MovesQuotations`), so the last word before and after a quotation
  reaches the client stays with the owner. Each move and Buat Revisi carries
  the `rowVersion` the owner looked at in `If-Match` (`Repo.AtVersion`, checked
  under the quotation row lock): none is a 400 and a stale version a 409
  `version_conflict`, so a send never ships a draft someone changed after the
  owner read it. The detail page sends the version it shows, and on the
  conflict reloads and says the quotation changed (`STALE_QUOTATION`).
- operational (Kepala Operasional): quotations, purchase orders, the catalog
  and vendors, harga beli and harga jual. It edits drafts, sets selling
  prices and discounts, and downloads the quotation PDF, which is its last
  step; it runs a PO (file, number, notes, status, cancelling, the
  delivery note's row notes, its client and narahubung while Ubah PO is
  open)
  with superadmin (`roles.ManagesPOs`), except that cancelling a PO whose
  delivery-note number is issued is superadmin's alone: the move is not
  offered to it and is a 403 (`canMove`, judged under the PO row lock). It
  deletes an unused client or vendor for good (Hapus Permanen).
- operational_input (Input Data Operasional): client data, client requests,
  harga beli and the catalog (products, photos, vendors, product links). It
  writes quotation drafts but never sees or sets a selling figure: no harga
  jual, discount, shipping charge, totals, tax or profit, no harga jual
  history, no quotation PDF and no quotation or PO export. Its line and header
  saves keep the stored harga jual, discount and shipping charge
  (`quotations/price_guard.go`), and its new lines start at harga jual 0 for a
  head to price. Since Tidak Ditawarkan stores harga jual 0, it marks only a
  line no head has priced: on a draft line with a harga jual, the toggle and a
  line save with `isAvailable` false are a 403 (`ErrPricedNoOffer`, the price
  read after the quotation row lock, in the save's transaction), while its new
  lines may start unoffered and putting a line back on offer stays open to it.
  The same way, deleting a draft line with a harga jual is a 403 for it
  (`ErrPricedDelete`), and a line save that changes or clears the offered
  product (`offeredItemId`) or changes its unit stores harga jual 0, so a head
  prices it again (the line shows Belum lengkap); a vendor, qty or harga beli
  change keeps the price. The web cannot tell it a line is priced, so it shows
  the refusal as a toast. It moves a draft to another client like any draft
  writer, and changes a draft's narahubung, but not an accepted quotation's
  (`ErrContactRole`, a 403, and the web hides Ganti Narahubung there). On a PO
  it only views and keeps the purchase data current: in Ubah PO it changes
  harga beli, vendor and Link Produk of the stored lines, everything the client
  ordered stays as stored (`keepStoredSale`; each line carries its PO line
  `id`, adding or dropping a line is a 403), and it neither moves the PO nor
  touches its file, number, notes, client or delivery note notes. Its product
  dialog there (`purchaseOnly`) never waits on the product, unit or qty it
  keeps, so a stored line with no unit still takes a new harga beli and vendor.
  It never opens the client's PO file, which usually carries our harga jual:
  the PO docs bucket does not list it as a reader, `GET
  /purchase-orders/{id}/download-url` is a 403, and the web hides Lihat Berkas
  and Unduh Berkas (`seesPoFile`). The storage proxy refuses it a PO document
  upload too. It deletes an unused client or vendor for good, as the heads do.
- finance (Kepala Keuangan): invoices, Kas & Bank, Piutang & Hutang, Rekap
  Pajak and the financial dashboard,
  and reads quotations, POs, products and vendors without changing them.
  Keeps client writes, so it fixes a client's NPWP and TKU and deletes an
  unused client for good, but never a vendor.
- finance_input (Input Data Keuangan): invoices and POs, with what is billed
  but no harga beli or profit. It records invoice payments (Lunas is its only
  move, and every payment it records needs the proof, a 422 on
  `paymentProofKey` without it), prepares the Coretax export, and builds the
  payment reminders from the invoice export, whose Terlambat rows carry what is
  still owed (Sisa Tagihan, from `v_receivables`), the days past due and the
  contact to write to. It reads clients without changing or deleting them, and
  adds and edits manual Kas & Bank entries but neither deletes nor exports
  them, and sees no account balance, no Hutang and no entry that pays a nota.
  No quotations, no dashboards beyond the overview, no Pengganti, no invoice
  dates or attachment. In the invoice bucket it stores only a key directly
  under `invoices/<id>/payment/`, the proof folder.

A hidden figure is left out of the JSON, never set to 0: each money field
carries `omitempty`, each feature's `redact(role)` blanks what the role may not
see, and the web gates on the field being present (`seesSelling` on a
quotation, `poGrandTotal` on a PO, `hasCost` for profit). A total filter or
sort on a figure the role cannot see is a 403, so it cannot be probed. The
dashboard overview is open to everyone with financial fields set to 0;
financial figures reach only superadmin and the finance head. `GET
/dashboard/summary?from=&to=` cuts every card to that period (a quotation by
the day it was made, a PO by its date, an invoice by its date, revenue and PPN
by the paid invoice's date, cost by the first paid invoice's), and without them
counts everything. The dashboard is 3
pages, and `/` opens the first one the role has: Operations Overview
(`/dashboard/operations`, superadmin and both operational roles), Finance
Overview (`/dashboard/finance`, superadmin and both finance roles) and Top
Rankings (`/dashboard/rankings`, all but finance input). The 2 overviews read
from what to do now, to what the figures mean, to the figures themselves.
Perlu Dikerjakan is the work waiting now: `GET
/dashboard/tasks` (`dashboard/tasks.go`) returns the tasks the role handles,
most urgent first, each with its count and, for bills, the rupiah still open.
The money tasks are late receivables, late payables, invoices due within 7 days
and invoices waiting for a Pengganti (finance input only the first and third),
and the operations tasks are quotations sent 7 to 90 days ago with no answer,
late notas, PO lines not ordered and notas without a
file. The web names each task, its page and its list in `openTasks`, and
`TestTasks_MatchTheirLists` holds every count to the total of the list it
opens, so change both together. Temuan dan Saran (`findings.ts`) says what the
figures mean and what to do, each finding linked to its record, and is left
out when nothing stands out: a margin down 3 points or more, a client with 40%
or more of the sales, clients with 2 POs in a year and none for 60 days,
products in 3 quotations or more and never in a PO (`GET /dashboard/findings`,
only for `setsPrices`), cash that cannot cover the bills due in 30 days, and a
late client with 40% or more of the receivables. `GET /dashboard/bills`
gives the finance page the 5 clients and 5 vendors with the largest open bills
and the cash of the next 30 days (finance input only the clients). Top Rankings
(`GET /dashboard/rankings`) ranks the top 5 clients, goods, vendors, and
services with deliveries by sales value, estimated profit, PO count or
quotation count; the value and the profit are a 403 for the input role, and a
vendor is ranked by purchase value, never by profit. The figures, the chart,
the rankings and the export follow 2 date inputs (`PeriodFields`), applied at
once and kept in the URL (`validateDashboardSearch`): the last 90 days by
default, never a fixed year, so January is not empty, and days to come are
left out (`toPeriod`). Every figure is set beside as many days right before
(`previousSpan`, whole months against whole months, `changeText`, nothing when
the earlier figure is 0), but the paid figures name a change only once no
invoice of the period is unpaid. Every card and status bar opens the rows it
counts. The single chart (`TrendPanel`) switches its metric, draws days up to
31 days, weeks up to 200 and months beyond, and the span before as a dashed
line, for Laba Bersih the delivered POs instead (`useDashboardTrend`).
PPN is on Rekap Pajak only. A new figure earns its place only when someone acts
on it. Laba Bersih on the dashboard (`totalProfit`, the profit series)
is paid product DPP minus product cost, like Laba on the PO and invoice pages:
a paid invoice's DPP less its shipping lines' DPP. Pendapatan (`totalRevenue`,
the revenue series) stays the whole paid DPP, shipping included, and
Pengeluaran (`totalExpenses`) the product cost, so Pendapatan minus Pengeluaran
exceeds Laba Bersih by the shipping DPP. The Pengeluaran chart reads its own
`expenses` series, and the monthly export sheet carries it as a Pengeluaran
column. The export takes `?from=&to=` like the summary, and its Ringkasan sheet
starts with a Periode row. The Profit column of the
quotation, PO and invoice product tables is after the product discount too
(`netUnitProfit`, or the stored line net in steps mode, `lineUnitProfit`), so
the lines add up to Total Estimasi Profit (`totalLineProfit`). The invoice page
takes it from the billed line (dpp over qty), so it equals the PO page.
`TestRouter_RoutePolicy` (`internal/app`) checks every role against the gated
routes, and `TestRouter_MasterDataByRole` the hidden keys.

Sessions end on expiry or by version. Every access and refresh token carries
the `users.session_version` it was minted under, and the auth middleware
refuses any other. A role change, a deactivation, a password change, or a
rotated refresh token replayed past its 10-second grace bumps the version
and revokes refresh tokens, so every open session of that user ends on its
next request.

Every `http_request` log line of a request that passes the auth middleware
carries `user_id`. Refresh and logout, which use only the cookie, do not.
Login logs `login` or `login failed` with the `user_id` (none for an unknown
or deactivated address), and a user save logs `user updated` with who, whom,
the role and the active flag. A replayed refresh token that ends every session
logs `refresh token replayed` with the `user_id`. None of these lines carries
an email, a name or a token.

The refresh token travels only in the `gns_refresh` cookie, never in a
response body: HttpOnly, Secure, SameSite=Strict, `Path=/api/v1/auth`,
host-only on the API host, with no Max-Age (only a development API on
plain-http loopback drops Secure; `shared/session`). Refresh reads the cookie
and nothing else. Refresh and logout are the only cookie-authenticated
routes, so `session.Guard` refuses them with a 403 unless `Origin` is listed
in `CORS_ALLOWED_ORIGINS` and `X-GNS-CSRF: 1` is sent. Logout, every refused
refresh, and any change that ends the caller's own session answer with a
Set-Cookie that expires the cookie; another user's cookie dies on its next
refresh. CORS grants credentials to exactly the listed origins, and config
refuses `*`, an empty list, or a malformed origin in every environment.
Details: `docs/backend_dev_guide.md` (Sessions and CORS).

The web keeps the access token in memory only (`lib/session.ts`) and never
writes a token to web storage; tokens an older build left in `sessionStorage`
are removed unread. Every page load, `/login` included, restores the session
with a credentialed refresh, and a refused restore is not retried until the
session changes. Only a 401 or 403 from refresh is a refusal: a 5xx, a repeated
429 or no answer keeps the session, fails that request, and the page shows
Terjadi Kesalahan, whose Coba Lagi asks the server again (`/login` shows its
form). The tabs of a browser share a single cookie, so every rotation and the
logout run under a single Web Lock, and the rotating tab hands the new access
token to the others on a BroadcastChannel; a logout in any tab ends the session
in the others, and a login hands them its token (a tab at `/login` stays
there). A 401 refreshes once and replays the request once.

A refused refresh under the authed shell never drops the page: the session is
`expired` (`renewSession`), the page stays mounted with its input, and
`SessionExpired` asks for the login in a dialog (Sesi Berakhir) over it. Every
request that met the ended session waits and is replayed after the login, a
later request too, and the edit locks are claimed again. The replay runs only
for the same user and role (`sameOwner`): another user's login clears the query
cache, drops the waiting requests and opens `/`. Closing the dialog asks once,
then leaves for `/login`. A page opened while signed out comes back after the
login (`?next=`, `lib/next-path`, paths of this app only). A login in another
tab resumes the page too, and a logout there leaves it waiting. Without the
shell a refused refresh just ends the session.

## Essential Commands

Run from the repo root. `make help` lists every target.

```bash
make dev            # Postgres, MinIO, API (:8080), and the SPA (:5174)
make web            # Vite dev server only (:5174)
make stack-up       # Postgres, MinIO, pgweb, and API in Podman
make stack-down     # Stop the Podman stack
make seed-dev       # Migrate, build the historical seed, load it with the master data (dev only)
make replace-business-data-dev # Replace business data with the historical seed, then verify (dev only)
make seed-build     # Rebuild the historical seed from Data/ and db/import/local/
make db-ui          # pgweb database browser (:8081)
make test           # Go tests, web typecheck, and Vitest
make test-api       # Go tests on a throwaway database, as CI runs them
make e2e            # Playwright against the running dev stack
make e2e-csp        # The suite under the enforced production CSP
make export-examples # docs/export_examples: a file of every export, invented data
make cover          # Both coverage gates
make lint           # go vet, golangci-lint when installed, and Biome
make fmt            # gofmt and Biome format
make gen-types      # Regenerate web API types from the Go DTOs
```

Migrations use Goose with SQL under `apps/api/db/migrations`:

```bash
make migrate-up               # Apply pending migrations
make migrate-status           # Show state
make migrate-new NAME=<name>  # Create a new migration
make db-functions-dump        # Refresh db/functions after a function change
```

Never edit an applied migration; add a new migration. Goose runs without
out-of-order, so it refuses a migration numbered below an applied migration: a
new migration takes the next number above the highest on the branch, and
migrations land in number order. The gaps (00049, 00058, 00060) are retired and
stay empty.

## Backend layout (`apps/api`)

Feature-sliced, a package per resource, each self-contained:

```
cmd/api/            Entry point, server wiring, graceful shutdown
cmd/orphan-blobs/   Unreferenced MinIO object sweeper
cmd/pdfsmoke/       PDF render smoke check
cmd/gentypes/       Web API types from the DTO allowlist
internal/
  app/              Router, middleware (auth, RBAC, logging, CORS, body limit),
                    background loops (refresh purge)
  auth/             Login, JWT, refresh-token rotation, session version
  clients/ vendors/ items/ quotations/ purchaseorders/ invoices/ dashboard/
                    Handler, repo, and DTOs per feature, with tests
  purchases/ stock/ profit/ cashentries/ ledger/
                    Purchasing, stock ledger, actual profit, Kas & Bank,
                    payments and tax recap
  journeys/         Acceptance flows across features
  users/ countries/ units/
  pdfgen/           LaTeX (lualatex) document rendering
  storage/          MinIO client, bucket policy, authenticated download proxy
  shared/           deps, db helpers, httperr (RFC 7807), httpx, paginate,
                    listq (list query builder), sheet (XLSX; money and count
                    columns are numbers so Excel can sum them), assetproxy
                    (descriptor-driven presign handlers, a set reused by
                    every slice), tz, validate (phone and email
                    rules the web mirrors), live (quotation change
                    notices, LISTEN and fan-out)
  testutil/         Test server, pool, and seed helpers
db/
  migrations/       Goose SQL migrations
  queries/          Embedded, hand-written SQL parsed by Load()
  functions/        Canonical current body of every plpgsql/sql function
  seeds/            Master data; the historical seed is built, never committed
  import/           Excel-to-seed tool (uv)
```

Handlers stay thin; each feature owns its repo and DTOs. The API is mounted
under `/api/v1`. Errors are RFC 7807 problem+json (`shared/httperr`). List
endpoints return the total count in the `X-Total-Count` header. A stale
`If-Match` is a 409 from `httperr.VersionConflict()` with `code:
"version_conflict"` (a PO lock carries `po_locked`); the web branches on the
code through `lib/errors.ts`, never on the detail text. A lock held elsewhere
(55P03) or a deadlock (40P01) is a retryable 409 from `httperr.FromDBErr`. A
PO's lines, details, notes and client writes refuse a request without
`If-Match` with a 400, so no caller overwrites them unguarded. A plpgsql
validation raise (P0014) that names its input with `USING COLUMN = 'clientId'`
renders as that field's 422 (`httperr.FromDBErr`); a raise without a column
stays prose.

Every query key a repo reads is listed in `db/queries/required.go`, and
`Load()` fails at startup when a key is missing; add the key in the same commit
as the query.

Every type that crosses the wire is named (no map or anonymous struct
responses) and listed in `cmd/gentypes/allowlist.go` with its TS name; a test
there fails when a json-tagged struct is neither listed nor skipped with a
reason. After changing a DTO run `make gen-types` and commit
`apps/web/src/types/generated.ts` with it. A request field the server defaults
when absent carries `omitempty`, so the web type marks it optional.

`db/functions` holds the current body of each database function, since a
migration only records a single edit. It is generated from the live DB and a
test fails when it drifts; after a migration changes a function run `make
db-functions-dump`.

## Status model

Each document has a single transition table in Go, mirrored by its plpgsql
function and checked pair by pair against the database by a test:
`quotations.Transitions` (`fn_change_quotation_status`),
`purchaseorders.Transitions` (`fn_change_po_status`) and `invoices.Transitions`
(`fn_change_invoice_status`). The detail response carries `allowedTransitions`
(`to`, `label`, `requiresNote`), and the web renders exactly those moves; it
keeps no transition map of its own. A refused move is a 422 with Indonesian
detail text. Every move writes a row to that document's status history table.

Quotation and delivery-note numbers are a running number per document type and
per year that restarts at 00001 every year, 5 digits wide and growing past
99999, then the Roman month and year of the WIB issue date, the year the count
belongs to: `Q-00011/GNS/X/2026`, `DN-00007/GNS/X/2026`, and
`Q-00001/GNS/I/2027` after the last quotation of 2026. `fn_next_doc_no(type)`
takes the next value from the `doc_counters` row of that type (Q or DN) and the
year of `CURRENT_DATE` under its row lock, creating the row with the year's
first number, so concurrent callers queue and a rolled-back document leaves no
gap; it is never a SEQUENCE. An invoice has no counter of its own (00120,
`fn_next_doc_no('INV')` is refused): `fn_create_invoice` gives it its PO's
delivery-note number with the note's month and year, so `DN-00071/GNS/X/2026`
bills as `INV-00071/GNS/X/2026` whatever day the invoice is dated, and the PO,
its note and its invoice share the same number. A Pengganti keeps the number of
the invoice it replaces with `Rev.n`, n counting the invoices of that PO before
it (`INV-00071/GNS/X/2026 Rev.1`). A PO whose note is in an older format bills
under a number drawn from the DN counter, so no later note repeats it, and a PO
without a note is refused. A PO cancelled after its note was stamped leaves
that number unbilled, so invoice numbers can skip a number. A PO never carries
2 invoice numbers: `uq_invoices_po_id_base` allows 1 invoice without `Rev.n`
per PO, and `uq_purchase_orders_delivery_note_number` 1 PO per note. Migration
00101 renumbered every number issued before it within its year, in order, and
00120 renumbered every invoice of a PO oldest first, after its note (after the
PO's first invoice when the note has an older format), and refuses to run when
2 invoices would end on the same number; both carried the notes that copy a
number along. Sorting a list by number orders by year first, then by the
running number and the `Rev.n` as numbers, so `Rev.10` follows `Rev.2` and
`Q-100000` follows `Q-99999`, then by the text, where a legacy number sorts
after the new numbers of its year (`listq.DocNoOrder`). A file named after a
number, the Coretax XML included, goes through `pdfgen.SanitizeFilename`, so
`INV-00071/GNS/X/2026 Rev.1` downloads as `INV-00071_GNS_X_2026_Rev.1.xml`. A
quotation revision keeps its base number with `Rev.n`, so its base's year.
Numbers issued before 00098 keep their legacy format (year, client number and a
yearly count). A document also keeps an earlier number in `legacy_no`
(quotations, invoices) or `legacy_dn_no` (the PO's original DO): the import
writes the number a re-imported document was first issued under (00099), and
00120 wrote the number an invoice carried before it where none was kept. The
list searches match it as typed text but never as a period, and the detail
pages show it muted as No. lama. A purchase order's number is the client's own
PO number: accepting a quotation leaves `po_number` NULL until a user enters it
(blank means none), ON_PROGRESS and DELIVERED require it (a `po_number` gap on
the PO in the completeness gate, and `fn_change_po_status` refuses it too), and
a PO in either state cannot clear it (`fn_update_po_details`, a 422 on
`poNumber`). It is unique per client among POs not cancelled
(`uq_purchase_orders_client_po_number`, partial since 00098), not globally: a
cancelled PO keeps its number as history and frees it for the order that
replaces it, and its number and date are locked (`fn_update_po_details`, a 409
`po_locked`; the web locks the details). The web shows a missing number as
Belum ada No. PO.

- Quotation: draft, sent, revision, accepted, rejected, cancelled. Draft goes
  to sent or cancelled; sent to accepted, rejected or cancelled; revision to
  rejected or cancelled. Nothing expires: a sent quotation stays sent until a
  user moves it, whatever its validity. Rejected and cancelled need a reason.
  Accepted creates the PO in the same transaction. Only drafts are editable.
  The client's own reference (No. Referensi Klien, `client_ref_no`, printed as
  Your Ref No.) is typed in the wizard's summary step and saved with the
  header; the client's 4-digit number never stands in for it. Syarat Pembayaran
  is free text: a bare number is saved as "N days", and a day count outside 1
  to 365 is refused in the web (`termsError`). Validity and shipping days run
  from 1 to 365 (`validate.MaxDays`, a 422 on the field; the database refuses
  only below 1), on the PO's shipping days too, and the web inputs carry the
  same bound. Shipping address, cost and days live on the single shipping line,
  kept when any of the 3 is given, on the quotation and in Ubah PO alike
  (`fn_update_po_items`), which writes it as the quotation does, `SHIPPING -
  <address>` with unit UNIT (00132); a line with no cost is no charge (harga
  jual 0) and the PDF prints only its Delivery Time. The address is optional
  until the PO gate; once the PO is ON_PROGRESS, Ubah PO requires it while any
  product line lacks its own destination. A draft may keep unfinished product
  lines, but sending refuses (with the count) while any offered product line
  lacks its product, unit, vendor, harga beli (see Harga beli below) or harga
  jual, and while `validity_days` is empty, since the PDF prints the Validity
  (a draft without it can still be cancelled). The web sends any typed
  validity, 0 included, so the server answers it with a field error instead of
  storing none. A line marked Tidak Ditawarkan (`is_available` false, `noOffer`
  in the wizard) is a request the company cannot offer:
  `fn_prepare_quotation_lines` stores it at harga jual 0 with no vendor, the
  PDF prints No Offer, it never blocks sending, `fn_create_purchase_order`
  leaves it out of the PO, and accepting needs at least 1 offered line. Putting
  it back on offer restores no price, so operational input marks only an
  unpriced line (see Roles), and the web toasts the refusal. Line numbers run 1
  to n with no gap (00150), on the PO made from it too, whose unoffered lines
  are left out (00162). `beforeLineId` on `POST /quotations/{id}/lines` inserts
  before a line (Sisipkan), and `PATCH
  /quotations/{id}/lines/{lineId}/position` moves a line (Pindah ke Nomor).
  `fn_quotation_place_lines` renumbers in a single statement under a deferrable
  unique constraint, and a delete closes its gap, so an offer never changes
  with its number. Note Internal (`internal_note`, 500 characters, absent
  keeps, blank clears) is the team's own note per line: a revision copies it,
  Tambah Pembelian and Monitoring show it live, and no PDF prints it. Each line
  names who entered it and who last changed its content (`edited_by`,
  `edited_at`, from 00150 on; a move and Sudah Dicek are no change), shown as
  coloured initials (`AuthorMarks`). Sudah Dicek (`quotation_items.is_checked`,
  00137, TRUE on every line before it and on the shipping line) is a person's
  confirmation of a product line. The RFQ import starts every line it makes
  unchecked (`checked` false on the wizard's line), and sending refuses while
  any product line, Tidak Ditawarkan included, is unchecked ("Ada N produk
  belum dicek.", after the incomplete lines refusal). A line write takes
  `isChecked`: absent is TRUE on insert and keeps the stored flag on a line
  save, and Buat Revisi copies it. `PATCH
  /quotations/{id}/lines/{lineId}/check` (`{isChecked}`,
  `fn_quotation_set_line_check`) is the toggle, for every draft writer, with
  the offer toggle's rules: draft only, the line part free, the row version
  bumped. The wizard and the draft editor show the switch on each line, the
  detail shows Belum dicek, and the send rule mirrors name it. The same
  function links a vendor a line names by `vendorId` when the item has no link
  to it yet, and refuses a `vendorProductId` that names another product
  (P0014), and a vendor on a line with no offered product. The product dialog
  opens Nama Vendor only once the line has a catalog offer (`canPickVendor`),
  so it never sends that. A save of a draft runs it only after locking the
  quotation row and passing the status checks, so a vendor link never locks
  before the quotation; a create runs it after the client checks. New lines,
  from the RFQ import or picked by hand, start from `fn_recommend_lines` (`GET
  /items/recommendations`): the vendor on this client's newest sent or accepted
  deal for the item at its current harga beli, else the cheapest active vendor,
  and the harga jual of this client's newest deal, else any client's; an item
  never sold starts at 0. The request (Nama Produk Request) is plain text, the
  client's own words as imported or typed: it offers no catalog list, so a pick
  never overwrites it, and only the offer side searches the catalog. Salin ke
  Offer makes the request the offer as a real catalog item: the request text
  goes through `POST /items/match-rows` without `autoCreate`, the Excel
  import's own matcher and threshold (see IMPA codes below): a request with a
  code reuses only the product holding that exact code, a request without a
  code the closest name (a look-alike asks the user to check it), and the pick
  then applies the line recommendation as an import does. The product dialog
  runs it by itself when it opens a line with a request and no offer. A request
  nothing matches stays unmatched and the dialog offers Buat Produk Baru,
  prefilled with the row's `newName` (the request text without the lines the
  others already say, clipped to the name column) and the request code, and
  picks what it creates. The catalog only grows by a person's hand: a second
  line asking the same then matches it. Its `minScore` defaults to 0.5, and a
  value outside (0, 1] is a 422 on the field, since above 1 nothing matches and
  `autoCreate` would add every row again. Every product line shows the request
  and the offer side by side at the same size (`RequestOffer`, in the wizard
  cards, the summary and the detail table), and an offer that is not what was
  asked turns orange. A line's Belum lengkap badge opens its editor, and a
  draft's detail page lists the lines the send rule refuses (`storedLineGaps`,
  mirroring `fn_change_quotation_status`), each by its place, name and what it
  lacks (`LineProblemList`, the first 5 then a count), with Lengkapi opening
  that line's editor: the edit route takes `?step=` and `?line=`
  (`QuotationEdit` `startStep`, `startLine`), read tolerantly. The wizard's
  summary step names the lines a save refuses (`linesToFix`: qty, unit) and the
  lines not ready to send (`linesToComplete`) the same way, with Ke Langkah
  Produk, and the product step's qty and unit alerts open their line. Revisi is
  not a manual move: Buat Revisi (`POST /quotations/{id}/revise`, offered when
  `canRevise`, i.e. from sent) clones a new draft version with `parent_id` and
  a `Rev.n` number and moves the original to revision. n counts every revision
  of the base number, cancelled revisions included, so a number is never
  reused. Cancelling a revision draft returns its parent from revision to sent
  (`fn_change_quotation_status`, the parent row locked in the same transaction,
  a history row noting `Revisi dibatalkan`) unless another revision of it is
  still draft, sent, revision or accepted; the parent can then be revised
  again, as Rev.2. A draft can move to another client, typically a company of
  the same holding (no holding is stored): `PATCH /quotations/{id}/client`
  (`{clientId, contactId?}`, `fn_quotation_update_client`) for every draft
  writer, refused past draft with a 409 that names Buat Revisi, since the PDF
  already reached that company; the revision's draft can move. It is a header
  change (the caller's header claim, no `If-Match`, since every line save bumps
  the draft's `row_version`) and notifies the open editors. It locks the
  quotation row, then the client row `FOR SHARE`; a missing or inactive client
  and a contact of another client or inactive are a 422 on `clientId` or
  `contactId`. The client name snapshot and the contact are replaced (no
  `contactId` leaves none); the client's reference (`client_ref_no`) stays,
  since it is free text the summary step still edits, and so do the lines,
  prices and vendors (no recommendation is rerun). A history row keeps the
  status (draft to draft) and notes `Klien diganti dari <lama> menjadi <baru>`;
  the PDF date reads only a draft to sent move, so it is unaffected. The edit
  page's step 1 offers Ganti Klien (`ClientChangeModal`: the wizard's paged
  picker from `useClientPicker`, then the new client's narahubung, completed on
  the spot by `ContactCompletion`), claiming the header for itself and hidden
  while another user holds it; a sent quotation's client card says to revise
  instead. A quotation keeps its offer as it left draft: every move out of
  draft (and `fn_create_quotation` given a status past draft, and the
  historical seed) runs `fn_freeze_quotation_offer`, which copies each line's
  offered product name and IMPA code into `quotation_items.offered_name` and
  `offered_impa` (00112, which froze every quotation already past draft). The
  detail and the PDF (`quotations.get_items`), the vendor page's Quotation
  Terakhir (`vendors.recent_quotations`) and the PO made on acceptance
  (`fn_create_purchase_order`) read the frozen pair, so a catalog rename or
  code change never restates a quotation the client received. A draft, its Buat
  Revisi clone included, keeps both NULL and reads the catalog live, and a
  changed name or code of an offered product bumps its `row_version` (00166),
  so a send at the version read before is refused.
  `offered_name` marks a frozen line, so a product that had no code when sent
  keeps none even after it gains a code. The quotation PDF is dated at its last
  send, a draft to sent move, so the Validity it prints runs from the day the
  client received it; a draft prints today, and a row with no such move
  (legacy, or imported straight as sent, whose NULL to sent creation log
  carries the import time) prints its creation date. Its ATTN block prints the
  chosen contact's own email and phone, read by id even once that contact is
  deactivated, and none when the quotation has no contact. The phone prints
  with the dial code of the contact's country, its trunk 0 dropped
  (`pdfgen.InternationalPhone`: `+62 81211112222`), and a phone typed with its
  own + as typed. The letterhead writes the company's numbers the same way. The
  web shows every contact phone so too (`formatPhone` in `lib/format`), from
  `dialCode` on a contact and `contactDialCode` on the quotation, PO and
  invoice reads. Every phone is typed and stored as written, with its trunk 0
  (`081234567890`), 9 to 15 digits (`validate.Phone`, the
  `company_contacts_phone_check`), and the forms show no dial prefix. The
  client page's phone fields keep a leading + (`phoneInput`). Its DELIVERY
  PLACE prints the shipping line's address, else the vessel. The list export
  (`GET /quotations/export.xlsx`) carries the stored breakdown with shipping in
  its own column: Total Produk, Diskon, Pengiriman (total minus product_total),
  Sub Total, then PPN as text (12% or Tanpa PPN) beside Nilai PPN (0 without
  PPN), and Grand Total. These figures ride on the list row as `json:"-"`
  fields, so the list JSON stays as it was. A saved draft is edited live, by
  several users at once, 1 part each. The parts are the header (client,
  contact, client reference, shipping, terms, discount) and each line
  (`line:<id>`); `POST /quotations/{id}/locks` claims a part for 2 minutes
  (`EditLockTTL`, renewed every 30 s by `useEditLocks` with `renew: true`,
  which never takes a part anew, so it is refused once another user took
  or changed it after it lapsed (00166).
  The web drops a claim only on such a refusal, a 4xx per `isFinalRefusal`, and
  keeps it through a network error or a 5xx for the next beat. A refused
  renewal reloads the draft and says so: header fields the user did not touch
  follow the server and typed fields stay, and a line's dialog must be opened
  again), and a part someone else holds is a 409 `edit_locked` whose detail
  names them. A line save, the header save and a client change need the
  caller's claim; add, delete, the Tidak Ditawarkan toggle and a contact change
  (`fn_quotation_update_contact`) need the part free; the edit page claims the
  header when a contact is picked and sends it while holding the header.
  Leaving draft is refused while another user holds a part. The client's
  requests (Permintaan, `/quotations/{id}/requests`) follow the same contract
  (`fn_quotation_request_*`): adding a request needs only the draft, a save
  needs `If-Match` with the request's `rowVersion`, and a delete needs every
  line linked to it free, since it clears their `request_id`. Every change
  calls `fn_quotation_notify`, which `pg_notify`s `quotation_events`; a single
  pooled connection LISTENs (`shared/live`) and fans the notices out to `GET
  /quotations/{id}/events`, a server-sent event stream the web reads with fetch
  (`lib/event-stream.ts`, since EventSource cannot send the token). A notice
  sent while that connection is down is lost, so every LISTEN after the first
  sends `resync` to each open stream. The stream ends after 5 minutes and on
  shutdown; the web reconnects and reloads the draft and its requests on every
  event and reconnect. The edit page shows another user's line or header
  read-only with their name and reads the draft again right after each claim,
  so the form opens as stored now, and frees its claims on leave, including on
  pagehide. The header opens only once that read succeeded (`claimHeader`), and
  a failed read frees the claim and says so.
- Purchase order: PENDING, UPLOADED, ON_PROGRESS, DELIVERED, CANCELLED. PENDING
  and UPLOADED follow the PO file: attaching it moves PENDING to UPLOADED and
  removing it moves back, and neither is a manual move. Every attach (PO file,
  logo, item image, invoice attachment or proof) first stats the object, so a
  key with no upload behind it is a 422. UPLOADED goes to ON_PROGRESS;
  ON_PROGRESS to DELIVERED or back to UPLOADED; any open state to CANCELLED
  with a reason. The delivery-note number follows the order the notes are
  downloaded (00124): moving to ON_PROGRESS issues none, and the first download
  of a PO in ON_PROGRESS or DELIVERED, by any role that can download it, issues
  it (`fn_issue_delivery_note`, under the PO row lock, before the PDF renders)
  with its WIB issue date (`delivery_note_date`), which the note prints as its
  Date above the PO No and PO Date rows. Every later download prints the same
  number, and the PO history notes `Nomor Surat Jalan <no> diterbitkan`. A PO
  delivered without a download is issued its number on DELIVERED, which creates
  the invoice. The web offers Unduh Surat Jalan from ON_PROGRESS on
  (`canDownloadDeliveryNote`). Before the first download opens its save dialog
  it asks `GET /purchase-orders/{id}/delivery-note/number`, which issues the
  number the same way, so every file, the first included, is named after the
  note (`DN-00108_GNS_XI_2026.pdf`), and it reloads the PO after every download
  (`useDeliveryNoteDownload`). Invoice files are named after the invoice
  number, which is the note's. CANCELLED is terminal, and DELIVERED leaves only
  through Batalkan PO (superadmin, 00154): `POST
  /purchase-orders/{id}/cancel-delivered` (If-Match, `fn_cancel_delivered_po`)
  needs a reason and the uploaded berita acara (`cancel_doc_key`, under
  `po/<id>/cancel/`), and keeps a refund note. It cancels the live invoice in
  the same transaction, a paid invoice too, and no Pengganti follows. Goods
  received for the PO enter stock, or go back to their vendor for the refund
  typed on that line (`purchase_returns`, stock kind `purchase_return`), which
  lowers what the nota owes. The refund starts at the goods with their ongkir
  and PPN, since the vendor was owed all 3. Goods still on order and stock takes
  go to stock. It is no `allowedTransitions` move, so the web shows its own
  button. The file is locked in DELIVERED and CANCELLED. The lines lock in both too, with a
  single exception: while a delivered PO's invoice is cancelled and no live
  invoice replaces it, Ubah PO opens again, so the Pengganti issued afterwards
  bills the corrected lines (and a delivery-note reprint shows them); the
  Pengganti locks them again. `fn_po_lines_locked` is the rule
  `fn_update_po_items` and the PO read (`linesLocked`, which the web gates Ubah
  PO on) share, and a delivered PO with no invoice at all stays locked. From
  ON_PROGRESS on, Ubah PO keeps what the gate required: the shipping address
  while any product line lacks its own destination, and every product line's
  vendor and harga beli; a reopened DELIVERED edit also keeps at least 1
  product line with a quantity. `fn_replace_invoice` also refuses a PO with no
  billable product line, and the Pengganti passes the whole gate first (see
  Invoice). A PO keeps at least 1 product line and every product line priced
  above 0: the line edit (`fn_update_po_items`) refuses otherwise, and so do
  ON_PROGRESS and DELIVERED, so no Rp 0 invoice is issued. A qty 0 line stays
  allowed, but ON_PROGRESS and DELIVERED need at least 1 product line with a
  quantity. Both moves also pass the completeness gate (the client's PO number,
  client and shipping-address data, a way to reach each line vendor, and the
  lines: a product line with no harga jual, no vendor or no harga beli is named
  by its place and name with each gap, and every quantity at 0 or no product
  line at all is keyed by the PO), a 422 `po_incomplete`; delivery runs it
  again, since ON_PROGRESS edits and client edits can reopen a gap.
  `fn_change_po_status` keeps the line rules, vendor and harga beli included,
  as its backstop. `GET /purchase-orders/{id}/readiness` runs the same gate
  without moving, for UPLOADED and ON_PROGRESS only (empty otherwise), so the
  PO detail shows the heads what blocks the next move before they try it, with
  Lihat dan Lengkapi opening the same Data Belum Lengkap dialog. Its links open
  the fix: Isi No. PO, the client or vendor page, Ganti Narahubung, and Ubah PO
  at the step or line (`?step=2` for the shipping address, `?step=1&line=<id>`
  for a line, read tolerantly by the edit route). Ubah PO's summary step never
  leaves Simpan disabled without a reason: it names the lines a save refuses
  (`poLinesToFix`: nama produk, jumlah, satuan, harga jual, and from
  ON_PROGRESS on vendor and harga beli) and what else `fn_update_po_items`
  would refuse (`poSaveNotices`: the address past the gate, a quantity on a
  reopened delivered PO), each with a link to its step. The gate and the move
  run in a single transaction (`Repo.GatedTransition`): the PO row is locked
  first, so the gate judges the status the move starts from, and the gate's
  client read holds the client row `FOR SHARE`, so a client edit waits and
  DELIVERED copies the buyer the gate passed. Each PO line stores its own name
  and code (`item_name`, `item_code`), copied from the quotation's frozen
  offer, and the PO detail, delivery note and invoice read only those, never
  the catalog (00112 filled the blank names and codes with what they printed).
  Ubah PO saves the name and code each line sends and refuses a product line
  without a name (422, `fn_update_po_items`). In Ubah PO the offer code is
  typed too, and a typed offer name keeps it, since the PO prints its own name,
  code and qty on the delivery note and invoice. Each PO line also keeps the
  client's request (`requested_name`, `requested_impa`, 00140), copied from its
  quotation line on acceptance (00140 backfilled every PO) and edited in Ubah
  PO as the client's PO words it, apart from the offer, so request and offer
  stay side by side for a later matcher. A line sent without `requestedName`
  keeps the stored request, a blank request clears it, a code marked in the
  text moves to `requested_impa`, a bad code is a 422 on
  `items[i].requestedImpa`, the input role keeps it (`keepStoredSale`), and the
  quotation keeps its own. The PO detail shows Permintaan Klien beside
  Penawaran like the quotation, and a line keeps its `quotation_item_id` when
  its product changes. Each PO line stores its own supplier
  (`vendor_product_id`), copied from the quotation line only when that link is
  for the line's product, and the items list and the gate read it from the PO
  line. The line edit takes `vendorProductId` (a link for the line's product)
  or `vendorId`, and refuses a `quotationItemId` from another quotation. A link
  the PO already stores is kept even after its vendor is deactivated; any other
  pick goes through `fn_link_vendor_item`, the link rule
  `fn_prepare_quotation_lines` shares, so an inactive vendor is refused there.
  A harga beli that Ubah PO changes becomes that vendor link's current catalog
  price and quote date (00106), so the next quotation starts from what was
  paid; a price the edit leaves as it was never touches the catalog. The
  delivery note's Address is where the goods go (`deliveryNoteAddress`): the
  shipping line's address, else the single place every addressed product line
  names (compared without case or spacing), else the client's own address,
  which stays live like the To. No row repeats it. Its last column is Notes, a
  note per product line in `purchase_order_items.dn_note` (00114, up to 500
  characters), so a reprint prints the same notes. NULL means never saved: the
  row prints a default worked out at render and on the items read
  (`dnNoteDefault`), "Deliver to:" and the line's own destination when that is
  not the Address, else nothing. A saved note replaces it for good, and an
  empty note prints nothing. `PATCH /purchase-orders/{id}/delivery-note` saves
  `{notes: [{lineId, note}]}` (`fn_update_po_dn_notes`): If-Match is required,
  only the rows sent change, each `lineId` must be a product line of this PO
  (else a 422), and outside ON_PROGRESS and DELIVERED it is a 409 `po_locked`.
  It is for the roles that run the PO (`denyOperationalInput` gate: superadmin
  and operational, `managesPOs` on the web). Ubah PO carries each kept line's
  note over by its `id`, since it replaces every line; a new line starts with
  none. On the PO detail, Unduh Surat Jalan opens `DeliveryNoteModal` for those
  roles: each product row with its saved note or default, Simpan dan Unduh
  saves every row once any changed and then downloads, Unduh with no change
  only downloads, and a refusal shows in the dialog. Every other role, and the
  list's download button, downloads directly. A PO carries its own client and
  narahubung (`company_client_id`, `contact_id`), copied from the quotation on
  acceptance. The gate reads the PO's contact (a PO with no narahubung, such as
  a PO from a quotation without a narahubung, is judged by its client's first
  active contact), and a new invoice copies it as its recipient (the
  quotation's only for an invoice without a PO); 00116 first copied the
  quotation's contact onto every PO still on the quotation's client, so nothing
  shown changed. An accepted quotation's Ganti Narahubung (00126, superadmin
  and operational only) changes only the quotation's contact, the ATTN its PDF
  prints; the PO keeps its own, which only the PO's Ganti Klien changes, so the
  PO and invoice contact may differ from the quotation's. The roles that run
  the PO move it to another client, typically a company of the same holding,
  with `PATCH /purchase-orders/{id}/client` (`{clientId, contactId?}`, If-Match
  required, `fn_po_update_client`) exactly while Ubah PO is open
  (`fn_po_lines_locked`): PENDING, UPLOADED or ON_PROGRESS, and a DELIVERED PO
  while its invoice is cancelled and no live invoice replaces it, so the
  Pengganti issued afterwards copies the new client as it is at issue
  (cancelling the invoice and issuing a Pengganti is how a bill to the wrong
  company of a holding is corrected). A CANCELLED PO, a DELIVERED PO with a
  live invoice or none at all, and any PO with a live invoice are a 409
  `po_locked`, since the invoice copied the buyer, and the cancelled invoice
  keeps the buyer it was filed with. It locks the PO row, then the client row
  `FOR SHARE`, the gate's order; a missing or inactive client and a contact of
  another client or inactive are a 422 on `clientId` or `contactId`, and a PO
  number the new client already uses (`uq_purchase_orders_client_po_number`) is
  a 422 on `clientId`. The same client with another contact only changes the
  narahubung; nothing changed is a no-op. Each change is a history row that
  keeps the status and notes `Klien diganti dari <lama> menjadi <baru>` (or
  `Narahubung diganti menjadi <nama>`, `Narahubung dikosongkan`). The quotation
  keeps its own client. Everything that names the PO's client reads it live by
  id: the list and its search, the delivery note's To and its Address fallback,
  the gate, the invoice made at DELIVERED (`fn_create_invoice` copies the buyer
  from the PO's client) and Total Pembelian, which counts a deal for its PO's
  client (the quotation's while it has no PO). The PO read carries `contactId`,
  `contactName`, `contactEmail` and `contactPhone`, read by id even once
  deactivated, and the PO detail's client card shows the PO's client,
  narahubung, reference and Syarat Pembayaran. A PO keeps its own payment terms
  and client reference (`payment_terms`, `client_ref_no`, 00131, trimmed, NULL
  when blank), copied from the quotation on acceptance (00131 backfilled every
  PO, keeping `row_version`), and its own `ppn_enabled`. The roles that set
  prices change all 3 in Ubah PO, saved with the lines (`fn_update_po_items`:
  an absent value keeps, a blank text clears) while Ubah PO is open; the input
  role keeps them (`keepStoredSale`). The PPN switch sits on the product step
  and the reference and terms on the summary step, which with `CostBreakdown`
  and `v_po_totals` follow the PO's PPN. The quotation keeps its own 3. Its
  Ganti Klien opens the same `ClientChangeModal` for `managesPOs` roles while
  `poClientEditable` (not CANCELLED and not `linesLocked`, the same signal as
  Ubah PO), and the gate's `contact_inactive` gap opens it too. An invoice
  copies the PO's reference at issue (`invoices.client_ref_no`, 00133,
  backfilled from what the detail read before), so a later Ubah PO never
  restates it.
- Invoice: draft, sent, paid, cancelled; overdue is stored only on legacy rows.
  A total off by a rounding difference is corrected in place, number unchanged
  (Sesuaikan Total, `PATCH /invoices/{id}/rounding`, `fn_invoice_round`,
  00154): superadmin and the finance head, draft to Terlambat, always under
  Rp1.000 from the line sum and never below what was paid. `invoices.rounding`
  holds the difference, `total` includes it, and the PDF and Rincian Biaya
  show it as Pembulatan (Rounding on the PDF). DPP, PPN and Coretax never change, and a total equal
  to what was paid settles the invoice. A bigger difference goes through Ubah
  PO and a Pengganti. Draft goes to sent; sent or overdue to paid, which takes
  the payment day (`paidDate`, today WIB when absent, never after today or
  before the invoice date, a 422 on `paidDate`) and stores it in `paid_at` at
  WIB midnight (the history row keeps when it was recorded), and an optional
  proof stored under `invoices/<id>/payment/`, required from finance input;
  marking a paid invoice paid again is a no-op, or a 422 when it carries a
  proof or another day. Each Riwayat Status row opens its own proof (`GET
  /invoices/history/{historyId}/payment-proof/download-url`). Draft, sent or
  overdue go to cancelled with a reason, and only when the invoice has a PO;
  `POST /invoices/{id}/replacement` then issues a Pengganti draft for the same
  PO, once the PO completeness gate passes: the invoice row is locked, then the
  PO row, and `purchaseorders.Repo.LockAndGate` runs in the same transaction
  before `fn_replace_invoice`, so a gap is the same 422 `po_incomplete` with
  its issues, which the invoice page shows in the PO's Data Belum Lengkap
  dialog (Ubah PO links for the roles that run POs). The web keeps the 2 steps
  apart (Batalkan Invoice, then Terbitkan Pengganti on the cancelled invoice),
  since Ubah PO opens only in between. The invoice stores its buyer's name,
  NPWP and address (`buyer_*`, copied by `fn_create_invoice`), and the detail,
  list, PDF and Coretax read those. A client edit never restates an invoice,
  draft included (the PO gate already required a valid NPWP and address at
  DELIVERED); only a Pengganti, which copies the client as it is then, changes
  it. Coretax refuses an open invoice without a valid NPWP with that Pengganti
  route, and an invoice whose client TKU (read live) is not 22 digits starting
  with the invoiced NPWP (`refusedBuyers`, `tkuMismatch`). While the client's
  NPWP still equals the invoiced NPWP, only the TKU is wrong: the reason is
  `tku_invalid` in every status, paid included, and the fix is the Nomor TKU on
  the client page. When the client's NPWP changed after issue, it is
  `tku_mismatch` with the Pengganti route. A paid invoice with no valid NPWP or
  with `tku_mismatch` can no longer be cancelled, so the refusal names it to
  leave out of the export period instead; the bulk workbook refuses as a whole,
  naming every invoice. The refusal is a 422 with `code: "coretax_refused"` and
  a `refused` row per invoice (invoice, quotation, client and reason:
  `npwp_missing`, `tku_invalid`, `tku_mismatch`, `paid`) beside the joined
  `detail`, and the invoice list shows it in `CoretaxRefusalModal`, grouped by
  reason with each fix and links to the invoice (and the client for a missing
  NPWP or a wrong TKU). The list offers no Coretax XML for a cancelled or
  untaxed invoice (`canExportCoretax`). Migration 00123 gave a paid invoice
  imported without a buyer NPWP its client's NPWP where that client is
  certainly the buyer (Indonesian, 16 digits, the same name, and no invoice of
  it storing another NPWP); the rest keep none. Each invoice line keeps its own
  Description (`invoice_items.description`, 00121, up to 500 characters), the
  invoice's counterpart of the delivery note's row notes: NULL means never
  saved and the line prints its destination (nothing when its name already
  carries it, as the shipping line's does, `lineDescription`), a saved text
  replaces it, and an empty text prints nothing. `PATCH
  /invoices/{id}/descriptions` saves `{lines: [{lineId, description}]}`
  (`fn_update_invoice_descriptions`): If-Match is required, only the lines sent
  change, each `lineId` must be a line of this invoice (else a 422), and a paid
  or cancelled invoice is a 409, since it prints as filed, like its dates.
  Superadmin and the finance head write it; finance input is denied, as for
  dates. On the invoice detail, Unduh PDF opens `DescriptionModal` for them
  while the invoice is open (each line with its saved text or destination,
  Simpan dan Unduh saves every line once any changed, Unduh with no change only
  downloads); everyone else, and a filed invoice, downloads directly. A
  Pengganti starts with none. Coretax and the amounts never read it. Each
  invoice keeps its own recipient, who it is sent to and chased with (00129): a
  contact of its client (`contact_id`) or the client company itself
  (`bill_to_company`, its live email), never both. A new invoice takes the PO's
  contact (the quotation's without a PO), a Pengganti keeps the choice of the
  invoice it replaces while the client is the same, an emptied choice included
  (00138), and with no contact a client with an email is billed as the company
  (`fn_invoice_default_recipient`, a BEFORE INSERT trigger, so
  `fn_create_invoice` and the import need no change). Migration 00129
  backfilled every invoice by the same rule, keeping `row_version`. The detail
  and the export read the stored recipient by id even once deactivated, and
  never another person: the detail carries `contactId` and `billToCompany`, and
  the export's Penerima, Email Penerima and Telepon Penerima cells name the
  contact or the company and stay blank without a recipient (Email Klien stays
  the company email). The client has no phone column, so a company recipient
  has none. `PATCH /invoices/{id}/contact` (`{contactId?, billToCompany}`,
  `fn_invoice_update_recipient`) changes it: If-Match is required, any status
  but cancelled (a 409), paid included, since it is who to write to and not
  filed tax data. A contact of another client or an inactive contact, or a
  contact sent with `billToCompany`, is a 422 on `contactId`, and neither
  clears it. Nothing changed is a no-op, and each change is a history row that
  keeps the status and notes `Penerima diganti menjadi <nama>`, `Penerima
  diganti menjadi email perusahaan` or `Penerima dikosongkan`. Superadmin and
  the finance head write it, finance input is denied. The invoice detail's
  client card names it Penerima (Email Perusahaan for the company) and offers
  Ganti Penerima (`RecipientModal`, the client's active narahubung plus Email
  Perusahaan) while the invoice is not cancelled. The PDF prints no contact.
  Both Coretax exports follow DJP's converter v1.6 and its template v1.6.1
  (`invoices/coretax_djp_test.go`): the XML carries every element of DJP's
  sample, `CustomDocMonthYear` included, and in the workbook each DetailFaktur
  Baris names its parent Faktur row, both sheets end in an `END` row, and
  DetailFaktur has DJP's 14 columns. The workbook is built from scratch with
  only those 2 sheets (no REF or Keterangan, no bundled template), bold
  headers, and every column sized to its widest cell so Excel never shows ###.
  Jenis Faktur (`TaxInvoiceOpt`) is always Normal, a Pengganti included, since
  DJP imports only Normal and a replacement faktur is made inside Coretax from
  the earlier faktur; the stored `tax_invoice_type` stays. Every invoice either
  export files is stamped in `coretax_exported_at` (00128) after the file is
  built, the first export kept, so a re-download changes nothing. The list and
  detail carry it, the detail shows Sudah diekspor ke Coretax with its day, the
  list asks in a dialog before exporting an invoice again (the workbook counts
  its exported invoices with `coretaxExported=true`), and a Pengganti names the
  nearest invoice before it that was exported (`filedPredecessorNo`, past any
  cancelled draft between them) and says to make its faktur pengganti in
  Coretax from that faktur, or, when the buyer changed since
  (`filedPredecessorBuyerChanged`), to cancel that faktur there and file a new
  faktur. Kode Barang Jasa is always `000000`, never the IMPA code, since
  Coretax checks a filled code against DJP's own reference. A unit files its
  `coretax_code` (Lainnya, `UM.0033`, when it has none), except on a service
  line (Opt `B`, the shipping line and every Jasa or Pengiriman product):
  Coretax refuses a goods unit such as Unit or Set there ("satuan tidak
  dikenali"), so it keeps only a time unit or Kegiatan and otherwise files
  Kegiatan (`UM.0030`). The same refusal hit a goods line on PCT Persen
  (`UM.0029`, INV-00134 and INV-00139), so a goods line (Opt `A`) on Persen, a
  time unit or Kegiatan files Lainnya. The stored line and the PDF keep their
  own unit (`coretaxServiceUnits` in `coretax.go`). The same way it keeps its
  PO's payment terms (`payment_terms`, trimmed, NULL when blank, 00110, from
  the PO since 00131, so a Pengganti takes what Ubah PO set), which the PDF
  prints as PAYMENT TERMS and the detail shows as Syarat Pembayaran; an invoice
  without terms (its PO named none, or it was made before 00110) prints
  `PDF_PAYMENT_TERMS`, so a reprint never changes. A new invoice or Pengganti
  falls due on its date plus the day count the terms name (`fn_terms_days`,
  00128: the first count anywhere in the text after Net or before day, days or
  hari, any case or spacing, so "7 days", "Net 45", "NET30", "14 days after
  delivery", "Payment 30 days", "14 hari"; working days, "30 hari kerja", "14
  working days", "10 business days", count as ceil(n * 7 / 5) calendar days; 1
  to 365), else 30 days ("Payment in Advance", "TRANSFER - CASH", none). Filed
  invoices keep their due date, and 00163 gave an unpaid invoice that had none
  the date this rule gives. The detail shows the stored `clientRefNo` (00133)
  in the client card. The detail read derives `dueDateDefaulted` (terms with no
  count and a due date 30 days after the invoice date), and the dates card says
  the 30 day default was used. The web never computes a due date. An invoice
  without PPN (`ppn_enabled` false, see convention 9) has no faktur: its
  Coretax XML is a 422 and the bulk XLSX leaves it out. Shipping billed without
  PPN (`shipping_ppn` false, see convention 9) is no faktur line: both exports
  file only the products. Every catalog product has a kind (`items.kind`,
  00142): Barang (`goods`), Jasa (`service`) or Pengiriman (`delivery`), set as
  Jenis Produk on the product page and in Tambah Produk by the catalog writers
  (`kind` on create, absent is goods, and on `PUT /items/{id}`, absent keeps
  it, anything else a 422 on `kind`). Migration 00142 set it by name (Delivery,
  Transport, Pengiriman, Freight, Cargo Fee, Boat to: Pengiriman; Jasa,
  Kalibrasi, Service, Pekerjaan, Pemasangan: Jasa). The shipping line is always
  Pengiriman. An invoice bills a Pengiriman line, the shipping line included,
  only when its PO has no other line of value (`fn_po_billed_lines`, read by
  `fn_create_invoice`, so a Pengganti too): the delivery of a goods or service
  order is billed on a jasa quotation of its own, with its own PO, note,
  invoice and faktur. The quotation, PO, delivery note and their totals still
  show it, so a PO's total can exceed its invoice's. The dialog that confirms
  Dikirim says so, and the invoice page notes the delivery it left out
  (`unbilledDelivery`). A Jasa or Pengiriman line files as a service
  (`goods_or_service` J, Opt `B`), a Barang line as goods. The invoice's DPP
  and discount count only the billed lines, and in steps mode a discount share
  left out with a Pengiriman line makes the invoice snapshot a single nominal
  step of what it bills. The kind is read when the invoice is made and stored
  on the PO line (`purchase_order_items.billed_kind`, 00156), so a later Jenis
  Produk change moves neither the filed invoice nor the PO profit, and a
  Pengganti reads the kind again. Country, email and TKU stay live. Terlambat
  is derived, never set: `fn_invoice_effective_status` (a stored overdue, or a
  sent invoice past its due date) is the single rule the list, summary,
  dashboard and reminder export read. A draft has not reached the client, so it
  is never Terlambat. A delivered PO whose invoice was cancelled with no live
  Pengganti yet is counted as Menunggu Pengganti
  (`fn_invoice_awaits_replacement`, true for the newest cancelled invoice of
  such a PO): `awaitingReplacement` on the invoice summary, a list card that
  opens the list with `awaiting=1` (`awaitingReplacement=true` with cancelled
  invoices), and `invoices_awaiting_replacement` among the dashboard tasks. The
  invoice list leaves cancelled invoices out until Dibatalkan is picked in its
  filter; a cancelled row opens itself with `?invoiceId`, since the quotation
  route shows the newest invoice, its Pengganti once it exists, and offers no
  Coretax XML, which the API refuses for a cancelled invoice.

Status labels are Indonesian and come from the API (`StatusLabel` in each
package); `src/lib/status.ts` mirrors them for fields that carry only the key.

Clients get a 4-digit number from the server. A blank number on create is
filled by `fn_next_client_number`; a typed number must be 4 digits and unused.
The function cannot see a typed number another create has not committed, so a
blank create that loses that race retries up to 3 times, each in its own
savepoint (`clients.Repo.Create`), while a typed number that loses it stays a
422. It stays editable after quotations use it, since no document number embeds
it.

A client or vendor entered by mistake is deleted for good (Hapus Permanen,
`DELETE /clients/{id}`, `DELETE /vendors/{id}`, no migration) only while no
document uses it: for a client no quotation, PO or invoice, counted in any
status and including a document that names any of its contacts; for a vendor no
quotation or PO line through any of its links. Active and inactive records
alike. A used record is a 409 `in_use` (`httperr.InUse`) whose detail says
where, for example "Klien ini sudah dipakai di 3 quotation, 1 PO dan 1 invoice.
Nonaktifkan saja.", and deactivating stays the way to retire it; a missing
record is a 404. The client's contacts or the vendor's links
(`vendor_products`; there is no price history table) go in the same
transaction, the linked items stay. The repo locks the row and its children
`FOR UPDATE NOWAIT` before counting: a document being saved holds a key lock on
them, so the delete is refused at once with a retryable 409 (SQLSTATE 55P03,
mapped by `httperr.FromDBErr`) instead of queueing into a deadlock, and a
document saved after the locks waits and then fails its foreign key as a 404.
The handler logs `permanent delete` with the user, entity, id and name, since
the row is gone. The logo object stays for `cmd/orphan-blobs`, which sweeps any
key no row names. The mount gates already decide who may: the client writers
(all but finance input) and the catalog writers (superadmin and both
operational roles), mirrored by `editsClients` and `canWriteCatalog` on the
detail pages, whose `PermanentDelete` dialog shows any refusal inline, and a
refusal for a record in use adds where to deactivate it instead
(`deactivateHint`: the Status Klien or Status Vendor switch, then Simpan).

A vendor needs its name, and an active vendor a way to reach it: at least 1 of
phone, email, Link Toko or address (Alamat, `location`; 00136 made
`contact_name`, `phone` and `email` plain columns in place of `contact_info`).
Each is optional on its own, and a create or an active save with all 4 blank is
a 422 with `vendors.MsgVendorReach` on `phone`, `email`, `storeUrl` and
`location`. The handler trims each, and a blank address stores NULL. The phone
follows `validate.Phone` (`vendors_phone_check`, 9 to 15 digits), the email
`validate.Email`. The narahubung (`contactName`) is optional and never blocks
anything. A PUT replaces, so an absent field is cleared. The vendor forms show
the 4 under a single hint; the product dialog's Tambah Vendor Baru has no
address field, so its hint names the other 3. The gate's only vendor gap is a
vendor with none of the 4 (`vendor_reach`, labelled Telepon, Email, Link Toko
atau Alamat), which blocks ON_PROGRESS and DELIVERED, and so the delivery note
number, and links to the vendor page in Data Belum Lengkap. It applies only to
a PO made after 00136 (`purchase_orders.vendor_reach_gated`, FALSE on every
older PO), so an order already running is never held by vendor data it never
needed.

A client's NPWP follows a single rule, `validate.ClientNPWP`, mirrored by
`optionalNpwpError` in the web: an Indonesian client (country IDN or blank) has
the 16 digits Coretax files, typed with or without separators and stored as
digits only (`validate.StoredNPWP`; the printed form overflows the 20-character
column); a foreign buyer keeps its own tax id. The PO gate refuses ON_PROGRESS
and DELIVERED on a malformed Indonesian NPWP, since the invoice issued at
DELIVERED would fail the Coretax export.

An Indonesian client's Nomor TKU is blank or 22 digits starting with its NPWP
(`validate.ClientTKU`, mirrored by `optionalTkuError`), typed with or without
separators and stored as digits only (`validate.StoredTKU`), else a 422 on
`tkuId`. A save that changes neither the NPWP nor the TKU keeps an old bad TKU.

A contact needs an email or a phone. Create, and a PATCH whose result keeps
neither (a stored email the body leaves out still counts), is a 422 with
`clients.MsgContactReach` on both fields, mirrored by `contactReachError` in
the web; a missing client or contact is a 404 first. Imported contacts may lack
both: they stay listed and deletable, and the quotation wizard completes a
picked contact in place (`ContactCompletion`, step 1 waits for it). An active
contact's email is unique within its client only (`idx_company_contacts_email`,
00102), since the same person can serve 2 clients of a group. The client card
on the quotation, PO and wizard pages shows the document's own contact: the
quotation detail and the PO read carry `contactEmail` and `contactPhone`, read
by id like the PDF, and the card never borrows the company email or the
client's first contact. The wizard's client rows name the client only, and its
picker (`useClientPicker`, shared with Ganti Klien) pages every active client
by name 10 at a time (`pickerWindow`), a search paging its hits the same way.

The 2 web links follow a single rule. A vendor link's `product_url` is where
the vendor sells that product (Link Produk), and a vendor's own `store_url`
(00115) is its shop (Link Toko). `validate.ProductURL` and `validate.StoreURL`
keep only an http or https address with a host (a 422 on `productUrl` or
`storeUrl`, each with its own message), mirrored by `productUrlError` and
`storeUrlError` in `lib/store-link`, so the anchor never runs script. The
vendor create and edit forms (`VendorAddModal`, `VendorDetail`, and the product
dialog's Tambah Vendor Baru) write Link Toko, with the vendor writes' roles.
Link Toko is among the 4 ways to reach an active vendor (see the vendor rule
above). An update that saves it inactive, the deactivate switch included, takes
all 4 blank, so retiring a vendor needs no new data. A vendor stored without
any stays valid until it is next saved active or until any of its gated PO
lines meets the gate. The vendor, product vendor, quotation line and PO line
reads carry it (`storeUrl`, `vendorStoreUrl`), and `StoreLink kind="store"`
shows it beside the vendor's name on the vendor list and page, the product page
and under each quotation and PO line. Internal names keep the older store
wording for the product link (`StoreLinkModal`, `onEditStoreLink`,
`storeLinks`). Link Produk is set by 2 writes. `POST /items/{id}/vendors` sets
it on its own, and a cleared link is sent as null. An unsent `costPrice` keeps
the stored harga beli and its quote date, so Ubah sends the price only when it
was changed. Its callers are the Tambah Vendor and Ubah dialogs on the product
page and `features/items/StoreLinkModal` (Tambah Link Produk, Ubah Link
Produk), which sends only `vendorId` and `productUrl` and is opened under each
line on the quotation and PO detail, only for a vendor the product already
links, since a link alone would create a vendor link at harga beli 0. A line
save carries it too: a quotation line and an Ubah PO line take an optional
`productUrl`, which `fn_prepare_quotation_lines` and `fn_update_po_items`
(00117) write to the vendor link the line uses or creates. An absent key keeps
the stored link, a blank link clears it, a line with no vendor link (Tidak
Ditawarkan included) writes nothing, and a bad link is a 422 on
`items[i].productUrl` (`validate.OptionalProductURL`). So the product dialog
(`ProductAdd`, in the wizard, the draft editor and Ubah PO) has a Link Produk
field beside the picked vendor, linked or not, filled with the stored link and
checked with `productUrlError`. It sends the link only when it changed, and a
vendor change drops what was typed. The wizard keeps the typed link on its line
until Buat Quotation. Both are offered only to the roles that write the catalog
(`canWriteCatalog`, passed as `storeLinks` to `ProductAdd` and as
`onEditStoreLink` to `ProductTable`). Every role that saves a quotation or PO
line writes the catalog, so the server needs no gate of its own: the mounts
already refuse the rest. A save refreshes the item's vendors and the quotation
and PO queries, which read the link live. Every other role only sees it.
`StoreLink` shows Link Produk in a new tab on the product and vendor pages,
under each offer on the quotation and PO detail, and beside the picked vendor
in the quotation product dialog.

Harga beli on a product line is never blank, and only a Pengiriman product may
cost 0: a Barang or Jasa line needs more than 0. `fn_cost_missing(item, cost)`
is the single rule, read by the quotation send, the PO gate, Ubah PO and the 2
PO moves (00147), and `costMissing` in `features/items/itemKinds` mirrors it
from the product's `kind`. A stored 0 on any other kind shows as blank, and the
product dialog refuses a typed 0 with the reason under the field. Harga jual
stays above 0 on every offered line, Pengiriman included.

A product is its name and unit. Create, `PUT /items/{id}` and the rename refuse
an active product whose name (case and spaces aside) and default unit another
active product has, a missing unit matching any, unless both hold different
IMPA codes (`items.name_twin`, a 422 on `name`). So a size or a pack is part of
the name, as "(per pasang)" and "(per lusin, 12 pasang)". A pair stored before
the rule still saves while its name and unit stay, and the import, which reuses
a matching name first, is not checked.

So a unit separates products by itself (00155), with no step for the user. A
quotation or Ubah PO line that offers a product without an IMPA code in another
unit than its own is stored on the same name in that unit (`fn_item_for_unit`,
called by `fn_prepare_quotation_lines`, `fn_update_po_items` and, since 00158,
by Stok Awal and the nota lines without a PO line, so new stock lands on the
product of its unit): the active product that has both, else a new product with
the same kind and description. Its advisory lock comes before any vendor link
lock. Tambah Produk, Ubah, the rename and an import with `autoCreate` take the
same lock before they look for a twin (`Repo.SaveUnique`), so 2 users never add
the same product twice. A product without a unit takes the first unit it is
offered in, unless a line already used another or an active product of the same
name has that unit. A product with an IMPA code never splits, and a PO line whose product and unit
did not change keeps its product. The product page names and links the other
units that share the name, since a rename is not carried over to them. A vendor
price belongs to its product's unit (`fn_item_sold_in_unit`): a line, a nota or
Ubah PO in another unit never writes it, and `GET /items/recommendations`
(`unitIds` aligned with `itemIds`) gives a price only in the asked unit, naming
the product it would use in `offerItemId`.

A harga beli far from usual only warns and never blocks (`costWarning`): it
equals the price per the product's other unit, or it is 3 times above or below
the median of the other stored vendor prices. The product dialog and Tambah
Vendor show it under the field, and the RFQ import adds it to the lines to
check, as it does a unit that differs from the product's.

An IMPA code belongs to a single active product (`uq_items_impa_code_active`).
The import and Salin ke Offer match the code first, so a row whose code an
active product holds reuses it whatever its name, and only an unknown code is
auto-created, under the request text as typed. When that text was abbreviated
or wrong, Tambah Produk Baru with the right name and the same code is refused:
the 422 on `impaCode` (create and `PUT /items/{id}`) keeps its field message
and carries `code: "impa_taken"` with `impaHolder` (`items.IMPATakenProblem`:
id, name, code, default unit), never the item being saved. Inside a document's
product dialog the refusal names the holder and offers Pakai Produk Ini, which
picks it as a search hit does, and, for roles that write the catalog, Ganti
Nama Jadi the typed name. That calls `POST /items/{id}/rename`, which changes
the name only, wherever the product is used: a quotation past draft keeps its
frozen offer, and PO and invoice lines their own name, so a rename reaches only
the catalog and the drafts that read it, exactly as the product page Ubah (`PUT
/items/{id}`) always has. Items carry no row version, so the rename takes no
`If-Match`. The client, vendor, product and user pages carry none either: on
Simpan they read the record again and send only the typed fields over it
(`useRecordForm`, `mergeTypedFields`), so another user's change to a field
nobody touched here is kept. The product page Ubah and the catalog's Tambah
Produk link the holder's name to its page instead.

## IMPA codes

An IMPA code is 6 digits. `validate.IMPA` (mirrored by `lib/impa` in the web,
`fn_impa_code` in the database and `cell_values.impa_code` in the import, all
pinned by `validate/testdata/impa_rules.json`) reduces the forms people type
(`IMPA 190105`, `(190105)`, `19 01 05`) to the digits and reads a blank or "-"
as no code. Anything else is a 422 on its field with `validate.IMPAMessage`:
`impaCode` on item create and update, `items[i].requestedImpa` on quotation
lines, `requestImpa` on client requests, `items[i].itemCode` in Ubah PO and
`rows[i].impaCode` in match-rows. A CHECK on `items.impa_code`,
`quotation_items.requested_impa` and `offered_impa`,
`quotation_item_requests.request_impa` and `purchase_order_items.item_code`
(00113) keeps every other value out; 00113 validates each CHECK only when no
stored row breaks it and otherwise names the count in a notice and leaves the
row as it was. An RFQ code cell that is not an IMPA code (a row number, the
client's own code) is dropped.

Matching (`items/matchrows.go`, the RFQ import and Salin ke Offer) runs per
chunk in this order. First the past offer (`items.match_history`, source
`HISTORY`): a quotation line whose request text is the same, in upper case with
spaces folded and closing punctuation dropped, gives the item it offered. A
coded row takes only a line with no code or the same code, and only an offer
whose product holds that code, or holds no code while no active product holds
it, so an exact code holder beats a past offer. A draft line counts only once
it names a vendor, and the `clientId` the request names ranks that client's
lines first, then accepted lines, then lines past draft, then lines with a
vendor, newest first. So a client's reordered RFQ finds what was offered
before, ahead of any catalog copy of the request. A row still open then tries
the near past offer (`items.match_history_near`), only with `clientId` and only
among that client's lines: either text is the other plus more words, or their
similarity is 0.85 or more, both hold exactly the same numbers in the same
order (`tokenNumbers`: single digits too, a repeated number once) and pass the
number, unit and variant rules below (`conflicts`), so another size or part, or
a size only 1 of them names, never matches, with the same code rule and an
accepted line first. A row without a code whose text is an active product's
name skips it, so that product wins. It fills the offer like history but carries `review`
(the request text differs slightly). A line marked Tidak Ditawarkan is never
history, so it stays open. Then a row with a code resolves only by that exact
code among active products; when no product holds it, `autoCreate` adds a
product under that code, else the row stays unmatched; it is never matched by
name. Only a row without a code is matched by name, first by tokens
(`items/similar.go`, source `CATALOG_SIMILAR`), then by trigram. The token
matcher reads every active product once per import (`items.match_catalog`) and
normalises both sides like the R4 duplicate audit: upper case, letters split
from digits (`6205ZZ` is `6205 ZZ`), units folded (`1/2"` is `1/2 IN`), common
Indonesian words translated (`TALI` is `ROPE`) and filler words dropped. Each
token weighs by its rarity in the catalog, and a product scores 0.7 of its own
weight found in the row plus 0.3 of the row's weight found in it, so a long
request with specs still finds a short name. The 4 number rules that reject a
product before scoring are a part number of 3 or more digits on each side that
the other lacks (6204 never takes 6205), the same for shorter numbers (P-9
never takes P-46), a row whose part numbers the product holds none of, and a
product with no number at all for a numbered row (a bare Bearing never takes
6205ZZ). A whole size with its fraction is a single number (`2 1/2` never takes
`2`), `1,000 KG` and `1.000 KG` are 1000 while `0,125` and `2.500` are
decimals, after a part number 2Z reads as ZZ and 2RS1, 2RSH, 2RSR, DDU and LLU
as 2RS, glued to a clearance too
(`6205-2ZC3`), and a product naming another variant of a group the row names is
rejected too: colour, material (SS, black, galvanized, brass), side, inner or
outer, Phillips or flat, male or female, gas, size word, and ZZ or RS seals
(the groups of the R4 audit). Spellings of the same variant are folded first
(GALV and GALVANIS, KIRI and LEFT, INNER and INTERNAL). TANPA, WITHOUT or W/O
excludes the next word, so
6205ZZ C3 never takes 6205 ZZ TANPA C3. A bearing clearance (C2 to C5, CN) is a
single word of its own variant group, read glued too (`6311C3`), and keeps its
digit, so an MCB's C3A still differs from C4A. Each number binds to the unit
after it, across an X or a range (`10 X 5 M`, `220-240V`), and a product with
the same unit but no number in common is rejected, so 2 TON X 1 METER never
takes 1 ton x 2 meter and a 60W lamp never takes 100W. A number in brackets of
only sizes and measures, such as (ID 40mm, OD 90mm), costs the product nothing.
A brand (`items/brand.go`, a reviewed list of makers in the catalog, leaving
out words such as 3M, Standard or Crocodile) never rejects, since people offer
an equivalent of another maker: when the row names a brand, another brand and
an origin word (Japan, Original) cost the product nothing, a product carrying
the asked brand ranks first, and a brand alone matches only a product whose
every word the row holds. A row number the product lacks only flags it. The top
product needs 0.6 (or the request's higher `minScore`), a product with the same
words in the same order comes first, then ties go to a priced product, then the
lower id. `review` (`reviewFor`, the same for the trigram pick below) names
every gap at once, the numbers, a clearance and an asked brand the offer lacks
("Angka 6200, kode C3 dan merek SKF di request tidak ada di nama offer."), else
a score under 0.85 says the name is only similar. Measured on every filed
request of prod (2026-12-11), it matched the offer people chose on 1730 of 2535
rows without a code against 1624 before, made 333 other picks against 342
without the brand and unit rules, and left 472 unmatched against 536. Most
other picks it makes without `review` are a duplicate of the same product still
in the catalog. Before the name is matched or a product is added, `requestName`
drops the lines the others already say: a first line that heads 2 or more
requests of the match whose words all recur below (Series 6200ZZ over a group
of bearings), and any line whose words and numbers recur elsewhere, where a
SERIES line's 6200 counts as the series of a 6205 below. Words compare exactly,
so a dropped line never changes the token match. A product added from a row
takes that text on a single line, and the request keeps its own lines. Every
item name is stored on a single line (`singleLine` in the create, update and
rename handlers). A row it leaves goes to `items.match_candidates`: up to 10
candidates from `fn_match_request`, plus active products whose name holds every
number of the row (`CATALOG_NUMBER`, scored both ways), each dropped when it
breaks the number rules above. `choose` (`items/matchguard.go`) then keeps its
own number rule: every run of 2 or more digits is a number, a candidate sharing
none of the row's numbers is a different product (bearing 6330 never takes
6311), a candidate missing some is kept but flagged, and a `CATALOG_NUMBER` hit
on a number of 4 digits or more passes from 0.25, since that is a part number.
A name holding every number wins, then a priced item scoring 0.8 or more, then
the score. A pick that is not sure carries `review`, the Indonesian reason to
check it. The quotation RFQ import sends `clientId` and no `autoCreate`, so it
does what Salin ke Offer does for every row: past offer, code, name, and a row
nothing matches keeps its request with no offer and carries `newName`, which
the line keeps for Buat Produk Baru. Every imported line starts unchecked (see
Sudah Dicek). Ubah PO's import still sends `autoCreate`, since a PO line needs
a name: only a row nothing matches is added to the catalog under its `newName`
(and code), a single product per text or code within the import, and added rows
never match each other by similarity, so 2 new sizes stay 2 products, even 100
rows apart in another chunk. A product added under a code also claims its text,
and the dedup key is the clipped name (`clipName`, 500 characters, cut between
words), so neither twin makes a second product. A CSV may split its cells by
comma, semicolon (Indonesian Excel) or tab, whichever finds the most columns in
the header (`bestCSV`). A header with kode or code is the name column only when
it also says nama, name or deskripsi, or when no other header fits. In a text
quantity with both separators the last separator is the decimal, and a lone
`1,000` stays 1 and carries `qtyText`, so the import lists a matched line to
check. An RFQ name cell holds up to 4000 characters (`rfqMaxName`), a code or
unit cell 500. The banner counts each group (from an earlier quotation,
catalog, not in the catalog or added to it, to check), and lists the lines to
check with Periksa (`importReview`). A search whose query is a code
(`fn_search_items`, `/items/search`) returns only its holder, and no search
compares codes by trigram similarity; a partly typed code still finds codes
containing it.

A name never repeats its own row's code. `fn_impa_split(name, code, move)`
takes the code out of the text, bare, marked `IMPA` (with or without a space)
or in brackets, with its ` - ` separator, and tidies the line it was on; a code
inside a longer token (`XJ-190105-B`, `A190105`), another row's code and words
like IMPACT stay, and a text that was only the code keeps it. With `move`, an
empty code takes the only code the text marks `IMPA`. Triggers run it on every
write: requests (`requested_name`, `request_text`) move, offers and PO lines
(copies of the catalog) and products only strip. A product's marked code moves
into its empty field only in the item create and update handlers and in the
import, after checking no other active product holds it, since a trigger could
hand it to the wrong row in a bulk load. Migration 00113 cleaned every stored
product, quotation line, request and PO line the same way. Invoice lines are
never touched: they are what went to DJP through Coretax.

The web keeps Kode IMPA and Nama Produk as 2 fields: the product dialog has a
typed Kode IMPA Request beside Nama Produk Request, and a read-only Kode IMPA
Offer (the picked product's) beside the Nama Produk Offer search, which still
takes a code or a name. Lists, the request and offer cells (`RequestOffer`) and
the pickers show the code apart from the name, a missing code as "-"
(`impaLabel`, display only). A request keeps the client's line breaks, which a
single-line input would drop and glue the words, so the dialog and the
Permintaan editor show it on a single line and send the stored text back unless
it was edited (`lib/single-line`, `keepLines`), Salin ke Offer included, and a
paste into any single-line input turns its line breaks into spaces
(`pasteSingleLine`, a capture listener in `main.tsx`). The dialog asks
Konfirmasi Perubahan Harga only for a price that was above 0, so pricing an
imported line asks nothing. The quotation PDF prints the request in 2 columns,
IMPA (1 cm, 6 digits) and Request Item, as wide as Offer Description (a request
without a code prints a grey "-"). Every other PDF product cell (the
quotation's offer, the delivery note and the invoice) prints the code first,
then the name, `790269 - Lampu` (`pdfgen.ProductLabel`): the code is tied to
its hyphen, so a wrap moves only the name, and a line without a code prints its
name alone. Prices and amounts are whole rupiah, so on the quotation and
invoice Unit Price is 2.0 cm (up to Rp999.999.999) and Amount 2.2 cm (up to
Rp9.999.999.999), the widths the layout fixtures carry.

## Units

A unit (Satuan) keeps the short code every document exports (PCS,
PKT), never changed once used. Migration 00167 made the codes
English on request (LBR became SHT), on old documents too. Units 1 to 33 carry
the DJP Coretax names and codes UM.0001 to UM.0033; the ship-supply units map
to UM.0033 and are named by the long form of their code (TIN Tin, PKT Packet,
RLS Rolls), a single name with no slash. Every other way a unit is written is
an alias in `unit_aliases` (migrations 00109, 00111, 00118 and 00122): PC,
PIECES and EA for PCS, CANS for CAN, TINS for TIN, SHEET, LEMBAR and LBR for SHT,
PACK for PKT. An alias is stored normalised by `fn_unit_text` (upper case, a
single space between words, no trailing dot), and triggers refuse an alias
equal to a code, a code equal to an alias and a code equal to another code
whatever its case (00139), so a text names a single unit; an ambiguous text (MT
is Metrik Ton, LB is also the pound, KALENG is a can or a tin) stays out. `GET
/units` lists each unit's `aliases`, and the web resolves typed and imported
unit text through a single helper (`features/units/match`: `unitIndex`,
`resolveUnit`, the same normalisation), used by the wizard check and its
submit, the RFQ import (which shows the resolved code), Ubah PO and the unit
picker, whose row reads `CODE - Name` and names the alias a query matched.
Never add a unit for a new spelling: add an alias. A new unit or alias comes in
a migration that names units by code in JOIN form (a database without master
data skips it), and the same rows go into `db/seeds/01_master.sql` and
`testutil.SeedMasterIfMissing`; a migration test keeps the 3 alias lists equal.
The server reads no unit text, so nothing there resolves a unit. The historical
import (`db/import/unit_map.py`) reads the codes and aliases from
`01_master.sql`, so it resolves a spelling as the app does; only its reviewed
`IMPORT_OVERRIDES` come first, each to OTH (AMP in the old files is an ampoule,
never Ampere). Migration 00118 added VOL Volume (a volume of a publication:
tide tables, almanacs, log books), SCT Sachet and STRP Strip (a strip of
tablets), so the import maps vol, sachet and strip to them instead of OTH.
Migration 00142 added BAG Bag (BAGS, SAK, KARUNG), the sack sand and sawdust
come in, which had been picked as PCT Persen.

Migration 00122 made CAN Can a unit of its own beside TIN (CAN and CANS left
TIN, and KALENG left too, since it means either, so the user picks; a rebuilt
historical seed maps it to the OTH fallback), and retired OTH
(`units.is_active` false). A retired unit is never deleted: what was filed with
it (a sent quotation, a PO, an invoice, Coretax) keeps it and prints it, and
`GET /units` still lists it with `isActive` false so a stored line shows its
code. Nothing picks it again: `fn_refuse_retired_unit` refuses it (P0014,
"Satuan OTH sudah tidak dipakai. Pilih satuan lain.") in
`fn_prepare_quotation_lines`, so every draft save, in `fn_update_po_items`
unless the line keeps the unit its `id` already had, in a nota line that buys
for no PO line, in new stock (Stok Awal and a first count), and as a product
default (`items.create`, `items.update`, a 422 on `defaultUnitId`, a product
keeping it allowed). `fn_revise_quotation` copies it as no unit, so the
revision asks for a unit before it is sent, while accepting a sent quotation
and issuing its invoice copy it as filed. Migration 00122 cleared it from
product defaults and draft lines. The web picker (`matchUnits`) never offers
it, a select shows it only on the line that keeps it (`unitChoices`), and the
wizard check names it (`unitIssue`). The import keeps OTH as its fallback,
since it rebuilds the history that carries it.

## Cash and Bank

Kas & Bank (`/cash-entries`, `internal/cashentries`, migrations 00105 and
00151) is the single ledger of money in and out. A manual entry has a date,
Masuk or Keluar, an account, a free-text category (the form suggests those in
use), an amount above 0 and a note. A payment of an invoice or a nota is an
entry of the same table (`invoice_id`, `purchase_id`), never a copy, so the
ledger, Piutang & Hutang and the invoice status cannot drift apart. Superadmin
and the finance roles reach the page; finance input lists, adds and edits, and
only the finance head and superadmin delete or export. An edit needs `If-Match`
with the entry's `rowVersion`. A linked entry is not edited: a wrong payment is
deleted and recorded again, which locks its document first and returns a paid
invoice to Dikirim. A payment a refund rests on is not deleted before that
refund (`fn_cash_delete`, 00152), and an entry is dated from 2000 to today
(`validate.PastDay`). The page totals Masuk, Keluar and their difference over
the current filter. Its search also matches the linked invoice (number, old
number, buyer) and nota (PB number, nota number, vendor), since a typed note
replaces the text that names them, and the Kategori filter ignores letter case.
Entries do not feed the financial dashboard or Laba Bersih, which stay paid
product DPP minus cost of goods: a capital injection or a loan is not profit.
Every create, edit and delete writes a `cash_entry_history` row (00129) in the
same statement: the action, the user, the time and the entry's fields before
and after as JSON. `entry_id` has no foreign key, so a deleted entry keeps its
history. Entries made before 00129 have none. Superadmin and the finance head
read it: `GET /cash-entries/{id}/history` shows as Riwayat in the entry's
dialog, and `GET /cash-entries/deleted` (paged, newest delete first) as Catatan
Terhapus on the page. The amount is a `MoneyInput` like every other rupiah
field.

Money rules (`internal/ledger`, `features/ledger`, 00151):

- An account (Rekening, `bank_accounts`) has an opening balance and day, and
  its balance adds the entries from that day on. Migration 00151 made Rekening
  Utama and put every older entry on it. An inactive account takes no new
  entry.
- `fn_invoice_pay` (`POST /receivables/{id}/payments`) records a part or the
  whole of a sent or late invoice. What settles it is the money plus the PPh
  the client withheld (`pph_amount`, `pph_doc_no`), never above what is left
  (PPh alone may settle the rest, with amount 0), and the payment that settles
  it moves the invoice to Dibayar on the latest payment day. The status route's
  paid move records a single entry for the rest, so no invoice paid since 00151
  lacks its entry. An invoice with payments is cancelled only with its
  delivered PO, which first records the payment of an invoice paid before 00151
  (dated on its payment day), so that money waits too. The client's money then
  waits in Piutang as Lebih Bayar (`fn_invoice_held_amount`, without the PPh)
  until Uang Kembali records it going out (the same route with `direction` out,
  `fn_invoice_refund`, not for finance input).
- An invoice from before the system is typed in Piutang (Catat Invoice Lama,
  `POST /receivables`, `fn_opening_invoice_create`, 00154): client, number,
  date, due date (30 days when blank) and total. It is an `invoices` row with
  no quotation and no PO, sent, without PPN and with DPP 0, so revenue, Rekap
  Pajak and Coretax skip it while Piutang, payments and the reminder export
  read it. A number already in the system, or a number a delivery note still
  waits to bill, is refused. It has no page and no PDF, so a list row without
  `quotationId` shows neither. The finance head and superadmin delete an old
  invoice with no payment (`DELETE /receivables/{id}`).
- The bukti potong often comes later: `PUT
  /receivables/{id}/payments/{paymentId}/withholding-slip`
  (`fn_set_withholding_slip`, If-Match the payment's own version) changes only
  that number, paid invoices included, and logs it in the entry's history.
- `fn_purchase_pay` (`POST /payables/{id}/payments`) pays a nota, or takes
  money back (`direction` in) up to what was overpaid. A cancelled nota owes
  nothing, so what was paid shows as Lebih Bayar until it returns. A nota is
  due 30 days after its date (`v_payables`). Only superadmin and the finance
  head see payables or pay vendors.
- Nota prices are before PPN. `purchases.ppn_amount` is owed to the vendor but
  never enters the cost, since it is creditable. It is at most 12% of goods
  plus ongkir, rounded up (`fn_purchase_ppn_check`, 00152). The buyers type it
  on the nota, and the finance head sets it with the faktur number and date
  (`PUT /payables/{id}/tax`), also after the nota arrived. While a faktur is
  stored, the buyers can change neither the PPN nor the vendor, and a nota with
  a payment keeps its vendor (`fn_purchase_save`).
- Goods sent back with a cancelled PO lower PPN Masukan only through their nota
  retur (00169, `purchase_return_notes`, 1 per nota and PO), which the company
  makes in Coretax as the buyer. The finance head copies its number, date and
  PPN in Hutang (Nota Retur, `PUT /payables/{id}/returns/{poId}/note`, If-Match
  the nota, blank number and date remove it), starting from the PPN of the
  returned goods (`fn_purchase_tax_returns`). It needs the faktur, is dated
  from the faktur to today and never takes more PPN than the faktur has left.
  A faktur with a nota retur is not cleared or moved after it. The PPN falls in
  the month of the nota retur, so a filed month never changes.
- Rekap Pajak (`/tax-recap`) lists PPN Keluaran by invoice date (a draft
  too once it was exported to Coretax), PPN Masukan
  by faktur date (only notas with a faktur), Retur PPN Masukan by nota retur
  date as a negative row, and PPh withheld by payment day, leaving out an
  invoice that was cancelled with its PO. It counts the returns still without a
  nota retur. The base of a PPN Masukan row is the goods and ongkir of the nota,
  whatever came back later.
  The base of a PPN Keluaran row is the DPP of the lines with PPN, so shipping
  without PPN is left out as in Coretax.
- The web records a payment only through `PaymentsCard` and `PaymentModal`,
  on the invoice, the nota and the bill lists. Every write calls
  `invalidateMoney`.
- Unduh Label on a PO (`GET /purchase-orders/{id}/labels.xlsx`) is an Excel
  with No., Nama Item, Qty, Satuan and PO Ref., numbered as the delivery
  note is.
- `replace_business_data.sql` (`make replace-business-data-dev`) keeps the
  manual entries and refuses to run once purchases, stock, linked payments or
  old bills exist.

## Purchasing, Stock and Actual Profit

Purchasing records what the company buys from vendors, keeps a stock
ledger, and turns a PO's planned harga beli into its actual cost
(migrations 00143 to 00149).

- A purchase (Pembelian, `purchases`, `internal/purchases`) is a single vendor
  nota: a `PB-00001/GNS/XII/2026` number from `fn_next_doc_no('PB')`, the
  vendor, date, the nota's own number (`receipt_no`), ongkir and lines.
  Statuses are ordered, shipped, received and cancelled (Dipesan, Dikirim,
  Diterima, Dibatalkan), each move a `purchase_status_history` row. A live nota
  number is unique per vendor (`uq_purchases_vendor_receipt`, case blind,
  cancelled left out). A nota may serve several POs and stock at once.
- Each line (`purchase_lines`) names its item, unit, qty and harga, and
  optionally the PO line it buys for (`po_item_id`, `po_qty`); the rest of
  its qty goes to stock. The ongkir is spread over the lines by value in
  sen (`fn_spread_cost`, largest remainder, the same spread
  `fn_discount_shares` now calls), so harga modal per satuan is the line
  plus its ongkir share over its qty. `fn_purchase_line_po_cost` gives the
  PO its share. The case table `purchases/testdata/landed_cost.json` pins
  the spread for SQL and the web. A received or cancelled nota is frozen
  (`trg_fn_purchase_lines_filed`): only `po_item_id` and `po_qty` change.
- Stock (`stock_movements`, `internal/stock`) is an append-only ledger per item
  and unit, kinds opening, purchase, purchase_cancel, purchase_return, adjust,
  take and return, valued at the weighted average (`v_stock_balances`). The
  only writer is `fn_stock_post`: it locks the item (several items through
  `fn_stock_lock`, in id order), takes new stock (Stok Awal, a count) only for a
  Barang item, refuses an outflow above the balance (`fn_stock_out_amount`, 422
  on `qty`), and values an inflow without an amount at the current average.
  `trg_fn_stock_movements_immutable` refuses every update but a `po_item_id`
  relink, and every delete. Test cleanup removes these rows under
  `session_replication_role = replica` (`testutil/cleanup.go`).
- A PO line is covered when received purchases and stock takes, less
  returns, reach its qty (`fn_po_line_coverage`). `fn_po_profit` and
  `v_po_profit` give the sales value, the planned cost, the actual cost and
  the best known cost (actual plus the plan of what is still open). Only
  billed product lines with a qty count. A Jasa or Pengiriman line never
  blocks Aktual and costs nothing once the PO is tracked. Laba is Aktual
  when every billed goods line is covered, else Estimasi.
  `purchase_orders.purchase_tracked` is TRUE on every PO made since 00143 and,
  since 00170, on every older PO that was still open then, so Tambah
  Pembelian lists them. An older PO already delivered keeps its plan until
  someone records its purchases.
- A recommended price older than 6 months is never offered: `fn_price_is_fresh`
  is the only owner of the limit, and the reads send `priceExpired`,
  `costExpiredOn` and `sellingExpiredOn` instead. Entering the same price again
  confirms it: the vendor dialog (`items.add_vendor`), a quotation line
  (`fn_renew_entered_prices`, called by the quotation writers) and Ubah PO
  date it today. A save that only carries the price the document already held
  renews nothing, so a new qty never revives an old price.
- Harga beli in `fn_recommend_lines` is the newest purchase of the item in
  its default unit, at its cost with ongkir, before any vendor link price.
- An ordered nota links its vendor at harga beli 0. Receiving it writes the
  nota's price and date on a link still at 0.
- Ubah PO refuses dropping a PO line with a live purchase or stock take,
  changing its product or unit, and a qty under what is covered
  (`fn_po_line_cost_state`), and a PO with recorded costs is not cancelled
  (`fn_po_has_costs`).
- The stock of a PO is moved in a single place, `/purchases/po/$id`: Ambil dari
  Stok and Kembalikan ke Stok once per PO line. Pembelian dan Stok on the PO
  page only shows the costs, and Kelola Pembelian opens that page.
- Pindahkan ke Stok (`fn_purchase_move_to_stock`, on the nota page) works on a
  received and on an open nota. On an open nota it splits the line, so the
  moved qty is a stock line of its own that arrives with the goods, and moving
  all of it clears the PO link. Both are noted in the purchase history.
- A qty is typed by the money rule (dots group, a comma starts the decimals),
  and SQL messages print a qty through `fn_qty_text`. A purchase or opening
  dated before 2000 is refused as a typo of the year, and so are a PO date and
  the invoice dates (`validate.DayFrom2000`).
- Every money, stock and purchasing write reloads what the page shows, saved
  or refused or without an answer, and dialogs read their line from the
  fresh rows. A dialog that keeps typed values sends the row version it
  opened with, so a second Simpan after a conflict stays refused.
- The purchase form, Ubah PO, the quotation wizard and draft editor, and
  the client, vendor and product pages ask before typed input is lost
  (`useUnsavedGuard`, `UnsavedDialog`), on a link, back or a closed tab,
  never on a save or the way to `/login`. The open product dialog counts as
  typed input. A version conflict in Ubah PO keeps what was typed until the
  user presses Muat Versi Terbaru.
- The nota form asks once more, by a banner and a second save, when another
  nota already ordered its PO line (`orderedElsewhere`, read fresh on save).
- A price may wait while a nota is open: blank saves as 0 and shows Harga
  belum diisi. Diterima refuses it (`fn_cost_missing`, 422 on
  `lines[i].unitPrice`), except on a Pengiriman product. Free goods of a
  deal such as 3 plus 1 are priced as the total over every unit.
- The status belongs to the nota, never to a single line: ordered, shipped
  (Dikirim, 00149), received, cancelled. Ordered and shipped are the open
  statuses, both editable, and a nota moves between them freely. Terlambat is
  derived, never set: `fn_purchase_effective_status` (an open nota past its
  Perkiraan Tiba, `expected_date`) is the single rule the list, its filter and
  the PDF read. The nota keeps its file (PDF or photo) in the
  `purchase-receipts` bucket (`receipt_object_key`).
- A nota is received only once its file is attached:
  `fn_change_purchase_status` refuses Diterima without `receipt_object_key`
  (00150), so `POST /purchases` only orders and never receives. The web
  uploads, reads the new version and then moves (`changeStatus` in the hooks),
  and offers Unggah Nota while a nota has no file. `ReceiveModal` opens
  when the file or No. Nota is missing (`needsReceipt`), offers No. Nota and
  Ongkir too, and sends only what was typed, so another user's change stays.
- Purchases have 2 lists: Per PO (`/purchases`, `GET /purchases/by-po`), which
  is Monitoring Pembelian and only for the roles that buy, and Per Nota
  (`/purchases/receipts`), which is Catatan Pembelian. Finance input opens
  neither. `/purchases/po/$id` shows a single PO's lines in the PO's own order
  (No, Nama Barang, Qty, Satuan, Vendor, Status) with a search and status chips
  that count what the search leaves (`searchPoRows`, `poRowCounts`, kept in the
  URL), changes every nota's status in a single place and downloads the list as
  a PDF without prices (`GET /purchases/by-po/{poId}/pdf`). A late or cancelled
  nota offers Beli Ulang (`/purchases/add?reorder=<id>`), which starts a new nota
  from its PO lines. A late nota stays until a user cancels it, and what then
  arrives beyond the PO goes to stock.
- Tambah Pembelian (`/purchase-needs`) is a button on both purchase lists, not
  a menu link. It builds the notas from the open PO lines, grouped by vendor,
  each line naming its PO number and its place on that PO. The vendor comes
  from the PO line first, then from the recommendation. Buat Nota opens a popup
  (`BatchPurchaseModal`) once the vendor and every price are known, for a
  single vendor or all ready vendors, and the full form otherwise. The popup
  reads the needs again and asks for a second press when a need fell meanwhile
  (`needsChanged`) or could not be read.
- Tambah Pembelian (`GET /purchases/needs`) lists a billed line of an open PO
  until its open qty is ordered. Its last price is the nota's own, without
  ongkir, since it prefills the next nota, and it stays blank when the line is
  in another unit than its product's. `linkable=1`, sent by the nota form,
  lists every line still not covered on any PO not cancelled, ordered
  elsewhere or delivered included, so another vendor can still fill it. A
  named `poId` without it lists that PO's lines still to order, a delivered PO
  included.
- Monitoring shows what a cancelled nota leaves open under that nota, the
  newest cancelled nota first, and only the rest as Belum Dipesan
  (`monitorRows`).
- Cancelling a received nota takes its goods out of stock at the value they
  came in with, the whole remaining value when nothing else is left, or
  the average when the stock left is worth no more than they were.
- Batalkan PO and Pindahkan ke Stok go by the kind the PO line was billed as
  (`billed_kind`, 00168), so a later Jenis Produk change neither loses goods
  nor puts a service in stock.
- Retiring master data never strands an open order (00153): a nota keeps
  the vendor it has once that vendor is inactive, and an inactive product
  can still be bought for the PO line that names it. A new pick of either
  is refused.
- Every purchasing write locks in the same order: the purchase, its POs by id,
  its items by id, then the counters and vendor links.
- Terkini (Biaya, Laba) is the best known cost, planned where goods are not
  bought yet. Aktual names only recorded cost and covered POs.
- The dashboard profit reads the cost to date over billed lines
  (`fn_profit_by_period`): paid invoices, and a second line
  (`profit_delivered`) that adds the delivered POs not yet paid.
- `TestContract_ListParams` and `lib/list-params.contract.test.ts` read the
  same table of query names (`app/testdata/list_params.json`), so the API and
  the web never drift apart on a filter, sort or page name.
- `list_sorts.json` beside it names every sortable column of every list.
  `TestLists_EveryColumnSorts` runs each column both ways on real rows, and
  `list-sorts.contract.test.ts` holds the web to the same columns.
- Routes: `/purchases`, `/stock` (superadmin and both operational roles
  write, finance reads, finance input none) and `/profit` (superadmin,
  operational and finance). The web pages are Tambah Pembelian (the roles
  that write purchases only), Monitoring Pembelian (the same roles),
  Catatan Pembelian, Stok Barang and Laporan Laba.

## Frontend layout (`apps/web`)

Feature-based with file-based routing:

```
src/
  routes/            TanStack Router, auto-generated route tree
  features/          A folder per feature: api.ts, hooks.ts, components
  components/shared/ Sidebar, Modal, tables, pagination, states, links
  hooks/             Cross-feature hooks
  lib/               api-client, session (in-memory token), rbac, format,
                     status, entity-link, nav-trail, chart helpers, ui (tailwind class
                     primitives), useListScreen, validation (form field
                     rules), form-errors (422 to inputs), event-stream
                     (server-sent events over fetch)
  styles/            tailwind.css (entry, @theme tokens, base layer)
  test/              renderHook, query and browser-tab fakes for hook tests
  types/             generated.ts (from Go DTOs) and api.ts
```

Server state is TanStack Query; `lib/api-client.ts` attaches the in-memory JWT
from `lib/session.ts` and maps errors. An identical write still in flight is
not sent again, so a double click saves once, and a write that loses its
connection says the data may already be saved (`MAYBE_SAVED`). The API contract
is `types/generated.ts`, written by `make gen-types` from the Go DTOs
allowlisted in `apps/api/cmd/gentypes`; CI regenerates it and fails on any
diff. `types/api.ts` re-exports it under the app's names and adds only what Go
does not carry: narrowed unions for text the database fixes and query-only
types. There is no OpenAPI spec.

The sidebar names are English, the only exception to Indonesian UI text, and
page headings stay Indonesian (Sales Records opens Catatan Penjualan). Each
page has a single menu link per role, so no links overlap, and the Dashboard
group (Operations Overview, Finance Overview, Top Rankings) is the
only summary, whose figures open the page with the detail. Its groups follow who
uses them: Operations holds Quotations, Client POs, Purchases and Stock,
Records holds Sales Records, Tax Summary and, for finance only, Purchase
Records, Finance holds Cash & Bank, Receivables & Payables (1 link, 2 tabs,
only Receivables for finance input) and Profit Report. The menu (`Sidebar`) has
at most 5 items per group and 1 group open at a time, the active page's:
Dashboard, Operations, Records, Finance, Master Data and User Management. A
group with a single visible page shows as a plain link. Whoever has Purchases opens
Catatan Pembelian from its Per Nota tab, so their menu leaves it out
(`hiddenFor`), and Tambah Pembelian marks the same link (`SHOWN_UNDER`).

The app shell lives in the layout route. `routes/_authed.tsx` renders the shell
with the `Sidebar` and a scrolling `<main>` around the `Outlet`, so page
components render only their own content and take no navigation props.
`Sidebar` derives its active section from the router via `sectionFromPathname`
(which covers detail and edit routes) and calls `logout` itself. Navigate with
`useNavigate` or `Link` against the generated route tree; never reintroduce a
hand-kept page union.

Every detail and edit page knows the way it was reached. A link or navigate
into another page passes `state` from `useTrailState()` (`hooks/useNavTrail`):
the crumbs behind the current page plus the page itself, each with its href, an
Indonesian label (Quotation Q-00012/GNS/X/2026, Produk Tali Tambat, Daftar
Quotation) and the history index it was left at. The trail lives in router
history state, so a reload of the same entry keeps it and a new tab, a bookmark
or the menu starts without a trail. `lib/nav-trail` reads it defensively (well
formed crumbs on this origin only), cuts it where the page already appears, so
going back and forth adds nothing, and keeps the newest 5. `EntityLink`, the
list Lihat actions, Ubah and the invoice self links pass it. `NavTrail` (below)
shows it, and `useNavTrail(fallback)` gives each page `back` and `goTo`: a
crumb left in consecutive history entries is reached with a real history back,
anything else is opened with the crumbs before it. Without a trail a page shows
and follows its fallback, the list (and, on an edit page, the detail). The
editors save with `leaveTo(detail)`, so the save returns along the trail, and a
PO status move returns along it too. A page that has closed never navigates, so
a slow save leaves the reader where they are. A list keeps its state in its URL
(below), so a crumb or a history back to a list opens it as it was left,
scrolled where the reader was.

Shared pieces in `components/shared`, reuse them instead of copying markup:

- `EntityLink` links a document number or name to its detail page through
  `lib/entity-link.ts`. It renders a real anchor, and falls back to plain text
  when the id is missing or the viewer's role cannot open the target. PO and
  invoice routes are keyed by the quotation id, so those kinds take
  `quotationId`. It carries the navigation trail.
- `NavTrail` is the breadcrumb on every detail and edit page: a
  `nav aria-label="Breadcrumb"` with an ordered list of real anchors, the
  current page marked `aria-current="page"`, long labels truncated and the
  list wrapping at 320px. It takes the page's own label (`current`), which
  also names the crumb a link from the page leaves behind, and the
  `fallback` crumbs, a module constant or memoised, for a page opened
  without a trail.
- `Modal` is the dialog shell: focus trap, Escape to close, scroll lock,
  focus returned to the opener, and a stack so only the top modal reacts.
  Once something is typed, a click beside it no longer closes it.
- `FilterFooter` is the Hapus Filter, Batal, Terapkan footer of every filter
  modal. Its `error` (reversed dates, Min above Max) shows there and
  disables Terapkan.
- `PermanentDelete` is the Hapus Permanen button and its confirm dialog on
  the client and vendor pages. It names the record, says the delete cannot
  be undone, and shows any failure inline, so its mutation hooks only toast
  the success and mark the views stale without refetching the open detail.
- Page states: `LoadingState`, `NotFoundState`, `RouteErrorFallback` and
  `RouteNotFound`, all built on `StateMessage`; table rows use `TableStates`.
- `LoadError` is the inline failed-lookup row with Coba Lagi. A query a form
  or dialog reads while it holds unsaved input (the Tambah Produk dialog, the
  quotation wizard's client step, Ganti Narahubung) opts out of the route
  error boundary, through `throwOnError: false` or `INLINE_LOOKUP` from
  `lib/query-client`, and shows its failure with `LoadError` instead, since
  the boundary would discard the document being edited. A failed refetch never
  replaces a page that already has data (`throwOnError` in `lib/query-client`
  throws only without data), and queries and mutations use `networkMode:
  "always"`, so an offline save fails at once with its message and is never
  sent later.
- `MoneyInput` is every rupiah field (harga beli and jual, shipping cost,
  vendor prices, Kas & Bank). It reads Indonesian through `lib/money-input`:
  dots group the digits, a comma starts the sen (2 at most), anything else such
  as a pasted "Rp" is dropped, so "200.000" is 200000. It shows the value
  grouped and hands back a plain decimal string ("200000.50") that `Number()`
  and the API read as is. Never use `type="number"` for money: it keeps
  "200.000" as 200. The discount percent (`DiscountModal`, in the wizard, the
  draft editor and Ubah PO, where a Nominal (Rp) step is a `MoneyInput`) reads
  the same way through `lib/percent-input`: a comma or a dot starts the
  decimals, since a percent has no grouping, 2 at most, 0 to 100, so "2,5" is
  2.5 as the PDF prints it, and anything else is refused on the field with the
  API's own message. The lists' Min and Max Total filters read a typed amount
  the same way (`amount` in `lib/list-search`): dots group the digits and the
  sen after a comma are dropped, since the bound is whole rupiah, so
  "200.000,50" is 200000.
- `StatCard` is the summary tile on list screens and the dashboard. On the
  quotation and invoice lists a status card filters its status, keeps the
  other filters, and a second click clears it.
- `EntityLogo` is the list avatar: initials, or an image when given `src`.
- `RecentQuotations` is the Quotation Terakhir section of the product, vendor
  and client pages: the 5 newest quotations that reached the client (every
  status but draft and cancelled) from `GET /items/{id}/quotations`,
  `/vendors/{id}/quotations` and `/clients/{id}/quotations`, with the quotation
  status badge; each page passes only its own columns. A failed load shows in
  the section (`throwOnError: false`), never on the route error boundary, so
  the page and its unsaved form stay.

Stored files (logos, product photos, attachments) come through the
authenticated API proxy, and the enforced CSP allows images only from self,
`blob:` and `data:` and frames only from `blob:` (`frame-src blob:`), so show a
file through `hooks/useObjectUrl` (a blob URL it revokes; `useObjectUrlState`
also tells a failed download from a file still loading) and never point an
`<img>` or an `<iframe>` at an API URL. The PO detail's Lihat Berkas
(`components/shared/FilePreviewModal`) shows the PO file that way: a photo in
an `<img>`, a PDF in an `<iframe>` with Buka di Tab Baru for a browser that
shows no PDF inline, and a spreadsheet only downloads (`previewKind`, by the
extensions `storage/policy.go` allows). Closing the modal unmounts it, which
revokes the URL. Lihat Bukti, the invoice attachment and the payment proof open
in the same dialog through `components/shared/StoredFileModal`, which asks the
download-url route for the address. Product photos are shrunk in the browser
before upload (`lib/image-shrink`, WebP within 1600px, or JPEG where the
browser cannot write WebP, as on an iPhone), and a file the browser cannot open
as a photo is refused. A product keeps up to 8 (`item_images`, `MaxItemImages`,
enforced by `fn_item_image_add`); `items.image_object_key` names the cover
(Foto Utama), which every list, search hit and thumbnail reads.
`features/items/ProductPhoto` shows the cover and adds photos, several at once;
`ProductGallery` is the swipeable scroll-snap slider below it, loading only the
shown photo and its neighbours, with Jadikan Foto Utama and Hapus Foto.
Removing a photo only drops its row (a removed cover passes to the oldest
left), leaving the object to `cmd/orphan-blobs`, which keeps every gallery key.
Upload keys are stamped in nanoseconds, so repeated camera names never share a
key.

List screens share a single state machine, `lib/useListScreen.ts`: search with
debounce, filters, sort, page, per-page, and the reset-to-page-1 invariant.
Note which mutator resets the page — `setSearch`, `applyFilters`,
`setItemsPerPage` and `setSort` do, `clearSearch` and `patchFilters` do not,
because removing a filter chip must keep the reader in place. The state lives
in the route's search params, not in component state: each list route (and the
vendor page, for its product table's page) sets `validateSearch` from its
feature's `list-search.ts` schema, built on `lib/list-search.ts`. Reading is
tolerant, so a missing, unknown or malformed value reads as its default and
never reaches the error boundary, and writing leaves defaults out, so a list in
its default state has a plain URL and the menu, which links the bare path,
opens it that way. Keys are short English names (`q`, `page`, `per`, `sort`,
`dir`, `status`, `from`, `to`, `min`, …) and statuses go by API key,
never by label. Every change replaces the history entry (`replace`, `state:
true` to keep the trail, `resetScroll: false`), so the back button leaves the
list instead of stepping through keys; a typed search shows at once in the box
and reaches the URL once it settles (250 ms). Each screen passes its own route
path (`useListScreen(schema, "/quotations")`), every write targets that route,
and a write made after the list closed, or once history has already moved to
another page, does nothing, so list params never land on a detail URL. A total
filter or sort a role cannot see is left out of the query and its chips, so a
shared URL never draws a 403. Every column of a list sorts through
`components/shared/SortHeader`, statuses in their own order (`listq.Rank`), a
missing value always last, rupiah and counts largest first (`first="desc"`), and
a product search sorts by relevance until a column is picked. The exceptions are
product lines inside a document, the stock ledger and the grouped needs list,
whose order has a meaning, and only Rekap Pajak sorts in the page
(`sortTaxRows`), which loads every row. Each screen still owns its query call and passes
the server total to `usePageWithin`, which moves the reader to the new last
page when a narrower result ends before the current page. The shell scrolls
`<main>`, not the window, so the router restores it: `scrollRestoration` with
`<main>`'s `data-scroll-restoration-id` in `scrollToTopSelectors` (`main.tsx`,
`MAIN_SCROLL_SELECTOR`). The router keeps the scroll per history entry, so a
history back or a crumb that goes back through history restores the list where
the reader left it, and a new navigation starts at the top. Client-side tables
(the quotation product tables) clamp the same way through `clampPage` in
`lib/pagination.ts`, and every pager renders `components/shared/PageButtons`. The quotation detail shows
them above its product table too (`topPager`), since 15 rows need a scroll.
`useListScreen` also reports `narrowed` (a search, or filters off their
defaults), and every list's empty row goes through `emptyListText`
(`lib/list-empty.ts`), so a search or filter with no match says `Tidak ada
hasil untuk …` instead of the list's own "Belum ada …". The quotation, PO,
invoice, purchase, Piutang and Hutang lists read a search of a month and year
(`10/2026`, `X/2026`, `x / 2026`) as that period: `listq.Period` turns it into
the slash-anchored pattern `%/X/2026%`, which each list's own generated numbers
match instead of the typed text (the quotation number on Quotation, the invoice
number on Invoice, the delivery-note number on PO), so `I/2026` never lists
`II/2026`. The client's own PO number matches both the typed text and the
period pattern; names always match the typed text, and the quotation number on
the invoice and PO lists matches it only when the query is not a period. Every
list shows what narrows it as chips (`components/shared/ActiveFilters`); the
master-data lists build them with `filterChips` (`lib/filter-chips.ts`), and
every chip removes only its own filter.

## Testing

- Go unit tests are table-driven and run without a database.
- Go integration tests and the godog acceptance suites
  (`internal/*/acceptance`) read `TEST_DATABASE_URL` only, never
  `DATABASE_URL`, and skip when it is unset, while an address that cannot be
  reached fails. The reset helpers ask the connection for `current_database()`
  and refuse any name that does not end in `test` (`gns_citest`,
  `gns_<task>_test`), so a stray DSN cannot truncate `gns_quotation`. `make
  test-api` drops and recreates the throwaway `gns_citest` and runs the suite
  the way CI does (`-race -p=1`); `make test-api CI_TEST_DB=<name>_test` picks
  another database.
- A test must create the rows it asserts on. `testutil.Pool` only migrates and
  applies `SeedMasterIfMissing`, so anything beyond that handful of master rows
  exists locally by accident: acceptance runs commit, and the dev volume keeps
  what `make seed-dev` loaded. Asserting on ambient volume passes locally and
  fails on CI. Use `make test-api` before pushing anything that touches
  integration tests.
- The PDF tests skip without lualatex. CI runs them in the API runtime image
  (the `pdf layout (lualatex)` job) with a Postgres service, so the layout
  tests, the delivery note, quotation and invoice downloads and the PDF
  acceptance steps all run there, and any skip, a skipped godog step included,
  fails the job. A new PDF scenario outside the quotation suite is added to
  that job by name. A local skip is not a pass.
- Web logic tests are Vitest in its node environment (`src/**/*.test.ts`). Hook
  tests are `*.hook.test.ts(x)` in a happy-dom project and render through
  `src/test/renderHook.tsx`. `bun run test` runs both projects.
- Components and routes are covered by Playwright in `apps/web/e2e`: a scenario
  per main or alternative flow, plus the role matrix. The setup project creates
  or reactivates the `e2e.*@globalsakti.com` users and saves an access token
  per role for the specs' API calls; the teardown project deactivates the
  users, since users cannot be deleted. `fixtures.ts` signs every test context
  in for real and starts it from that login's storageState, on its own
  `x-forwarded-for` address (`test.use({ session: "finance" })`). The address
  is added by a route on API requests, not as an extra header, which a
  cross-origin API would refuse in CORS. Never share a saved refresh cookie
  between contexts: the first page load rotates it, and the API answers the
  next context's replay by revoking every session of that user. Every page load
  spends 1 refresh (20 per minute per cookie, 300 per address), so the own
  address also keeps parallel tests from throttling each other. `make e2e` runs
  against the dev stack from `make dev`, with admin credentials from
  `apps/api/.env`; `E2E_BASE_URL` and `E2E_API_URL` point it elsewhere. Login
  allows 10 attempts per minute per address and account under a ceiling of 100
  per address, so a rerun inside a minute may wait out the window.
- The SPA content policy is enforced (the header in `deploy/caddy/Caddyfile`),
  so every test fails on a violation its browser reports. `make e2e-csp` (and
  the CI e2e job) builds the SPA against a separate API origin, serves `dist`
  with that policy, and runs the whole suite against the throwaway
  `gns_csp_test` with an invented Coretax seller, so the exports answer;
  `e2e/csp.spec.ts` proves the header is live, and that a
  `blob:` frame loads while a frame from another origin is refused. A new
  dependency that injects an inline `<style>` or loads from another host
  fails there: fix the cause, never add `unsafe-inline` or `unsafe-eval`.
- Lighthouse CI (`bun run lighthouse`, the CI `lighthouse` job) audits 12 pages
  3 times each and fails any category below 0.95.
  `lighthouse/login-fixture.cjs` signs in inside Chrome, so every page restores
  its session from the refresh cookie and is scored as itself, not as `/login`.
  Fix a failing audit at its cause; never lower a threshold or drop a URL.
- `docs/export_examples` holds a file of every export (the 4 PDFs, the Coretax
  XML and workbook, and the list, dashboard and Kas & Bank workbooks). `make
  export-examples` makes them by walking a single invented sale through the
  real API (`apps/web/e2e/export-examples.ts`) on the throwaway
  `gns_examples_test`, with its settings in the Makefile and never from
  `apps/api/.env`, so no real signer, bank or tax id is printed. Rerun it after
  a template or export change and commit the result.
- Contract tests pin a rule that lives in more than 1 place to a single case
  table every copy reads: `validate/testdata/*.json` (IMPA, contact, discount
  steps) and `items/testdata/item_kinds.json` (the Go kinds, `items_kind_check`
  and the web `ITEM_KINDS`). The API's wire shape is the gentypes contract
  above.
- Property tests use the standard library's `testing/quick`, no extra
  dependency, with a fixed seed (`GNS_PROPERTY_SEED` overrides it) so a
  failure replays. `TestProperty_InvoiceBillsByKind` drives random
  goods, Jasa, Pengiriman and shipping mixes through quotation, PO and
  invoice and checks each against a Go oracle (`expectBilled`) and the
  header sums, and `TestProperty_FiledUnitFitsLineType` walks every DJP
  unit on both line types.
- Flows across features live in `internal/journeys/acceptance`: each scenario
  tests a handover between 2 flows that already have their own suite, and
  `TestJourneys` fails when a scenario adds no new pair of neighbouring moves,
  so none repeats another. After every step the books must balance (`balanced`:
  payments, stock value, cost, status, history) and a refused move must say why
  and change nothing. `TestProperty_RandomWalk` strings random moves together
  (`GNS_WALKS` sets how many, `GNS_PROPERTY_SEED` the order), then proves every
  open PO can still reach a paid invoice. The page side is
  `e2e/journeys.spec.ts`, for handovers between pages only.
- Mutation tests: `TestMutation_BilledLinesRule` replaces `fn_po_billed_lines`
  with each broken variant inside the test transaction and needs the oracle to
  catch every variant, so a rule kept in SQL is mutation tested too. The
  purchasing rules do the same through `testutil.KillMutants`. `make mutation`
  runs gremlins (pinned in the Makefile, through `go run`, so it is no module
  dependency) on the Go lines changed from `main` (`BASE=` picks another ref)
  and fails unless every mutant is killed.
- A test that replays a production case is named after the behaviour it
  holds, never after the incident, and fails on the code before its fix.

Coverage gates fail CI below their tier; `make cover` runs both locally.

- Go: `make cover-api` runs the suite once with `-coverpkg=./...`, so a
  statement counts when any package's tests run it, then `scripts/covercheck`
  checks each package against `scripts/covercheck/thresholds.txt`. Business
  packages, `pdfgen` and `db/queries` need 98%, `app` and the other `shared/*`
  packages 95%, `storage` 90% (MinIO running). `cmd/*`, `scripts`, `testutil`,
  acceptance suites, `db/functions` and `db/migrations` are excluded; the CI
  e2e job boots `cmd/api` as its smoke. A new package fails until it is tiered
  or excluded. The checker prints each gap in points and statements. Raise a
  minimum once coverage passes it, and never lower it.
- Web: `bun run coverage` (`make cover-web`). Logic (`src/lib`,
  `components/shared/*.ts`, every `.ts` under `features` except `hooks.ts`,
  `types.ts` and `wizard-styles.ts`) needs 98% statements and 95% branches;
  hooks (`useListScreen`, `src/hooks`, feature `hooks.ts`) 90% statements.
  `.tsx` has no line gate.

## Conventions

1. Migrations are append-only and land in number order; never edit an applied
   migration.
2. Backend errors are RFC 7807. The web reports a failed save once: the form
   shows what it can render inline, and the mutation hook toasts only what no
   caller renders. The user forms show field and conflict errors inline, so
   their hooks toast the rest (`isInlineFormError`); the client, vendor and
   product forms show every failure in their banner, so those hooks never
   toast; a caller with no inline slot (Tambah Kontak on the client detail)
   toasts in its own `onError`. Every other failure is a toast, which stays 12
   seconds. For a 5xx `errorMessage` shows the caller's own Indonesian text,
   never the server's.
3. TypeScript is strict, no `any`, prefer `type` over `interface`.
4. Go errors are wrapped with `fmt.Errorf("...: %w", err)`; tests are
   table-driven.
5. SQL is snake_case, parameterized, and hand-written in `db/queries`.
6. RBAC is enforced at the router mount (`requireRole` on every subtree,
   `readOnlyFor` for the roles that only read a subtree), per route with
   `rolegate.Deny`, and in the handlers that hide figures (`redact`) or keep
   stored prices, and is mirrored in the frontend (`lib/rbac`). The dashboard
   gates its financial figures in the handlers: the overview is open with them
   set to 0, timeseries gates per metric, and the XLSX export is for superadmin
   and the finance head. Each rule has a negative test.
7. Dates resolve to WIB. The pool session timezone is pinned from `Config.TZ`
   (Asia/Jakarta) in `shared/db.NewPool`, so `CURRENT_DATE`/`NOW()`, invoice
   dates, and document-number periods are business-zone. Go-side date
   formatting goes through `shared/tz`, never `time.Local`. Do not remove the
   pin or the startup timezone assertion.
8. Every PDF is in English, the purchase list included
   (`TestTemplates_LabelsInEnglish`), while the web and the Excel files stay
   Indonesian. Official tax terms (NPWP, DPP Nilai Lain, PPN) and what people
   typed (product names, addresses, notes) print as they are, a date prints as
   `2 January 2027`. The 3 client PDF templates (the purchase list, internal, shares the
   letterhead, margins and sizes but its own table) print the same letterhead,
   running header and head: A4 portrait at every length, content from the top,
   the title with the document number centred and large under it (`\DocTitle`),
   then the party block and the table with no lead-in sentence. Each
   `.tex.tmpl` carries its own copy of the shared sizes (`\Doc*`), so change
   all 3 together. The quotation addresses To, Attn, Email and Contact No.; the
   delivery note To and Address only (the Address is where the goods go, and
   its table ends in a Notes column, see the PO status model), with no vessel
   or attention; the invoice its Client, NPWP and Address, with no vessel. The
   terms and the signature sit clear of the table, and a long terms value wraps
   whole words inside its block (`tabularx`,
   `TestLatexExports_LongPaymentTermsWraps`). All 3 keep the same page margin
   (below) and every table spans exactly the text width (`\LTleft`, `\LTright`
   0pt, the text columns sharing what the fixed columns leave), so the
   letterhead, party block, table rules and signature start and end on the same
   2 lines; `TestLatexExports_TableMeetsTextEdges` renders the page and checks
   the outer rules against the text edges. Text cells do not hyphenate. Every
   item table cell starts on its row's first line (`p` columns, like the party
   and terms blocks), so a row whose text wraps keeps its other cells at the
   top, and `TestLatexExports_TableCellsTop` holds it. The quotation prints
   `PDF_QUOTATION_SIGNER_NAME` under the scanned `Signature.jpg`; the invoice
   prints `PDF_INVOICE_SIGNER_NAME` over blank space, signed by hand. No
   printed text carries a dash, a minus or a semicolon (the font's contextual
   alternates and TeX ligatures are off, `-calt;-tlig`, since they swap a
   hyphen between digits for a minus sign, `--` for a dash and `"` for a curly
   quote, and DejaVu Sans prints the characters the font lacks, such as ⌀, ℃
   and μ), and `TestLatexExports_DocumentHead` checks all of it with `pdfinfo`
   and `pdftotext`. Every page keeps the same 0.75 cm between its printed marks
   and all 4 paper edges (`margin=0.75cm`, the bottom margin the page count
   always had). `includehead` and `includefoot` keep the running header and the
   page count inside it: from page 2 on the header starts at the top margin
   (`headheight` 9.7pt, just over the 9.61pt fancyhdr asks for, then `headsep`
   6pt), and the count's baseline sits on the bottom margin (`footskip` 14pt
   above it). Page 1 has no running header, so a negative `\vspace*` of
   `\headheight`, `\headsep`, `\topskip` and `\parskip` lifts the letterhead to
   the top margin and gives page 1 that height back. Nothing stretches and the
   leftover space is always at the bottom: `\DocTitle` uses fixed gaps instead
   of `center`, `\LTpost` is 0pt so the terms or the acknowledgements follow
   the table by their own fixed gap (0.8 cm, 1.0 cm on the delivery note), and
   the article default `\raggedbottom` puts the rest below the last line.
   `Logo_Vertical.png` is cropped to its visible mark
   (`TestLogoAsset_NoTransparentBorder`), and the logo is 4.45 cm wide
   (`\DocLogoWidth`) at the top margin. The 7pt side blocks are centred on it:
   each box ends on its last baseline and drops by half of what the logo is
   taller (`\DocHeadDrop`), so the middle from its first line's top to that
   baseline meets the logo's (`TestLatexExports_LetterheadCentredOnLogo`). The
   title is 13pt and the number under it 10pt, still well above the 8pt party
   block. Each template loads `fix-cm` before `\documentclass`, so the
   underlined 13pt title scales its math fonts with no font warning, which
   `TestLatexExports_Clean` counts. The rule under the letterhead sits nearer
   the logo than the title (0.1 cm above it, 11pt below it in `\DocTitle`), so
   it closes the letterhead (`TestLatexExports_RuleNearLogo`).
   `TestLatexExports_Margins` renders every page of a long document and checks
   its A4 paper and its ink against the margin on all 4 sides, the letterhead
   as page 1's first line, the logo width, the number set smaller than the
   title and the table cells at 7.5pt (`\DocCellSize`), under the 8pt page
   count. `TestLatexExports_RunningHeader` keeps the header at the top margin
   and clear of the table on every later page and the page count as every
   page's lowest line, and `TestLatexExports_BlankAtBottom` holds a single-page
   document to the top margin, the fixed gap after the table and the blank
   below its last line. The party block is a top-aligned `tabularx` whose value
   column is plain `\raggedright` `X` with hyphenation off (English patterns
   would split Indonesian names), and the client name goes through
   `pdfgen.LatexBreakable`, so a long name wraps instead of printing over the
   right-hand block. The right-hand block's value column is a `varwidth`
   `V{5.6cm}`, and the PO number, client reference and replaced invoice number
   go through `LatexBreakable` too, so a long value wraps inside the margin.
   From page 2 the running header names only the document number. Every printed
   address (the party Address, the quotation's Delivery Place, the note's
   Notes, the invoice's Description) goes through `pdfgen.LatexAddress`:
   `NormalizeAddress` folds typed line breaks, stray spaces and doubled commas
   into a single ", " between parts and keeps a comma between digits, such as
   "2,6,8" or "2,5 mm", and a part up to `PartyKeep` (or `CellKeep` in a cell)
   characters never splits, so lines break at the commas, and Jl., Lt., No.,
   Kav. and the like stay with their word. An empty party or terms value prints
   "-". The layout fixtures carry a long name and a full office address, and
   `TestLatexExports_LongPartyWraps` checks with `pdftotext -bbox` that they
   stay left of that block. `TestLatexExports_Clean` and `_MultiPage` fail on
   any overfull or underfull box, which is what keeps text from being cut.
   Every PDF prints plain whatever its status: no watermark and no status word
   by the title or in the running header, so a draft, cancelled or rejected
   quotation and a cancelled invoice download like any other
   (`TestLatexExports_PlainTitles`, `TestBuildPDFDocument_SameForEveryStatus`).
   A Pengganti prints `Replaces <no>` at the top of its right-hand block,
   which the same test keeps on a single clean sheet with 5 products and
   shipping. The export reads a single detail row (`invoices.get_detail`), so a
   failed read is a 5xx, never a PDF with a blank party.
9. Invoice tax figures are rounded per line, then summed to the header
   (matching DJP e-faktur), and `ppn_amount` is computed from the
   already-rounded DPP base. The quotation (`fn_line_dpp`, `fn_line_ppn`,
   stored by the functions that write its totals) and the PO (`v_po_totals`)
   use the same rule, so all 3 agree, and the web previews mirror it
   (`computeTaxBreakdown`). PPN is 12% or nothing: `ppn_enabled` (00107,
   default on) is chosen on the quotation, by the roles that set prices (the
   wizard's PPN switch on the product step, saved with the header), copied to
   its revision, its PO (where Ubah PO may change it, see the PO status model)
   and the invoice, and a document without it stores DPP Nilai Lain and PPN as
   0 with the grand total equal to the net. Its PDFs leave those 2 rows out,
   and the web breakdown shows Tanpa PPN in their place. Products always carry
   that PPN, but the shipping charge may be billed without it: `shipping_ppn`
   (00130, default on, meaningful only with PPN) is set with the header by the
   same roles (Ongkir Kena PPN beside the shipping cost in the wizard, the
   draft editor and Ubah PO; the input roles keep the stored value) and copied
   like `ppn_enabled` to the revision, the PO, the invoice and a Pengganti.
   Untaxed shipping stays in Total, Sub Total and Grand Total at its face value
   but adds no DPP Nilai Lain or PPN: `fn_recompute_quotation_totals`,
   `v_po_totals`, `fn_create_invoice` (its line has PPN rate 0) and
   `computeTaxBreakdown` skip it. The PDFs keep their summary rows and end the
   shipping row's text with `(No PPN)` on a line of its own, never split
   (`pdfgen.UntaxedShipping`, `TestLatexExports_UntaxedShippingOwnLine`),
   Rincian Biaya adds an Ongkir tanpa PPN line under PPN 12%, and the quotation
   export reads `12% (Ongkir Tanpa PPN)` in its PPN column. The product
   discount (Diskon Produk) is a list of steps (00134), each a percent or a
   nominal rupiah amount, applied in order: each step cuts what the steps
   before it left of the product gross (a percent rounds to the sen,
   `ROUND(base * pct / 100, 2)`), so 5% then 5% is 9,75%. A list has 1 to 10
   steps; a percent is above 0 up to 100 and a nominal above 0, each with 2
   decimals at most, else a 422 on `discountSteps[i].value`
   (`validate.Discount`, `fn_discount_steps_norm`). No steps, or exactly 1 step
   that is a percent, stays percent mode, the path every document before 00134
   takes: the percent sits in `discount_pct` and `discount_steps` is NULL. Any
   other list is stored in `discount_steps` (jsonb, on the quotation and the
   PO) with `discount_pct` 0 (a CHECK holds both), and its total is spread over
   the product lines. Shipping is never discounted. `fn_discount_shares`
   spreads the total by the largest remainder method: each line's exact share
   is the total times its gross (qty times harga jual, rounded to the sen) over
   the product gross, floored to the sen, and the sen left over go 1 at a time
   to the lines with the largest fraction cut off (a tie to the larger gross,
   then the earlier line). The shares add up to the total exactly and none
   exceeds its line's gross, so no line net is below 0. `discountShares` and
   `applyDiscountSteps` in `lib/format` mirror the spread and the compounding,
   and the API, SQL and Vitest share the same case table
   (`validate/testdata/discount_steps.json`). A Tidak Ditawarkan line and a qty
   0 line take none. Each line stores its share in `discount_share`, which the
   generated `discount_amount` and `subtotal` read, so DPP Nilai Lain and PPN
   follow per line as above and Coretax files gross less each share. Every
   writer spreads it again: `fn_recompute_quotation_totals` (so the create,
   header save and every line add, save, offer toggle and delete),
   `fn_create_purchase_order` and `fn_update_po_items`
   (`fn_quotation_spread_discount`, `fn_po_spread_discount`), and Buat Revisi
   and the PO on acceptance copy the steps as stored. A total above the product
   gross is a 422 on `discountSteps`, and a line change that leaves the gross
   below it is refused the same way rather than changing the steps. The header
   save and Ubah PO take `discountSteps` beside `discountPct` (absent means
   percent mode), the input roles keep the stored mode and steps, and the reads
   omit them for them. The reads give each step's `amount`, worked out on the
   current gross (`fn_quotation_discount_steps`, `fn_po_discount_steps`), so no
   read bumps a row version. The invoice snapshots the steps with their amounts
   (`invoices.discount_steps`, a Pengganti too), its net unit price is its line
   net over its qty, and its detail read gives no `discountPct` then.
   `DiscountModal` lists the steps, each Persen or Nominal (Rp) with its
   amount, with Tambah Diskon and Hapus, and shows the total against the
   product gross. `wizardSummary` mirrors the spread to the sen. The quotation
   and invoice PDFs close their table with the same rows in the same order
   (`TestLatexExports_SummaryRows`): Total (every line, shipping included,
   since shipping is a table line and has no row of its own), a Product Discount
   row per step (only when there is a discount: Product Discount N% for a percent
   step, N by `pdfgen.FormatPct`: "5", "2,5", and Product Discount alone for a
   nominal step, `pdfgen.DiscountRows`), Subtotal (Total minus the discount,
   the invoice DPP), DPP Nilai Lain and PPN 12% when taxed, then Grand Total in
   bold. The label says Product because shipping is never discounted. Rincian
   Biaya on the quotation, PO and invoice pages shows the same rows
   (`CostBreakdown`, `filedLines`), and so does the quotation wizard's summary
   (`wizardSummary`, whose Sub Total includes shipping). Invoices snapshot
   `gross_unit_price` and `total_discount`, so the PDF prints a gross line plus
   a real discount row (Total − Diskon Produk = Sub Total) without reading the
   quotation; the invoice stores no percent, so its detail read derives
   `discountPct` from that snapshot (`total_discount` over the product gross,
   NULL when a product line predates the gross snapshot). Every PDF prints
   rupiah as the web's `formatRupiah` does (`pdfgen.FormatIDRCents`):
   "Rp2.000.000", no space and no ",00", and a figure with real sen keeps both
   digits, and the Go line math (`pdfgen.BigMul`) rounds half away from 0 like
   Postgres `ROUND`, so a fractional quantity still adds up. Do not restate
   already-filed invoices: their amounts are never recomputed, and a wrong
   invoice is cancelled and replaced by a Pengganti. Only the invoice and due
   dates and the attachment stay editable, and only until the invoice is paid
   or cancelled (`fn_update_invoice_attachment` refuses with a 409, and the web
   hides the upload); the due date the payment terms set is only where it
   starts. A line's stored profit ratio (`profit_pct` on quotation and PO
   lines, (harga jual minus harga beli) over harga beli) is NUMERIC(19,4) since
   00119, wide enough for any ratio that 2 NUMERIC(15,2) prices make, so a very
   low harga beli against a high harga jual never refuses a save; the
   historical import's `PROFIT_PCT_MAX` follows the same column.

## Naming

These rules hold for every name: files, folders, functions, types,
variables, constants, tests, commands, jobs and sections.

- A name says what the thing is or does, with the real term of the field.
- It never tells the story of an audit or a revision (no `fix`, `old`, `v2`,
  `more`, `regression`). When a check finds something wrong, fix the line
  and keep the name.
- It never uses a vague word (`helpers`, `utils`, `misc`, `edges`).
- It cannot be read in 2 ways.
- It is English, also for folders, units and jobs on the server. Only UI
  text is Indonesian. The vendor's nota is a `purchase` as a record and a
  `receipt` as paper or file, a Pengganti is a `replacement`, a faktur a
  `taxInvoice`, ongkir is `shipping`.

## Numbers

These rules hold for the UI, messages, PDFs, comments, docs and names.

- Every number is written as digits (1, 2, 3), never as a word, in English
  and in Indonesian.
- A number never starts a sentence, a paragraph, a heading, a toast or a
  message, except where it is the whole value, such as a table cell, a stat
  card, a badge or `Rp2.000.000`. Word it so the number comes later: "Ada 3
  produk belum dicek."
- Ordinals (first, second, pertama) and "once" stay words.
- `copy-guard.test.ts`, `httperr`'s copy test and `db/functions`
  `TestFunctions_NumbersAsDigits` fail on a number word.

## Tooling and style

- Python (only the `apps/api/db/import` tool) runs through `uv`; never call
  python, python3, pip, or pip3 directly.
- The repository is public, so business data never enters git: `Data/`, the
  import's `out/`, its hand-made decisions in `local/`, its real-file tests in
  `tests_local/` and `db/seeds/03_historical.sql` are gitignored and live only
  on the operator's machine. `make seed-dev`, `replace-business-data-dev` and
  `seed-build` stop and list what is missing without them. Tracked tests use
  invented numbers, contacts and amounts, never values from `Data/`.
- The JavaScript toolchain uses `bun` and `bunx`, not npm or npx, and
  runs on the Bun runtime: `bunfig.toml` sets `[run] bun = true`, so every
  script and every `node` it calls runs on Bun. CI installs no Node.
- Comments are in English. Every comment, a block counted as a single comment,
  stays within 5 words (older comments may have 7). Applied migrations,
  `db/functions` and generated files keep theirs. No emoji and no decorative
  separator lines.
- UI text is Indonesian but for the sidebar names, written inline; there is no
  i18n layer. Problem details a user can read (business rules, validation) are
  Indonesian too.
- Copy a user reads, and every report, sounds like a person wrote it: the words
  the team itself uses, clear and complete, each thing said once. Keep a term
  in English when that is the common term (quotation, invoice, vendor). No
  niche, stiff, poetic or showy wording, and nothing that is not true.
- Copy a user reads is short plain sentences with no semicolon and no dash (em
  or en), in the UI, problem details, raise messages and PDFs, and never shows
  a database id, a row version, a raw status key or a date format. The 4 tests
  that hold it are `src/lib/copy-guard.test.ts` (web source),
  `httperr.TestCopy_NoSemicolonOrDash` (Go strings), `db/functions`
  `TestLiterals_NoSemicolonOrDash` (function literals) and
  `TestLatexExports_DocumentHead` (printed text). Titles, headings, dialog
  titles and table headers capitalise every word but the conjunctions and short
  prepositions (dan, atau, serta, di, ke, dari, untuk, dengan, yang), as "Hapus
  Produk Ini dari Quotation?", and table cells sit vertically centred (`ui.td`,
  `align-middle`), except in the nota form, whose
  cells start at the top so a caption never moves an input. Every column name is centred across, text cells and
  rupiah start at the left (`ui.tdMoney`), and dates, status badges, counts,
  units, IMPA codes and action buttons are centred (`ui.tdCenter`;
  `copy-guard.test.ts` holds it). The Excel files centre the same columns by
  their header (`shared/sheet`) and keep money as Excel sets it. A column whose
  rows all hold the same action is named after it (Detail, Ubah, Hapus,
  Sesuaikan), and a column of several actions is Aksi. Each thing has a single word: Ubah (not Edit), Unggah,
  berkas, narahubung for the person, Riwayat, Jumlah and Satuan, Email. Field
  messages join as sentences (`joinFieldMessages`, the same rule as
  `httperr.Unprocessable`).
- Use conventional commits (`feat:`, `fix:`, `test:`, `docs:`).
