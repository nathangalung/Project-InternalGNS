# Tech Stack

Tool, framework dan dependency langsung yang dipakai di repo ini. Dependency
transitif tidak ditulis di sini, daftarnya ada di `go.mod`, `bun.lock` dan
`uv.lock`. Bump hanya lewat PR yang mengubah file ini bersama file pinnya.

## Platform Overview

| Nama | Versi | Kegunaan | Dipin Di |
|---|---|---|---|
| Go | 1.27.5 | Backend REST API | `apps/api/go.mod`, `apps/api/Containerfile` |
| Bun | 1.5.0 | Package manager dan runtime web | `apps/web/package.json` `packageManager`, `apps/web/Containerfile` |
| React | 19.3.1 | SPA | `apps/web/package.json`, `bun.lock` |
| PostgreSQL | 18.7-alpine | Database | `compose.dev.yml`, `deploy/quadlet/internalgns-postgres.container`, `.github/actions/services/action.yml` |
| Silo (fork MinIO) | `RELEASE.2026-12-16T00-00-00Z` | Object storage | `compose.dev.yml`, `deploy/quadlet/internalgns-minio.container`, `.github/actions/services/action.yml` |
| LuaLaTeX (TeX Live Debian trixie) | dari paket Debian, tidak dipin | Render PDF | `apps/api/Containerfile` |
| Podman | 6.1 di AlmaLinux 10 | Container di dev, CI dan produksi | `deploy/host/setup.sh`, `docs/deploy_vps.md` |
| Caddy | 2.11.9-alpine | Edge TLS dan reverse proxy | `deploy/quadlet/internalgns-caddy.container` |
| nginx | 1.30.9-alpine | Menyajikan build SPA | `apps/web/Containerfile` |
| Python | 3.15 | Tool import data historis | `apps/api/db/import/.python-version` |
| uv | >=0.14.0 | Runner Python | `apps/api/db/import/pyproject.toml` |
| AlmaLinux | 10 | OS host produksi | `deploy/host/setup.sh` |

## Backend Go (`apps/api`)

### Toolchain

| Nama | Versi | Kegunaan | Dipin Di |
|---|---|---|---|
| Go | 1.27.5 | Compiler dan `go test` | `go.mod` (`go 1.27.5`), CI `setup-go` membaca `go-version-file` |
| `golang` image | 1.27.5-alpine | Stage build image API | `apps/api/Containerfile` |
| golangci-lint | v2.16.0 | Linter di CI dan pre-commit | `.github/workflows/ci.yml`, `.golangci.yml` (`version: "2"`) |
| govulncheck | lewat `golang/govulncheck-action` v1.1.0 | Cek kerentanan modul | `.github/workflows/ci.yml` |
| gofmt | ikut Go | Format (`gofmt -s`) | `Makefile`, `.pre-commit-config.yaml` |
| go vet | ikut Go | Analisis statis | `Makefile` (`make lint`) |
| goose CLI | v3.30.2 | Migrasi manual (`make migrate-*`) | `Makefile` (`go install ...@v3.30.2`) |
| covercheck | lokal | Gate coverage per paket | `apps/api/scripts/covercheck` |
| rfqfixtures | lokal | Fixture `.xlsx` RFQ | `apps/api/scripts/rfqfixtures` |

Linter yang aktif di `.golangci.yml`: bodyclose, copyloopvar, errcheck, gosec,
govet (`enable-all` kecuali fieldalignment dan shadow), ineffassign, misspell,
nilerr, prealloc, revive, rowserrcheck, sqlclosecheck, staticcheck, unconvert,
unparam, unused.

### Direct Dependencies

| Modul | Versi | Kegunaan | Dipakai Di |
|---|---|---|---|
| `github.com/go-chi/chi/v5` | v5.5.0 | Router HTTP dan middleware | `internal/app`, semua handler |
| `github.com/go-chi/cors` | v1.2.2 | CORS dengan credentials | `internal/app` |
| `github.com/go-chi/httprate` | v0.16.1 | Rate limit login dan refresh | `internal/auth` |
| `github.com/jackc/pgx/v5` | v5.14.0 | Driver dan pool Postgres (`pgxpool`, `pgconn`, `pgtype`, `stdlib`) | `internal/shared/db`, semua repo |
| `github.com/pressly/goose/v3` | v3.30.2 | Migrasi embedded dan lock (`goose/v3/lock`) | `internal/shared/db` |
| `github.com/golang-jwt/jwt/v5` | v5.4.0 | Access token JWT | `internal/auth` |
| `golang.org/x/crypto` | v0.62.0 | bcrypt password | `internal/auth`, `internal/users` |
| `github.com/minio/minio-go/v7` | v7.4.1 | Client object storage | `internal/storage` |
| `github.com/xuri/excelize/v2` | v2.11.1 | Export XLSX dan baca RFQ | `internal/shared/sheet`, `internal/quotations`, `internal/invoices`, `internal/dashboard`, `scripts/rfqfixtures` |
| `github.com/xuri/nfp` | v0.0.2-0.20250530014748-2ddeb826f9a9 | Parser format angka Excel | `internal/quotations` |
| `golang.org/x/net` | v0.65.0 | `html/charset` untuk decode RFQ | `internal/quotations` |
| `github.com/shopspring/decimal` | v1.6.0 | Angka uang presisi | `internal/invoices`, `internal/pdfgen`, `internal/purchases` |
| `golang.org/x/sync` | v0.25.0 | `errgroup` | `internal/items` |
| `github.com/caarlos0/env/v11` | v11.4.2 | Parse config dari env | `internal/app` |
| `github.com/joho/godotenv` | v1.5.1 | Muat `.env` saat dev | `internal/app` |
| `github.com/coder/guts` | v1.8.0 | Generator tipe TS dari DTO Go | `cmd/gentypes` |
| `golang.org/x/tools` | v0.54.0 | `go/packages` untuk gentypes | `cmd/gentypes` |
| `github.com/cucumber/godog` | v0.16.0 | Suite acceptance BDD | `internal/*/acceptance` |
| `github.com/stretchr/testify` | v1.12.1 | `assert` dan `require` di test | test |

### Database

| Nama | Versi | Kegunaan | Dipin Di |
|---|---|---|---|
| PostgreSQL | 18.7-alpine | Database utama | `compose.dev.yml`, `deploy/quadlet/internalgns-postgres.container`, `.github/actions/services/action.yml` |
| `pg_trgm` | ikut Postgres | Pencarian trigram produk | `CREATE EXTENSION` di `apps/api/db/migrations` |
| `pg_stat_statements` | ikut Postgres | Statistik query produksi | `shared_preload_libraries` di `deploy/quadlet/internalgns-postgres.container` |
| plpgsql | ikut Postgres | Fungsi bisnis di `db/functions` | `apps/api/db/migrations` |
| psql | 14+ | Muat seed SQL dan cek | `README.md`, `Makefile` |
| pg_dump, pg_restore, createdb | dari image Postgres | Backup dan restore | `scripts/backup.sh`, `scripts/restore.sh` |
| pg_isready | dari image Postgres | Healthcheck | `compose.dev.yml`, Quadlet, `.github/actions/services/action.yml` |

## PDF

### Engine and Binaries

| Nama | Versi | Kegunaan | Dipakai Di |
|---|---|---|---|
| lualatex | TeX Live dari Debian trixie | Render quotation, surat jalan dan invoice (`-interaction=nonstopmode -halt-on-error`) | `internal/pdfgen/pdfgen.go` |
| luaotfload-tool | TeX Live | Index font sekali saat build image | `apps/api/Containerfile` |
| fc-cache (fontconfig) | Debian trixie | Index font | `apps/api/Containerfile` |
| pdfinfo, pdftotext, pdftoppm, pdfimages (poppler-utils) | Debian, dipasang saat job CI | Test layout PDF | `internal/pdfgen` test, job `pdf layout (lualatex)` di `ci.yml` |

### Debian Packages in the API Image

Dari `apps/api/Containerfile`, stage `runtime` (`debian:trixie-slim`), dipasang
dengan `apt-get install --no-install-recommends` setelah `apt-get upgrade`.

| Paket | Kegunaan |
|---|---|
| `texlive-luatex` | Engine LuaLaTeX |
| `texlive-latex-recommended` | Paket LaTeX dasar |
| `texlive-latex-extra` | Paket LaTeX tambahan |
| `texlive-fonts-recommended` | Font TeX dasar |
| `fonts-dejavu-core` | DejaVu Sans, pengganti karakter yang tidak ada di font utama |
| `fontconfig` | Penemuan font sistem |
| `ca-certificates` | TLS keluar |
| `tzdata` | Zona waktu Asia/Jakarta |

### LaTeX Packages

Semua dari `\usepackage` dan `\RequirePackage` di
`apps/api/templates/documents/*/*.tex.tmpl`. Document class `article` dengan
`a4paper`.

| Paket | Template | Kegunaan |
|---|---|---|
| `fix-cm` | ketiganya | Font math terskala di judul 13pt |
| `fontspec` | ketiganya | Font OpenType, `RawFeature = {-calt;-tlig;fallback=docfallback}` |
| `geometry` | ketiganya | Margin 0.75 cm |
| `fancyhdr` | ketiganya | Running header dan nomor halaman |
| `lastpage` | ketiganya | Total halaman |
| `longtable` | ketiganya | Tabel lintas halaman |
| `tabularx` | ketiganya | Blok pihak dan terms |
| `varwidth` | quotation, delivery note, invoice | Blok kanan yang turun baris |
| `array` | ketiganya | Kolom `p` |
| `colortbl` | ketiganya | Warna baris tabel |
| `xcolor` | ketiganya | Warna |
| `graphicx` | ketiganya | Logo dan tanda tangan |
| `hyperref` | ketiganya | Metadata PDF |
| `microtype` | ketiganya | Tipografi |
| `ragged2e` | ketiganya | Rata kiri |

### Fonts and Assets

| Nama | Kegunaan | Lokasi |
|---|---|---|
| Plus Jakarta Sans (Regular, Italic, Bold, BoldItalic, TTF) | Font utama PDF lewat `\setmainfont` | `apps/api/templates/fonts/PlusJakartaSans`, disalin ke `/usr/local/share/fonts/plusjakartasans/` |
| DejaVu Sans | Cadangan untuk karakter yang tidak dimiliki Plus Jakarta Sans, seperti ⌀, ℃ dan μ | Paket Debian `fonts-dejavu-core` |
| `Logo_Vertical.png` | Kop surat | `apps/api/templates/assets` |
| `Signature.jpg` | Tanda tangan quotation | `apps/api/templates/assets` |

## Python Import Tool (`apps/api/db/import`)

Semua dijalankan lewat `uv run`. Python tidak dipanggil langsung.

### Runtime and Dependencies

| Nama | Versi Di `uv.lock` | Kegunaan | Dipin Di |
|---|---|---|---|
| Python | 3.15 (`requires-python >=3.11`) | Interpreter | `.python-version`, `pyproject.toml` |
| uv | >=0.14.0 | Runner dan resolver | `pyproject.toml` `[tool.uv] required-version` |
| openpyxl | 3.1.5 | Baca workbook Excel historis | `pyproject.toml` `dependencies` |
| rapidfuzz | 4.0.1 | Fuzzy match nama produk | `pyproject.toml` `dependencies` |
| pytest | 9.2.0 | Test (`tests`, `tests_local`) | `pyproject.toml` grup `dev` |
| ruff | 0.17.8 | Lint dan isort, `target-version = "py311"` | `pyproject.toml` grup `dev` |

### External Binaries

| Binary | Kegunaan | Dipakai Di |
|---|---|---|
| `pdftotext` | Baca angka dari PDF historis | `order_invoice_readers.py`, `reconcile.py` |
| `pdfinfo` | Tanggal buat PDF | `issued_pdfs.py` |
| `psql` | Verifikasi seed | `verify_seed.py` |

## Containers and Images

Setiap image ditulis lengkap (`docker.io/...`) dan dipin dengan digest index
multi-arch.

| Image | Tag | Dipakai Di |
|---|---|---|
| `docker.io/library/golang` | 1.27.5-alpine | `apps/api/Containerfile` stage `build` |
| `docker.io/library/debian` | trixie-slim | `apps/api/Containerfile` stage `runtime` |
| `docker.io/oven/bun` | 1.5.0-alpine | `apps/web/Containerfile` stage `build` |
| `docker.io/library/nginx` | 1.30.9-alpine | `apps/web/Containerfile` stage `runtime` |
| `docker.io/library/postgres` | 18.7-alpine | `compose.dev.yml`, `internalgns-postgres.container`, services action |
| `docker.io/pgsty/silo` | `RELEASE.2026-12-16T00-00-00Z` | `compose.dev.yml`, `internalgns-minio.container`, services action |
| `docker.io/library/caddy` | 2.11.9-alpine | `internalgns-caddy.container` |
| `docker.io/sosedoff/pgweb` | 0.17.0 | `compose.dev.yml` (dev saja) |
| `ghcr.io/<owner>/internalgns-api` dan `internalgns-web` | `vX.Y.Z`, `sha-<short>` | ditulis `deploy.sh` | `scripts/deploy.sh`, `release.yml` |

Detail image:

- API: biner statis `CGO_ENABLED=0`, `-trimpath`, `-ldflags "-s -w"`, 2 biner
  (`api`, `orphan-blobs`), jalan sebagai `appuser` UID 10001, `TZ=Asia/Jakarta`.
  Healthcheck `/app/api --healthcheck` memeriksa `/readyz`.
- Web: `bun install --frozen-lockfile` lalu `bun run build`, disajikan nginx
  setelah `apk upgrade`. Healthcheck `wget` ke `/healthz`.
- Silo: client-nya `mcli` (fallback ke `mc` di `scripts/backup-lib.sh`),
  healthcheck `silo healthcheck ... cluster`.

### nginx (`apps/web/nginx.conf`)

| Fitur | Nilai |
|---|---|
| `server_tokens` | off |
| gzip | on, juga lewat Caddy (`gzip_proxied any`), level 5, min 1024 byte, text, CSS, JS, JSON, SVG |
| Header | `X-Content-Type-Options`, `X-Frame-Options DENY`, `Referrer-Policy`, `Permissions-Policy` |
| Cache | `/assets/` immutable 1 tahun, `/index.html` no-cache |
| Rute | `/healthz` untuk healthcheck, fallback SPA ke `/index.html` |

### Caddy (`deploy/caddy/Caddyfile`)

| Fitur | Nilai |
|---|---|
| TLS | HTTPS otomatis ACME (`{$ACME_EMAIL}`) |
| Header edge | `Strict-Transport-Security max-age=31536000`, `-Server` |
| `{$API_HOST}` | `reverse_proxy internalgns-api:8080` |
| `{$WEB_HOST}` | CSP SPA yang dipaksakan, `reverse_proxy internalgns-web:80` |
| Port | 80, 443, 443/udp |

## Production

### Host

Fakta dari `deploy/host/setup.sh` dan `docs/deploy_vps.md`.

| Komponen | Versi atau Nilai | Kegunaan |
|---|---|---|
| AlmaLinux | 10 (EL 10 dicek di `setup.sh`) | OS VPS |
| Podman | 6.1, bawaan AlmaLinux 10 | Container rootful |
| Quadlet | ikut Podman | Unit systemd di `/etc/containers/systemd` |
| systemd | ikut OS | Unit, timer backup, `Notify=healthy` |
| SELinux | enforcing | Mount diberi label `:Z`, `restorecon` |
| firewalld | ikut OS | Hanya http, https, 443/udp dan port SSH |
| dnf-automatic | ikut OS | Update keamanan otomatis tanpa reboot |
| journald | ikut OS | Log persisten, `SystemMaxUse=1G` |
| sshd | ikut OS | Key saja, root login mati, port default 2222 |
| timedatectl | ikut OS | Zona Asia/Jakarta |

Paket `dnf` yang dipasang `setup.sh`: `podman`, `firewalld`,
`container-selinux`, `policycoreutils-python-utils`, `dnf-automatic`, `rsync`.
Tool OS lain yang dipanggil: `grubby`, `semanage`, `setenforce`, `getenforce`,
`firewall-cmd`, `visudo`, `restorecon`, `journalctl`.

### Quadlet and Systemd Units

| Unit | Isi |
|---|---|
| `internalgns-postgres.container` | Postgres, volume `internalgns-pgdata.volume` |
| `internalgns-minio.container` | Silo, volume `internalgns-minio.volume` |
| `internalgns-api.container` | API, image dari drop-in `deploy.sh` |
| `internalgns-web.container` | nginx, `--cpus=0.25 --memory=128m` |
| `internalgns-caddy.container` | Caddy, volume `internalgns-caddy-data` dan `internalgns-caddy-config` |
| `internalgns.network`, `internalgns-edge.network` | Jaringan internal dan edge |
| `internalgns-backup.service`, `internalgns-backup.timer` | Backup harian 01:30 WIB |

### Deploy and Backup Scripts (`scripts/*.sh`)

| Skrip | Tool yang Dipanggil |
|---|---|
| `deploy.sh` | `podman`, `ssh`, `sudo`, `systemctl`, `sed` |
| `backup.sh` | `podman`, `mcli`, `pg_dump`, `pg_restore`, `psql`, `flock`, `sha256sum`, `curl`, `du`, `find`, `awk` |
| `restore.sh` | `podman`, `mcli`, `createdb`, `pg_restore`, `psql`, `sha256sum`, `mktemp`, `find`, `awk` |
| `backup-lib.sh` | `podman`, `mcli`, `psql`, `find`, `awk` |

## CI and Release (`.github`)

Semua job jalan di `ubuntu-26.04`. Action dipin dengan SHA penuh dan versi di
komentar.

| Action | Versi | Kegunaan |
|---|---|---|
| `actions/checkout` | v7.0.1 | Checkout |
| `actions/setup-go` | v7.1.0 | Go dari `go.mod` |
| `oven-sh/setup-bun` | v2.2.0 | Bun dari `package.json` |
| `golangci/golangci-lint-action` | v10.0.0 | golangci-lint v2.16.0 |
| `golang/govulncheck-action` | v1.1.0 | Cek kerentanan Go |
| `actions/upload-artifact` | v7.0.2 | Coverage, laporan Playwright dan LHCI |
| `actions/download-artifact` | v8.0.2 | Ambil coverage Go |
| `browser-actions/setup-chrome` | v2.2.0 | Chrome stable untuk Lighthouse |
| `aquasecurity/trivy-action` | v0.36.0 (Trivy v0.77.0) | Scan fs, scan image dan SBOM |
| `actions/attest` | v4.2.2 | Attestation provenance dan SBOM |
| `./.github/actions/services` | lokal | composite | Postgres dan Silo lewat `podman run`, `setup-go` serta API untuk e2e dan Lighthouse |

Job di `ci.yml`: `backend-static-checks`, `backend-test`, `pdf` (lualatex di image API), `frontend`,
`coverage-api`, `coverage-web`, `e2e` (Chromium dari
`playwright install --with-deps`), `lighthouse`, `vulnerability-scan` (Trivy fs, `.trivyignore`
kosong), `web-image` (build image web). `release.yml` membangun image dengan
`podman build`, scan, SBOM, `podman push` ke `ghcr.io`, lalu attest.

### Dependabot (`.github/dependabot.yml`)

| Ekosistem | Direktori | Jadwal | Catatan |
|---|---|---|---|
| `gomod` | `/apps/api` | Mingguan, Senin 06:00 WIB | Grup minor dan patch |
| `bun` | `/apps/web` | Mingguan | Grup minor dan patch, grup `@tanstack/*`, major diabaikan |
| `github-actions` | `/`, `/.github/actions/*` | Mingguan | 1 grup |
| `docker` | `/apps/api`, `/apps/web` | Bulanan | nginx tetap di cabang stable |
| `docker-compose` | `/` | Bulanan | Major Postgres diabaikan |

Semua ekosistem memakai `cooldown` 3 hari.

### Pre-commit (`.pre-commit-config.yaml`)

| Hook | Versi | Kegunaan |
|---|---|---|
| pre-commit | 4.7.0 | Runner, dipasang `uv tool install` di `make hooks-install` |
| `pre-commit/pre-commit-hooks` | v6.0.0 | `trailing-whitespace`, `end-of-file-fixer`, `check-merge-conflict`, `check-added-large-files` (1024 KB), `check-yaml` |
| `biome` (lokal) | ikut `package.json` | `bun run lint:fix` |
| `gofmt` (lokal) | ikut Go | `gofmt -s -w` |
| `golangci-lint` (lokal) | ikut instalasi lokal | `--fast-only` |

## Development Tools

| Tool | Versi | Kegunaan | Sumber |
|---|---|---|---|
| Podman Compose | `podman compose`, schema compose v2 | Stack dev | `Makefile`, `compose.dev.yml` |
| Make | apa saja | Semua perintah repo | `README.md` |
| pgweb | 0.17.0 | Browser database di :8081 | `compose.dev.yml` |
| psql | 14+ | Seed dan shell DB | `README.md` |
| goose CLI | v3.30.2 | Migrasi | `Makefile` |
| uv | >=0.14.0 | Tool import dan pre-commit | `pyproject.toml`, `Makefile` |
| pre-commit | 4.7.0 | Git hook | `Makefile` |
| skopeo | tidak dipin | Hitung digest image saat bump | catatan di bagian Pin and Bump Rules |
| lualatex | TeX Live | PDF lokal dan test layout | `README.md` |
| git, curl | tidak dipin | Umum | `README.md`, skrip |
| bunx | ikut Bun | Menjalankan CLI paket, misalnya `playwright install` | `.github/workflows/ci.yml` |
| GitHub CLI (`gh`) | bawaan runner GitHub | Mencari run CI tag di workflow release | `.github/workflows/release.yml` |
| openssl | tidak dipin | Secret acak untuk `make export-examples` | `Makefile` |

## Frontend Web (`apps/web`)

`package.json` memakai range caret, versi persisnya dari `bun.lock`.

### Bun Runtime and Configuration

| Nama | Versi | Kegunaan | Dipin Di |
|---|---|---|---|
| Bun | 1.5.0 (`engines.bun >=1.3.0`) | Package manager, runtime script dan server CSP e2e | `package.json`, `apps/web/Containerfile` |
| `bunfig.toml` `[install] minimumReleaseAge` | 259200 detik | Tolak rilis di bawah 3 hari | `apps/web/bunfig.toml` |
| `bunfig.toml` `[run] bun = true` | | Semua script jalan di Bun, tanpa Node | `apps/web/bunfig.toml` |

### Dependencies

| Paket | Range | Terkunci | Kegunaan |
|---|---|---|---|
| `react` | ^19.3.1 | 19.3.1 | UI |
| `react-dom` | ^19.3.1 | 19.3.1 | Render DOM (`react-dom/client`) |
| `@tanstack/react-router` | ^1.172.1 | 1.172.1 | Routing berbasis file |
| `@tanstack/react-query` | ^5.108.9 | 5.108.9 | Server state |
| `@base-ui/react` | ^1.10.0 | 1.10.0 | Primitive UI: `combobox`, `menu`, `dialog`, `select`, `autocomplete`, `csp-provider` |
| `tailwind-variants` | ^4.2.0 | 4.2.0 | `createTV`, `cnMerge` di `src/lib/class-names.ts` |
| `clsx` | ^2.1.1 | 2.1.1 | Gabung class |
| `@fontsource/inter` | ^5.3.2 | 5.3.2 | Font Inter 400, 500, 600, 700 self-hosted |

### Dev Dependencies

| Paket | Range | Terkunci | Kegunaan |
|---|---|---|---|
| `typescript` | ^7.1.2 | 7.1.2 | Typecheck (`tsc -b`, `tsc --noEmit`) |
| `vite` | ^8.4.6 | 8.4.6 | Dev server :5174 dan build |
| `@vitejs/plugin-react` | ^6.4.0 | 6.4.0 | Plugin React Vite |
| `tailwindcss` | ^4.3.5 | 4.3.5 | Styling |
| `@tailwindcss/vite` | ^4.3.5 | 4.3.5 | Plugin Tailwind Vite |
| `@tanstack/router-plugin` | ^1.170.3 | 1.170.3 | Generator route tree di Vite, `autoCodeSplitting` |
| `@tanstack/router-cli` | ^1.168.4 | 1.168.4 | `tsr generate` |
| `vitest` | ^5.1.2 | 5.1.2 | Unit dan hook test |
| `@vitest/coverage-v8` | ^5.1.2 | 5.1.2 | Coverage gate |
| `happy-dom` | ^21.0.4 | 21.0.4 | DOM untuk hook test |
| `@playwright/test` | ^1.66.1 | 1.66.1 | E2E |
| `@lhci/cli` | ^0.18.0 | 0.18.0 | Lighthouse CI (`lhci autorun`) |
| `@biomejs/biome` | ^2.6.12 | 2.6.12 | Lint dan format |
| `@types/bun` | ^1.5.0 | 1.5.0 | Tipe Bun |
| `@types/node` | ^26.6.12 | 26.6.12 | Tipe `node:*` |
| `@types/react` | ^19.3.4 | 19.3.4 | Tipe React |
| `@types/react-dom` | ^19.3.0 | 19.3.0 | Tipe React DOM |

### Fonts, CSS and Assets

| Nama | Kegunaan | Lokasi |
|---|---|---|
| Inter 400, 500, 600, 700 | Font UI lewat `@fontsource/inter/*.css`, `--font-sans` | `src/main.tsx`, `src/styles/tailwind.css` |
| `tailwindcss/theme.css`, `tailwindcss/utilities.css` | Layer Tailwind tanpa preflight | `src/styles/tailwind.css` |
| `favicon.png`, `apple-touch-icon.png`, `logo.png`, `og-image.png`, `robots.txt` | Aset statis | `apps/web/public` |

### Web Configuration

| File | Isi Pokok |
|---|---|
| `vite.config.ts` | Plugin `tanstackRouter`, `react`, `tailwindcss`, alias `@`, proxy `/api` ke :8080, chunk `tanstack-vendor` |
| `vitest.config.ts` | Project `logic` (node) dan `hooks` (happy-dom), coverage v8 98% statement dan 95% branch untuk logika, 90% statement untuk hook |
| `playwright.config.ts` | Project `setup`, `cleanup`, `chromium` (Desktop Chrome), locale `id-ID`, zona `Asia/Jakarta`, reporter `github` dan `html` |
| `playwright.csp.config.ts` | Suite di bawah CSP produksi dengan `webServer` |
| `lighthouserc.json` | 12 URL, 3 run, preset desktop, minimum 0.95 per kategori, fixture `lighthouse/login-fixture.cjs` |
| `biome.json` | Schema 2.6.12, indent 2 spasi, lebar 100, preset `recommended`, `noExplicitAny` error |
| `tsconfig.json` | Target ES2020, `moduleResolution` bundler, `strict`, alias `@/*` |
| `tsr.config.json` | Route di `src/routes`, output `src/routeTree.gen.ts` |

## Pin and Bump Rules

GitHub Actions di `.github/workflows` dipin dengan SHA commit penuh dan rilis
di komentar (`@<sha> # v7.0.1`). Dependabot `github-actions` menaikkan
keduanya bersama.

Image container (kedua Containerfile, `compose.dev.yml`, unit Quadlet dan
services action CI) dipin sebagai `name:tag@sha256:<digest>`. Digest adalah
index multi-arch, bukan manifest per platform, jadi host arm64 tetap bisa
pull. Hitung digest baru dengan
`skopeo inspect --raw docker://<name:tag> | sha256sum`. Dependabot `docker`
(Containerfile) dan `docker-compose` (`compose.dev.yml`) menaikkan tag dan
digest bersama. Unit Quadlet dan services action tidak dibaca Dependabot, jadi
bump manual. Langkah pertama `backend-static-checks` di `ci.yml` gagal sampai pin Postgres dan
Silo di services action sama dengan `compose.dev.yml` dan `deploy/quadlet`. Tag
Silo (`RELEASE.<timestamp>`) tidak bisa diurutkan Dependabot, jadi pindah rilis
secara manual.

Range caret di `package.json` disengaja. Versi persis dikunci `bun.lock`, dan
CI menjalankan `bun install --frozen-lockfile` untuk menolak drift.
`bunfig.toml` dan `cooldown` Dependabot sama sama menunggu 3 hari setelah
rilis.

- **Patch atau minor**: perbarui lock file (`go.sum`, `bun.lock`, `uv.lock`),
  jalankan `make test`, `make e2e` dan test layout PDF, lalu rilis.
- **Major**: jalankan ulang
  `make stack-reset && make seed-dev` di volume baru, lalu jalankan sebuah quotation
  sampai invoice.
- **Major Postgres**: butuh `pg_upgrade` atau dump dan restore volume produksi
  (lihat `backup_restore.md`). Jadwalkan maintenance window.

