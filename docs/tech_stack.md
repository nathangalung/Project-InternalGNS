# Tech Stack

Daftar lengkap tool, framework, library, dependency dan import yang dipakai di
repo ini, dari platform besar sampai import terkecil. Setiap versi diambil dari
file yang disebut di kolom Dipin Di. Bump hanya lewat PR yang mengubah file ini
bersama `go.mod`, `package.json`, `Containerfile`, compose file atau unit
Quadlet yang sesuai.

## Ringkasan Platform

| Nama | Versi | Kegunaan | Dipin Di |
|---|---|---|---|
| Go | 1.27.5 | Backend REST API | `apps/api/go.mod`, `apps/api/Containerfile` |
| Bun | 1.4.5 | Package manager dan runtime web | `apps/web/package.json` `packageManager`, `apps/web/Containerfile` |
| React | 19.3.1 | SPA | `apps/web/package.json`, `bun.lock` |
| PostgreSQL | 18.7-alpine | Database | `compose.dev.yml`, `deploy/quadlet/gns-postgres.container`, `.github/actions/services/action.yml` |
| Silo (fork MinIO) | `RELEASE.2026-12-07T07-00-00Z` | Object storage | `compose.dev.yml`, `deploy/quadlet/gns-minio.container`, `.github/actions/services/action.yml` |
| LuaLaTeX (TeX Live Debian trixie) | dari paket Debian, tidak dipin | Render PDF | `apps/api/Containerfile` |
| Podman | 6.1 di AlmaLinux 10 | Container di dev, CI dan produksi | `deploy/host/setup.sh`, `docs/deploy_vps.md` |
| Caddy | 2.11.9-alpine | Edge TLS dan reverse proxy | `deploy/quadlet/internalgns-caddy.container` |
| nginx | 1.30.8-alpine | Menyajikan build SPA | `apps/web/Containerfile` |
| Python | 3.15 | Tool import data historis | `apps/api/db/import/.python-version` |
| uv | >=0.12.19 | Runner Python | `apps/api/db/import/pyproject.toml` |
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
| tbls | v1.97.0 | ERD di `docs/erd` | `Makefile` (`make db-erd`), `.tbls.yml` |
| covercheck | lokal | Gate coverage per paket | `apps/api/scripts/covercheck` |
| rfqfixtures | lokal | Fixture `.xlsx` RFQ | `apps/api/scripts/rfqfixtures` |

Linter yang aktif di `.golangci.yml`: bodyclose, copyloopvar, errcheck, gosec,
govet (`enable-all` kecuali fieldalignment dan shadow), ineffassign, misspell,
nilerr, prealloc, revive, rowserrcheck, sqlclosecheck, staticcheck, unconvert,
unparam, unused.

### Dependency Langsung

| Modul | Versi | Kegunaan | Dipakai Di |
|---|---|---|---|
| `github.com/go-chi/chi/v5` | v5.5.0 | Router HTTP dan middleware | `internal/app`, semua handler |
| `github.com/go-chi/cors` | v1.2.2 | CORS dengan credentials | `internal/app` |
| `github.com/go-chi/httprate` | v0.16.1 | Rate limit login dan refresh | `internal/auth` |
| `github.com/jackc/pgx/v5` | v5.13.0 | Driver dan pool Postgres (`pgxpool`, `pgconn`, `pgtype`, `stdlib`) | `internal/shared/db`, semua repo |
| `github.com/pressly/goose/v3` | v3.30.2 | Migrasi embedded dan lock (`goose/v3/lock`) | `internal/shared/db` |
| `github.com/golang-jwt/jwt/v5` | v5.4.0 | Access token JWT | `internal/auth` |
| `golang.org/x/crypto` | v0.61.0 | bcrypt password | `internal/auth`, `internal/users` |
| `github.com/minio/minio-go/v7` | v7.4.1 | Client object storage | `internal/storage` |
| `github.com/xuri/excelize/v2` | v2.11.1 | Export XLSX dan baca RFQ | `internal/shared/sheet`, `internal/quotations`, `internal/invoices`, `internal/dashboard`, `scripts/rfqfixtures` |
| `github.com/xuri/nfp` | v0.0.2-0.20250530014748-2ddeb826f9a9 | Parser format angka Excel | `internal/quotations` |
| `golang.org/x/net` | v0.65.0 | `html/charset` untuk decode RFQ | `internal/quotations` |
| `github.com/shopspring/decimal` | v1.6.0 | Angka uang presisi | `internal/dashboard`, `internal/invoices` |
| `golang.org/x/sync` | v0.25.0 | `errgroup` | `internal/items` |
| `github.com/caarlos0/env/v11` | v11.4.2 | Parse config dari env | `internal/app` |
| `github.com/joho/godotenv` | v1.5.1 | Muat `.env` saat dev | `internal/app` |
| `github.com/coder/guts` | v1.8.0 | Generator tipe TS dari DTO Go | `cmd/gentypes` |
| `golang.org/x/tools` | v0.53.0 | `go/packages` untuk gentypes | `cmd/gentypes` |
| `github.com/cucumber/godog` | v0.16.0 | Suite acceptance BDD | `internal/*/acceptance` |
| `github.com/stretchr/testify` | v1.12.1 | `assert` dan `require` di test | test |

### Dependency Tidak Langsung

Semua bertanda `// indirect` di `go.mod`. Kolom Dibawa Oleh dari `go mod why -m`.

| Modul | Versi | Dibawa Oleh |
|---|---|---|
| `github.com/cespare/xxhash/v2` | v2.3.0 | minio-go |
| `github.com/cucumber/gherkin/go/v42` | v42.0.1 | godog |
| `github.com/cucumber/messages/go/v34` | v34.2.1 | godog |
| `github.com/dlclark/regexp2/v2` | v2.14.0 | goja |
| `github.com/dop251/goja` | v0.0.0-20261209120348-82c6299a797a | guts (`bindings`) |
| `github.com/dustin/go-humanize` | v1.1.0 | minio-go |
| `github.com/fatih/structtag` | v1.2.0 | guts |
| `github.com/go-sourcemap/sourcemap` | v2.1.4+incompatible | goja |
| `github.com/google/pprof` | v0.0.0-20261207092506-5fc685c84086 | goja |
| `github.com/google/uuid` | v1.6.0 | minio-go |
| `github.com/hashicorp/go-immutable-radix` | v1.3.1 | go-memdb |
| `github.com/hashicorp/go-memdb` | v1.3.5 | godog |
| `github.com/hashicorp/golang-lru` | v0.5.4 | go-immutable-radix |
| `github.com/jackc/pgpassfile` | v1.0.0 | pgx (`pgconn`) |
| `github.com/jackc/pgservicefile` | v0.0.0-20240606120523-5a60cdf6a761 | pgx (`pgconn`) |
| `github.com/jackc/puddle/v2` | v2.2.4 | pgx (`pgxpool`) |
| `github.com/klauspost/compress` | v1.20.5 | minio-go |
| `github.com/klauspost/cpuid/v2` | v2.4.2 | crc64nvme |
| `github.com/klauspost/crc32` | v1.3.0 | minio-go |
| `github.com/mfridman/interpolate` | v0.2.0 | goose |
| `github.com/minio/crc64nvme` | v1.1.1 | minio-go |
| `github.com/minio/md5-simd` | v1.1.2 | minio-go |
| `github.com/philhofer/fwd` | v1.2.1 | msgp |
| `github.com/richardlehane/mscfb` | v1.0.10 | excelize |
| `github.com/richardlehane/msoleps` | v1.0.6 | mscfb |
| `github.com/rs/xid` | v1.6.0 | minio-go |
| `github.com/spf13/pflag` | v1.1.0 | godog |
| `github.com/tiendc/go-deepcopy` | v1.7.2 | excelize |
| `github.com/tinylib/msgp` | v1.6.5 | minio-go |
| `github.com/xuri/efp` | v0.0.3-0.20260924042702-217b81952dec | excelize |
| `github.com/zeebo/xxh3` | v1.2.0 | httprate |
| `go.uber.org/multierr` | v1.11.0 | goose |
| `go.yaml.in/yaml/v3` | v3.0.6 | minio-go |
| `golang.org/x/mod` | v0.44.0 | x/tools |
| `golang.org/x/sys` | v0.51.0 | xxh3 |
| `golang.org/x/text` | v0.45.0 | excelize |
| `golang.org/x/xerrors` | v0.0.0-20240903120638-7835f813f4da | guts |
| `gopkg.in/ini.v1` | v1.68.0 | minio-go (`credentials`) |

### Standard Library Go

Paket stdlib yang diimport oleh kode dan test non-generated, dari
`go list -f '{{.Imports}} {{.TestImports}} {{.XTestImports}}' ./...`.

| Area | Paket |
|---|---|
| HTTP dan jaringan | `net`, `net/http`, `net/netip`, `net/url`, `crypto/tls`, `mime`, `mime/multipart` |
| Kriptografi dan encoding | `crypto/rand`, `crypto/sha256`, `encoding/base64`, `encoding/csv`, `encoding/hex`, `encoding/json`, `encoding/xml` |
| Teks dan template | `bufio`, `bytes`, `fmt`, `regexp`, `strconv`, `strings`, `text/template`, `unicode`, `unicode/utf8` |
| Koleksi dan generik | `cmp`, `container/list`, `maps`, `slices`, `sort` |
| Angka | `math`, `math/big`, `math/rand/v2` |
| Concurrency dan konteks | `context`, `sync`, `sync/atomic` |
| File dan proses | `archive/zip`, `embed`, `io`, `io/fs`, `os`, `os/exec`, `os/signal`, `path`, `path/filepath`, `syscall` |
| Gambar | `image`, `image/png` |
| Log dan runtime | `errors`, `flag`, `log`, `log/slog`, `reflect`, `runtime`, `runtime/debug`, `time` |
| Analisis kode Go | `go/ast`, `go/parser`, `go/token`, `go/types` |
| Test | `testing`, `testing/fstest`, `net/http/httptest` |

### Database

| Nama | Versi | Kegunaan | Dipin Di |
|---|---|---|---|
| PostgreSQL | 18.7-alpine | Database utama | `compose.dev.yml`, `deploy/quadlet/gns-postgres.container`, `.github/actions/services/action.yml` |
| `pg_trgm` | ikut Postgres | Pencarian trigram produk | `CREATE EXTENSION` di `apps/api/db/migrations` |
| `pg_stat_statements` | ikut Postgres | Statistik query produksi | `shared_preload_libraries` di `deploy/quadlet/gns-postgres.container` |
| plpgsql | ikut Postgres | Fungsi bisnis di `db/functions` | `apps/api/db/migrations` |
| psql | 14+ | Muat seed SQL dan cek | `README.md`, `Makefile` |
| pg_dump, pg_restore, createdb | dari image Postgres | Backup dan restore | `scripts/backup.sh`, `scripts/restore.sh` |
| pg_isready | dari image Postgres | Healthcheck | `compose.dev.yml`, Quadlet, `.github/actions/services/action.yml` |

## PDF

### Engine dan Binary

| Nama | Versi | Kegunaan | Dipakai Di |
|---|---|---|---|
| lualatex | TeX Live dari Debian trixie | Render quotation, surat jalan dan invoice (`-interaction=nonstopmode -halt-on-error`) | `internal/pdfgen/pdfgen.go` |
| luaotfload-tool | TeX Live | Index font sekali saat build image | `apps/api/Containerfile` |
| fc-cache (fontconfig) | Debian trixie | Index font | `apps/api/Containerfile` |
| pdfinfo, pdftotext, pdftoppm, pdfimages (poppler-utils) | Debian, dipasang saat job CI | Test layout PDF | `internal/pdfgen` test, job `pdf layout (lualatex)` di `ci.yml` |

### Paket Debian di Image API

Dari `apps/api/Containerfile`, stage `runtime` (`debian:trixie-slim`), dipasang
dengan `apt-get install --no-install-recommends` setelah `apt-get upgrade`.

| Paket | Kegunaan |
|---|---|
| `texlive-luatex` | Engine LuaLaTeX |
| `texlive-latex-recommended` | Paket LaTeX dasar |
| `texlive-latex-extra` | Paket LaTeX tambahan |
| `texlive-fonts-recommended` | Font TeX dasar |
| `fontconfig` | Penemuan font sistem |
| `ca-certificates` | TLS keluar |
| `tzdata` | Zona waktu Asia/Jakarta |

### Paket LaTeX

Semua dari `\usepackage` dan `\RequirePackage` di
`apps/api/templates/documents/*/*.tex.tmpl`. Document class `article` dengan
`a4paper`.

| Paket | Template | Kegunaan |
|---|---|---|
| `fix-cm` | ketiganya | Font math terskala di judul 13pt |
| `fontspec` | ketiganya | Font OpenType, `RawFeature = -calt` |
| `geometry` | ketiganya | Margin 0.75 cm |
| `fancyhdr` | ketiganya | Running header dan nomor halaman |
| `lastpage` | ketiganya | Total halaman |
| `longtable` | ketiganya | Tabel lintas halaman |
| `tabularx` | ketiganya | Blok pihak dan terms |
| `array` | ketiganya | Kolom `p` |
| `colortbl` | ketiganya | Warna baris tabel |
| `xcolor` | ketiganya | Warna |
| `graphicx` | ketiganya | Logo dan tanda tangan |
| `hyperref` | ketiganya | Metadata PDF |
| `microtype` | ketiganya | Tipografi |
| `ragged2e` | ketiganya | Rata kiri |
| `booktabs` | dua template | Garis tabel |
| `makecell` | dua template | Sel multi baris |
| `multirow` | dua template | Sel lintas baris |

### Font dan Aset

| Nama | Kegunaan | Lokasi |
|---|---|---|
| Plus Jakarta Sans (Regular, Italic, Bold, BoldItalic, TTF) | Font utama PDF lewat `\setmainfont` | `apps/api/templates/fonts/PlusJakartaSans`, disalin ke `/usr/local/share/fonts/plusjakartasans/` |
| `Logo_Vertical.png`, `Logo_Landscape.png`, `Icon.png` | Kop surat | `apps/api/templates/assets` |
| `Signature.jpg` | Tanda tangan quotation | `apps/api/templates/assets` |

## Tool Import Python (`apps/api/db/import`)

Semua dijalankan lewat `uv run`. Python tidak dipanggil langsung.

### Runtime dan Dependency

| Nama | Versi Di `uv.lock` | Kegunaan | Dipin Di |
|---|---|---|---|
| Python | 3.15 (`requires-python >=3.11`) | Interpreter | `.python-version`, `pyproject.toml` |
| uv | >=0.12.19 | Runner dan resolver | `pyproject.toml` `[tool.uv] required-version` |
| openpyxl | 3.1.5 | Baca workbook Excel historis | `pyproject.toml` `dependencies` |
| rapidfuzz | 3.14.7 | Fuzzy match nama produk | `pyproject.toml` `dependencies` |
| et-xmlfile | 2.0.0 | Dibawa openpyxl | `uv.lock` |
| pytest | 9.2.0 | Test (`tests`, `tests_local`) | `pyproject.toml` grup `dev` |
| ruff | 0.17.6 | Lint dan isort, `target-version = "py311"` | `pyproject.toml` grup `dev` |
| iniconfig | 2.3.1 | Dibawa pytest | `uv.lock` |
| pluggy | 1.7.0 | Dibawa pytest | `uv.lock` |
| packaging | 26.4 | Dibawa pytest | `uv.lock` |
| pygments | 2.21.0 | Dibawa pytest | `uv.lock` |
| colorama | 0.4.6 | Dibawa pytest | `uv.lock` |

### Standard Library Python

| Area | Modul |
|---|---|
| File dan path | `pathlib`, `os`, `shutil`, `io`, `csv`, `json` |
| Data dan tipe | `__future__`, `typing`, `types`, `dataclasses`, `collections`, `copy`, `functools` |
| Angka dan waktu | `decimal`, `datetime` |
| Teks | `re`, `unicodedata`, `hashlib` |
| Proses dan CLI | `subprocess`, `sys`, `argparse`, `importlib` |

### Binary Eksternal

| Binary | Kegunaan | Dipakai Di |
|---|---|---|
| `pdftotext` | Baca angka dari PDF historis | `docs_extract.py`, `reconcile.py` |
| `pdfinfo` | Tanggal buat PDF | `issued.py` |
| `psql` | Verifikasi seed | `verify_seed.py` |

## Container dan Image

Setiap image ditulis lengkap (`docker.io/...`) dan dipin dengan digest index
multi-arch.

| Image | Tag | Digest | Dipakai Di |
|---|---|---|---|
| `docker.io/library/golang` | 1.27.5-alpine | `sha256:373193bcdbf03ded14f4fce730caddd5fd877bebf719d7829c50a75589e45c8d` | `apps/api/Containerfile` stage `build` |
| `docker.io/library/debian` | trixie-slim | `sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0` | `apps/api/Containerfile` stage `runtime` |
| `docker.io/oven/bun` | 1.4.5-alpine | `sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b` | `apps/web/Containerfile` stage `build` |
| `docker.io/library/nginx` | 1.30.8-alpine | `sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3` | `apps/web/Containerfile` stage `runtime` |
| `docker.io/library/postgres` | 18.7-alpine | `sha256:4239b4eefbca93fc6c8acc998198c6fdccfdf74d1c05f4aebf882998bdc01411` | `compose.dev.yml`, `gns-postgres.container`, services action |
| `docker.io/pgsty/silo` | `RELEASE.2026-12-07T07-00-00Z` | `sha256:03a0c8c46c8d171499b7a7765aaea4e868b1efa6c2706b792f863ceffcf3a293` | `compose.dev.yml`, `gns-minio.container`, services action |
| `docker.io/library/caddy` | 2.11.9-alpine | `sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0` | `internalgns-caddy.container` |
| `docker.io/sosedoff/pgweb` | 0.17.0 | `sha256:a5256d416e2e8b92d69a4459058e3eca33a9f075d8325491644411d0bc3bd70b` | `compose.dev.yml` (dev saja) |
| `ghcr.io/<owner>/internalgns-api` dan `internalgns-web` | `vX.Y.Z`, `sha-<short>` | ditulis `deploy.sh` | `scripts/deploy.sh`, `release.yml` |

Detail image:

- API: biner statis `CGO_ENABLED=0`, `-trimpath`, `-ldflags "-s -w"`, dua biner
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
| gzip | on, level 5, min 1024 byte, text, CSS, JS, JSON, SVG |
| Header | `X-Content-Type-Options`, `X-Frame-Options DENY`, `Referrer-Policy`, `Permissions-Policy` |
| Cache | `/assets/` immutable satu tahun, `/index.html` no-cache |
| Rute | `/healthz` untuk healthcheck, fallback SPA ke `/index.html` |

### Caddy (`deploy/caddy/Caddyfile`)

| Fitur | Nilai |
|---|---|
| TLS | HTTPS otomatis ACME (`{$ACME_EMAIL}`) |
| Header edge | `Strict-Transport-Security max-age=31536000`, `-Server` |
| `{$API_HOST}` | `reverse_proxy internalgns-api:8080` |
| `{$WEB_HOST}` | CSP SPA yang dipaksakan, `reverse_proxy internalgns-web:80` |
| Port | 80, 443, 443/udp |

## Produksi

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

### Unit Quadlet dan Systemd

| Unit | Isi |
|---|---|
| `gns-postgres.container` | Postgres, volume `internalgns-pgdata.volume` |
| `gns-minio.container` | Silo, volume `internalgns-minio.volume` |
| `internalgns-api.container` | API, image dari drop-in `deploy.sh` |
| `internalgns-web.container` | nginx, `--cpus=0.25 --memory=128m` |
| `internalgns-caddy.container` | Caddy, volume `internalgns-caddy-data` dan `internalgns-caddy-config` |
| `internalgns.network`, `internalgns-edge.network` | Jaringan internal dan edge |
| `internalgns-backup.service`, `internalgns-backup.timer` | Backup harian 01:30 WIB |

### Skrip Operasional (`scripts/*.sh`)

| Skrip | Tool yang Dipanggil |
|---|---|
| `deploy.sh` | `podman`, `ssh`, `sudo`, `systemctl`, `sed` |
| `backup.sh` | `podman`, `mcli`, `pg_dump`, `pg_restore`, `psql`, `flock`, `sha256sum`, `curl`, `du`, `find`, `awk` |
| `restore.sh` | `podman`, `mcli`, `createdb`, `pg_restore`, `psql`, `sha256sum`, `mktemp`, `find`, `awk` |
| `backup-lib.sh` | `podman`, `mcli`, `psql`, `find`, `awk` |

## CI dan Rilis (`.github`)

Semua job jalan di `ubuntu-26.04`. Action dipin dengan SHA penuh dan versi di
komentar.

| Action | Versi | SHA | Kegunaan |
|---|---|---|---|
| `actions/checkout` | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` | Checkout |
| `actions/setup-go` | v7.1.0 | `d8cbb8045d7f43706b9177cceb36c1f91a6644d5` | Go dari `go.mod` |
| `oven-sh/setup-bun` | v2.2.0 | `0c5077e51419868618aeaa5fe8019c62421857d6` | Bun dari `package.json` |
| `golangci/golangci-lint-action` | v9.3.0 | `ba0d7d2ec06a0ea1cb5fa41b2e4a3ab91d21278a` | golangci-lint v2.16.0 |
| `golang/govulncheck-action` | v1.1.0 | `032d45514ae346b1db93c04b0c90b841c370344f` | Cek kerentanan Go |
| `actions/upload-artifact` | v7.0.2 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` | Coverage, laporan Playwright dan LHCI |
| `actions/download-artifact` | v8.0.2 | `9000827ccba6bdab643e8b6fd33ac0654aef8333` | Ambil coverage Go |
| `browser-actions/setup-chrome` | v2.2.0 | `48ad923757ca74d66703209fe939badbdf80f2f4` | Chrome stable untuk Lighthouse |
| `aquasecurity/trivy-action` | v0.36.0 (Trivy v0.77.0) | `ed142fd0673e97e23eac54620cfb913e5ce36c25` | Scan fs, scan image dan SBOM |
| `actions/attest` | v4.2.2 | `1e69f48acb82d1966a394da916b4c1698aa569d6` | Attestation provenance dan SBOM |
| `./.github/actions/services` | lokal | composite | Postgres dan Silo lewat `podman run`, `setup-go` serta API untuk e2e dan Lighthouse |

Job di `ci.yml`: `backend`, `pdf` (lualatex di image API), `frontend`,
`coverage-api`, `coverage-web`, `e2e` (Chromium dari
`playwright install --with-deps`), `lighthouse`, `security` (Trivy fs, `.trivyignore`
kosong), `images` (build image web). `release.yml` membangun image dengan
`podman build`, scan, SBOM, `podman push` ke `ghcr.io`, lalu attest.

### Dependabot (`.github/dependabot.yml`)

| Ekosistem | Direktori | Jadwal | Catatan |
|---|---|---|---|
| `gomod` | `/apps/api` | Mingguan, Senin 06:00 WIB | Grup minor dan patch |
| `bun` | `/apps/web` | Mingguan | Grup minor dan patch, grup `@tanstack/*`, major diabaikan |
| `github-actions` | `/`, `/.github/actions/*` | Mingguan | Satu grup |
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

## Tool Dev

| Tool | Versi | Kegunaan | Sumber |
|---|---|---|---|
| Podman Compose | `podman compose`, schema compose v2 | Stack dev | `Makefile`, `compose.dev.yml` |
| Make | apa saja | Semua perintah repo | `README.md` |
| pgweb | 0.17.0 | Browser database di :8081 | `compose.dev.yml` |
| psql | 14+ | Seed dan shell DB | `README.md` |
| goose CLI | v3.30.2 | Migrasi | `Makefile` |
| tbls | v1.97.0 | ERD | `Makefile` |
| uv | >=0.12.19 | Tool import dan pre-commit | `pyproject.toml`, `Makefile` |
| pre-commit | 4.7.0 | Git hook | `Makefile` |
| skopeo | tidak dipin | Hitung digest image saat bump | catatan di bagian Aturan Pin |
| lualatex | TeX Live | PDF lokal dan test layout | `README.md` |
| git, curl | tidak dipin | Umum | `README.md`, skrip |

## Frontend Web (`apps/web`)

`package.json` memakai range caret. Versi persis dari `bun.lock`
(`lockfileVersion` 1, 603 entri `packages`).

### Runtime dan Konfigurasi Bun

| Nama | Versi | Kegunaan | Dipin Di |
|---|---|---|---|
| Bun | 1.4.5 (`engines.bun >=1.3.0`) | Package manager, runtime script dan server CSP e2e | `package.json`, `apps/web/Containerfile` |
| `bunfig.toml` `[install] minimumReleaseAge` | 259200 detik | Tolak rilis di bawah 3 hari | `apps/web/bunfig.toml` |
| `bunfig.toml` `[run] bun = true` | | Semua script jalan di Bun, tanpa Node | `apps/web/bunfig.toml` |

### Dependencies

| Paket | Range | Terkunci | Kegunaan |
|---|---|---|---|
| `react` | ^19.3.1 | 19.3.1 | UI |
| `react-dom` | ^19.3.1 | 19.3.1 | Render DOM (`react-dom/client`) |
| `@tanstack/react-router` | ^1.171.0 | 1.171.0 | Routing berbasis file |
| `@tanstack/react-query` | ^5.108.7 | 5.108.7 | Server state |
| `@base-ui/react` | ^1.9.0 | 1.9.0 | Primitive UI: `combobox`, `menu`, `dialog`, `select`, `autocomplete`, `csp-provider` |
| `tailwind-variants` | ^4.1.0 | 4.1.0 | `createTV`, `cnMerge` di `src/lib/utils.ts` |
| `clsx` | ^2.1.1 | 2.1.1 | Gabung class |
| `@fontsource/inter` | ^5.3.1 | 5.3.1 | Font Inter 400, 500, 600, 700 self-hosted |

### Dev Dependencies

| Paket | Range | Terkunci | Kegunaan |
|---|---|---|---|
| `typescript` | ^7.0.2 | 7.0.2 | Typecheck (`tsc -b`, `tsc --noEmit`) |
| `vite` | ^8.4.2 | 8.4.2 | Dev server :5174 dan build |
| `@vitejs/plugin-react` | ^6.3.1 | 6.3.1 | Plugin React Vite |
| `tailwindcss` | ^4.3.5 | 4.3.5 | Styling |
| `@tailwindcss/vite` | ^4.3.5 | 4.3.5 | Plugin Tailwind Vite |
| `@tanstack/router-plugin` | ^1.170.1 | 1.170.1 | Generator route tree di Vite, `autoCodeSplitting` |
| `@tanstack/router-cli` | ^1.168.2 | 1.168.2 | `tsr generate` |
| `@tanstack/react-router-devtools` | ^1.167.5 | 1.167.5 | Devtools router |
| `@tanstack/react-query-devtools` | ^5.108.7 | 5.108.7 | Devtools query |
| `vitest` | ^5.1.2 | 5.1.2 | Unit dan hook test |
| `@vitest/coverage-v8` | ^5.1.2 | 5.1.2 | Coverage gate |
| `happy-dom` | ^21.0.4 | 21.0.4 | DOM untuk hook test |
| `@playwright/test` | ^1.65.2 | 1.65.2 | E2E |
| `@lhci/cli` | ^0.16.1 | 0.16.1 | Lighthouse CI (`lhci autorun`) |
| `@biomejs/biome` | ^2.6.10 | 2.6.10 | Lint dan format |
| `rollup-plugin-visualizer` | ^7.3.0 | 7.3.0 | Analisis bundle (`bun run analyze`) |
| `@types/bun` | ^1.4.5 | 1.4.5 | Tipe Bun |
| `@types/node` | ^26.6.11 | 26.6.11 | Tipe `node:*` |
| `@types/react` | ^19.3.3 | 19.3.3 | Tipe React |
| `@types/react-dom` | ^19.3.0 | 19.3.0 | Tipe React DOM |

### Overrides dan Paket Transitif Penting

| Paket | Nilai | Catatan |
|---|---|---|
| `brace-expansion` | override ^1.1.22, terkunci 1.1.22 | Perbaikan keamanan transitif |
| `rolldown` | 1.4.0 | Bundler Vite 8 (`rolldownOptions`) |
| `lightningcss` | 1.33.0 | CSS Tailwind 4 |
| `@tanstack/router-generator` | 1.169.1 | Dibawa router plugin dan CLI |
| `@tanstack/router-core` | 1.172.0 | Inti router |
| `@tanstack/query-core` | 5.108.7 | Inti query |
| `@babel/core` | 7.29.17 | Dibawa plugin React |
| `playwright`, `playwright-core` | 1.65.2 | Browser driver |
| `lighthouse` | 13.6.0 | Dibawa `@lhci/cli` |
| `puppeteer-core` | 25.19.0 | Dibawa `@lhci/cli` |
| `bun-types` | 1.4.5 | Dibawa `@types/bun` |

### Builtin Node dan Bun

Semua hanya di e2e dan config, tidak di `src`.

| Import | Dipakai Di |
|---|---|
| `node:fs`, `node:fs/promises` | `e2e/*.spec.ts`, `e2e/fixtures.ts`, `e2e/examples.ts`, `e2e/support` |
| `node:path` | `vite.config.ts`, `vitest.config.ts`, `e2e/support/csp-serve.ts` |
| `node:crypto` | `e2e/support/api.ts`, `finance.ts`, `sales.ts` |
| `node:child_process` | `e2e/support/sales.ts` (`execFileSync` ke `psql`) |
| `node:url` | `e2e/support/csp-serve.ts` |
| `node:zlib` | `e2e/product-photos.spec.ts` |
| `Bun.serve`, `Bun.file` | `e2e/support/csp-serve.ts`, server `dist` dengan CSP |

### Font, CSS dan Aset

| Nama | Kegunaan | Lokasi |
|---|---|---|
| Inter 400, 500, 600, 700 | Font UI lewat `@fontsource/inter/*.css`, `--font-sans` | `src/main.tsx`, `src/styles/tailwind.css` |
| `tailwindcss/theme.css`, `tailwindcss/utilities.css` | Layer Tailwind tanpa preflight | `src/styles/tailwind.css` |
| `favicon.png`, `apple-touch-icon.png`, `logo.png`, `og-image.png`, `robots.txt` | Aset statis | `apps/web/public` |

### Config Web

| File | Isi Pokok |
|---|---|
| `vite.config.ts` | Plugin `tanstackRouter`, `react`, `tailwindcss`, alias `@`, proxy `/api` ke :8080, chunk `tanstack-vendor`, `visualizer` saat `ANALYZE=true` |
| `vitest.config.ts` | Project `logic` (node) dan `hooks` (happy-dom), coverage v8 98% statement dan 95% branch untuk logika, 90% statement untuk hook |
| `playwright.config.ts` | Project `setup`, `cleanup`, `chromium` (Desktop Chrome), locale `id-ID`, zona `Asia/Jakarta`, reporter `github` dan `html` |
| `playwright.csp.config.ts` | Suite di bawah CSP produksi dengan `webServer` |
| `lighthouserc.json` | 12 URL, 3 run, preset desktop, minimum 0.95 per kategori, fixture `lighthouse/login-fixture.cjs` |
| `biome.json` | Schema 2.6.10, indent 2 spasi, lebar 100, preset `recommended`, `noExplicitAny` error |
| `tsconfig.json` | Target ES2020, `moduleResolution` bundler, `strict`, alias `@/*` |
| `tsr.config.json` | Route di `src/routes`, output `src/routeTree.gen.ts` |
| `components.json` | Config shadcn (`style` base-nova, `iconLibrary` lucide), tanpa paket shadcn atau lucide di `package.json` |

## Aturan Pin dan Bump

GitHub Actions di `.github/workflows` dipin dengan SHA commit penuh dan rilis
di komentar (`@<sha> # v7.0.1`). Dependabot `github-actions` menaikkan
keduanya bersama.

Image container (kedua Containerfile, `compose.dev.yml`, unit Quadlet dan
services action CI) dipin sebagai `name:tag@sha256:<digest>`. Digest adalah
index multi-arch, bukan manifest satu platform, jadi host arm64 tetap bisa
pull. Hitung digest baru dengan
`skopeo inspect --raw docker://<name:tag> | sha256sum`. Dependabot `docker`
(Containerfile) dan `docker-compose` (`compose.dev.yml`) menaikkan tag dan
digest bersama. Unit Quadlet dan services action tidak dibaca Dependabot, jadi
bump manual. Langkah backend pertama di `ci.yml` gagal sampai pin Postgres dan
Silo di services action sama dengan `compose.dev.yml` dan `deploy/quadlet`. Tag
Silo (`RELEASE.<timestamp>`) tidak bisa diurutkan Dependabot, jadi pindah rilis
secara manual.

Range caret di `package.json` disengaja. Versi persis dikunci `bun.lock`, dan
CI menjalankan `bun install --frozen-lockfile` untuk menolak drift.
`bunfig.toml` dan `cooldown` Dependabot sama sama menunggu 3 hari setelah
rilis.

- **Patch atau minor**: perbarui lock file (`go.sum`, `bun.lock`, `uv.lock`),
  jalankan `make test`, `make e2e` dan test layout PDF, lalu rilis.
- **Major**: sertakan catatan di `docs/decisions/`. Jalankan ulang
  `make reset && make seed-dev` di volume baru, lalu jalankan satu quotation
  sampai invoice.
- **Major Postgres**: butuh `pg_upgrade` atau dump dan restore volume produksi
  (lihat `backup_restore.md`). Jadwalkan maintenance window.
