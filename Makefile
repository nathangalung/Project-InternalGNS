.PHONY: help setup \
        db-up db-down db-logs db-shell db-ui db-ui-down deps-up local-db \
        stack-up stack-down stack-logs ps reset \
        migrate migrate-up migrate-status migrate-down migrate-new \
        seed seed-build seed-sql seed-dev reimport-dev check-reconcile db-erd db-functions-dump \
        api web dev build \
        test test-db-reset test-api test-api-ci test-web \
        cover cover-api cover-web mutation e2e e2e-csp examples \
        lint lint-fix fmt types gen-types rfq-fixtures \
        hooks-install hooks-run \
        images image-api image-web \
        orphan-blobs-dry orphan-blobs-purge \
        backup restore \
        clean

SHELL        := /bin/bash
DATABASE_URL ?= postgres://gns_app:gns_app@localhost:5432/gns_quotation?sslmode=disable
COMPOSE_DEV  := podman compose -f compose.dev.yml

# Tests never read the dev volume.
GREMLINS     := github.com/go-gremlins/gremlins/cmd/gremlins@v0.9.2
CI_TEST_DB   := gns_citest
CI_TEST_DSN  := postgres://gns_app:gns_app@localhost:5432/$(CI_TEST_DB)?sslmode=disable
# Recursive, keeps the shell default.
GO_TEST      = TEST_DATABASE_URL=$(CI_TEST_DSN) DATABASE_URL=$(CI_TEST_DSN) \
  MINIO_ENDPOINT=$${MINIO_ENDPOINT:-localhost:9000} \
  go test ./... -race -count=1 -p=1

API_DIR      := apps/api
WEB_DIR      := apps/web
MIG_DIR      := $(API_DIR)/db/migrations
SEED_DIR     := $(API_DIR)/db/seeds
CHECK_DIR    := $(API_DIR)/db/checks
IMPORT_DIR   := $(API_DIR)/db/import

help: ## Show available targets
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) \
	  | sort \
	  | awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-20s\033[0m %s\n",$$1,$$2}'

# Local toolchain prep.
setup: ## Prep env, deps, tools
	@command -v go     >/dev/null || { echo "missing: go (need 1.27+)"; exit 1; }
	@command -v bun    >/dev/null || { echo "missing: bun (need 1.3+)"; exit 1; }
	@command -v podman >/dev/null || { echo "missing: podman"; exit 1; }
	@test -f $(API_DIR)/.env || cp $(API_DIR)/.env.example $(API_DIR)/.env
	@test -f $(WEB_DIR)/.env || cp $(WEB_DIR)/.env.example $(WEB_DIR)/.env
	@command -v goose >/dev/null 2>&1 || { \
	  echo "installing goose..."; \
	  go install github.com/pressly/goose/v3/cmd/goose@v3.30.2; \
	}
	cd $(API_DIR) && go mod tidy
	cd $(WEB_DIR) && bun install
	@echo "setup done. Next: make seed-dev && make dev"

# Database container lifecycle.
db-up: ## Start postgres only
	$(COMPOSE_DEV) up -d --wait postgres

deps-up: ## Start postgres and minio
	$(COMPOSE_DEV) up -d --wait postgres minio

db-down: ## Stop postgres
	$(COMPOSE_DEV) stop postgres

db-logs: ## Tail postgres logs
	$(COMPOSE_DEV) logs -f --tail=100 postgres

db-shell: ## Open psql shell
	$(COMPOSE_DEV) exec postgres psql -U gns_app -d gns_quotation

db-ui: ## Start pgweb DB browser (http://localhost:8081)
	$(COMPOSE_DEV) up -d --wait pgweb
	@echo ">> pgweb running at http://localhost:8081"

db-ui-down: ## Stop pgweb
	$(COMPOSE_DEV) stop pgweb

# Full dev stack lifecycle.
stack-up: ## Build and start postgres, minio, pgweb, api
	$(COMPOSE_DEV) up -d --build --wait

stack-down: ## Stop full dev stack
	$(COMPOSE_DEV) down

stack-logs: ## Tail dev stack logs
	$(COMPOSE_DEV) logs -f --tail=100

ps: ## List dev containers
	$(COMPOSE_DEV) ps

reset: ## Wipe dev stack and volumes
	$(COMPOSE_DEV) down -v

# Migrations.
migrate: db-up ## Apply migrations + create superadmin
	cd $(API_DIR) && go run ./cmd/api -bootstrap

migrate-up: db-up ## Apply all pending migrations (raw goose)
	goose -dir $(MIG_DIR) postgres "$(DATABASE_URL)" up

migrate-status: ## Show migration state
	goose -dir $(MIG_DIR) postgres "$(DATABASE_URL)" status

migrate-down: ## Roll back the last migration
	goose -dir $(MIG_DIR) postgres "$(DATABASE_URL)" down

migrate-new: ## Create a new migration NAME=
	@test -n "$(NAME)" || (echo "NAME is required"; exit 1)
	goose -dir $(MIG_DIR) -s create $(NAME) sql

# Stdin: psql -f misreads UTF-8 on Windows.
seed: ## Load master data only (idempotent)
	@echo ">> $(SEED_DIR)/01_master.sql"
	@PGCLIENTENCODING=UTF8 psql "$(DATABASE_URL)" -v ON_ERROR_STOP=1 < $(SEED_DIR)/01_master.sql

# Built locally from Data/, never committed.
seed-build: ## Rebuild the historical seed from Data/
	cd $(IMPORT_DIR) && uv run build_seed.py --check-sources \
	  && uv run parse.py && uv run clean_products.py \
	  && uv run build_docs.py && uv run validate_docs.py && uv run build_seed.py

seed-sql: ## Write db/seeds/03_historical.sql from the last seed-build outputs
	cd $(IMPORT_DIR) && uv run build_seed.py

seed-dev: migrate seed-sql ## Migrate and load all seeds (dev only)
	@set -e; for f in $(SEED_DIR)/*.sql; do \
	  echo ">> $$f"; \
	  PGCLIENTENCODING=UTF8 psql "$(DATABASE_URL)" -v ON_ERROR_STOP=1 < $$f; \
	done

# Refuse a non local database.
local-db:
	@host=$$(echo "$(DATABASE_URL)" \
	  | sed -e 's#^.*://##' -e 's#^[^@/]*@##' -e 's#[/?].*$$##' \
	        -e 's#:[0-9]*$$##' -e 's#^\[##' -e 's#\]$$##'); \
	case "$$host" in \
	  localhost|127.0.0.1|::1|postgres) ;; \
	  *) echo "refusing: DATABASE_URL host '$$host' is not a local dev database"; exit 1 ;; \
	esac

# Prod runs it by hand, see docs.
reimport-dev: local-db ## Replace business data with historical seed
	$(MAKE) seed-sql
	@echo ">> $(IMPORT_DIR)/replace_business_data.sql"
	@PGCLIENTENCODING=UTF8 psql "$(DATABASE_URL)" -X -q -v ON_ERROR_STOP=1 \
	  -f $(IMPORT_DIR)/replace_business_data.sql
	cd $(IMPORT_DIR) && uv run verify_seed.py "$(DATABASE_URL)"

check-reconcile: ## Run reconciliation / verification queries
	psql "$(DATABASE_URL)" -f $(CHECK_DIR)/01_verify_advanced.sql

# Reads the dev DB, never truncates it.
db-functions-dump: db-up ## Regenerate db/functions from the live DB
	cd $(API_DIR) && TEST_DATABASE_URL="$(DATABASE_URL)" GNS_UPDATE_FUNCTIONS=1 \
	  go test ./db/functions -run TestFunctionBodiesMatchDatabase -count=1

db-erd: db-up ## Regenerate docs/erd from dev DB (tbls)
	@command -v tbls >/dev/null 2>&1 || { \
	  echo "installing tbls..."; \
	  go install github.com/k1LoW/tbls@v1.97.0; \
	}
	tbls doc --force

# Local dev servers.
api: deps-up ## Run API on host
	cd $(API_DIR) && go run ./cmd/api

web: ## Run Vite dev server
	cd $(WEB_DIR) && bun run dev

dev: deps-up ## Run api and web together
	@trap 'kill 0' INT TERM EXIT; \
	$(MAKE) api & \
	$(MAKE) web & \
	wait

# Build artifacts.
build: ## Build api binary and web bundle
	cd $(API_DIR) && go build -o bin/api ./cmd/api
	cd $(WEB_DIR) && bun run build

# Tests and checks.
test: test-api test-web ## Run all tests

# The name guard also stops make -n.
test-db-reset: db-up ## Recreate the throwaway test database
	$(if $(filter-out 1,$(words $(CI_TEST_DB)))$(filter-out %test,$(CI_TEST_DB)),$(error refusing CI_TEST_DB '$(CI_TEST_DB)': it must be one name ending in test))
	@$(COMPOSE_DEV) exec -T postgres psql -U gns_app -d postgres \
	  -c "DROP DATABASE IF EXISTS $(CI_TEST_DB) WITH (FORCE);" \
	  -c "CREATE DATABASE $(CI_TEST_DB) OWNER gns_app;" >/dev/null

# Storage suites need MinIO too.
test-api: deps-up test-db-reset ## Run Go tests against a throwaway DB
	cd $(API_DIR) && $(GO_TEST)

test-api-ci: test-api ## Run Go tests the way CI does

test-web: ## Typecheck and unit-test FE
	cd $(WEB_DIR) && bun run typecheck && bun run test

# Coverage gates, thresholds in their config files.
cover: ## Run both coverage gates, report every failure
	@rc=0; $(MAKE) cover-api || rc=1; $(MAKE) cover-web || rc=1; exit $$rc

cover-api: deps-up test-db-reset ## Go coverage with the per-package gate
	@mkdir -p $(API_DIR)/bin
	cd $(API_DIR) && $(GO_TEST) -covermode=atomic -coverpkg=./... -coverprofile=bin/coverage.out
	cd $(API_DIR) && go run ./scripts/covercheck -profile bin/coverage.out

cover-web: ## Vitest with per-tier coverage thresholds
	cd $(WEB_DIR) && bun run coverage

# Changed Go lines, test helpers aside.
mutation: deps-up test-db-reset ## Mutation test the Go lines changed from main
	@cd $(API_DIR) && pkgs=$$(git diff --name-only $${BASE:-main} -- . | grep '\.go$$' | grep -v -e '_test\.go$$' -e 'testutil/' | \
	  sed 's|^apps/api/||' | xargs -r -n1 dirname | sort -u); \
	for d in $$pkgs; do \
	  TEST_DATABASE_URL=$(CI_TEST_DSN) go run $(GREMLINS) unleash --diff $${BASE:-main} \
	    --threshold-efficacy 100 --fail-on timed-out,errored ./$$d || exit 1; \
	done

# Admin credentials default to apps/api/.env.
e2e: ## Playwright e2e against the dev stack
	@set -a; if [ -f $(API_DIR)/.env ]; then . $(API_DIR)/.env; fi; set +a; \
	cd $(WEB_DIR) && E2E_ADMIN_EMAIL=$${E2E_ADMIN_EMAIL:-$$SUPERADMIN_EMAIL} \
	  E2E_ADMIN_PASSWORD=$${E2E_ADMIN_PASSWORD:-$$SUPERADMIN_PASSWORD} bun run e2e

# Built SPA under production CSP, cross-origin.
e2e-csp: deps-up ## Playwright suite under the enforcing production CSP
	$(MAKE) test-db-reset CI_TEST_DB=gns_csp_test
	cd $(API_DIR) && go build -o bin/api-csp ./cmd/api
	@set -a; if [ -f $(API_DIR)/.env ]; then . $(API_DIR)/.env; fi; set +a; \
	export DATABASE_URL=postgres://gns_app:gns_app@localhost:5432/gns_csp_test?sslmode=disable \
	  HTTP_ADDR=:8091 CORS_ALLOWED_ORIGINS=http://localhost:4173 \
	  CORETAX_SELLER_TIN=0987654321098765 CORETAX_SELLER_IDTKU=0987654321098765000000; \
	cd $(API_DIR) && ./bin/api-csp -bootstrap >/dev/null && \
	PGCLIENTENCODING=UTF8 psql "$$DATABASE_URL" -q -v ON_ERROR_STOP=1 < db/seeds/01_master.sql >/dev/null && \
	{ ./bin/api-csp > bin/api-csp.log 2>&1 & pid=$$!; trap 'kill $$pid' EXIT; \
	  for _ in $$(seq 1 30); do curl -fsS http://localhost:8091/readyz >/dev/null 2>&1 && break; sleep 1; done; \
	  cd ../web && E2E_ADMIN_EMAIL=$$SUPERADMIN_EMAIL E2E_ADMIN_PASSWORD=$$SUPERADMIN_PASSWORD \
	    E2E_BASE_URL=http://localhost:4173 E2E_API_URL=http://localhost:8091/api/v1 bun run e2e:csp; }

# Invented data only, never apps/api/.env.
examples: deps-up ## Regenerate docs/example, one per export
	$(MAKE) test-db-reset CI_TEST_DB=gns_examples_test
	cd $(API_DIR) && go build -o bin/api-examples ./cmd/api
	@pw="Ex!$$(openssl rand -hex 10)7"; \
	export ENV=development HTTP_ADDR=:8093 \
	  DATABASE_URL=postgres://gns_app:gns_app@localhost:5432/gns_examples_test?sslmode=disable \
	  JWT_SECRET=$$(openssl rand -hex 32) CORS_ALLOWED_ORIGINS=http://localhost:5174 \
	  SUPERADMIN_EMAIL=contoh@example.com SUPERADMIN_NAME=Contoh SUPERADMIN_PASSWORD=$$pw \
	  MINIO_ENDPOINT=localhost:9000 MINIO_ACCESS_KEY=minioadmin MINIO_SECRET_KEY=minioadmin \
	  PDF_SIGNER_NAME="Diah Arimurti" PDF_BANK_ACCOUNT_NO=1234567890 \
	  CORETAX_SELLER_TIN=0987654321098765 CORETAX_SELLER_IDTKU=0987654321098765000000; \
	cd $(API_DIR) && ./bin/api-examples -bootstrap >/dev/null && \
	PGCLIENTENCODING=UTF8 psql "$$DATABASE_URL" -q -v ON_ERROR_STOP=1 < db/seeds/01_master.sql >/dev/null && \
	{ ./bin/api-examples > bin/api-examples.log 2>&1 & pid=$$!; trap 'kill $$pid' EXIT; \
	  for _ in $$(seq 1 30); do curl -fsS http://localhost:8093/readyz >/dev/null 2>&1 && break; sleep 1; done; \
	  cd ../web && E2E_ADMIN_EMAIL=$$SUPERADMIN_EMAIL E2E_ADMIN_PASSWORD=$$pw \
	    E2E_API_URL=http://localhost:8093/api/v1 bun e2e/examples.ts; }

lint: ## Lint api and web
	cd $(API_DIR) && go vet ./...
	@if command -v golangci-lint >/dev/null 2>&1; then cd $(API_DIR) && golangci-lint run; else echo "golangci-lint not installed, skipping"; fi
	cd $(WEB_DIR) && bun run lint

# Applies every fixable lint and format change.
lint-fix: ## Auto-fix lint and format issues
	cd $(API_DIR) && gofmt -w -s .
	@if command -v golangci-lint >/dev/null 2>&1; then cd $(API_DIR) && golangci-lint run --fix; else echo "golangci-lint not installed, skipping --fix"; fi
	cd $(WEB_DIR) && bun run lint:fix

fmt: ## Format api and web
	cd $(API_DIR) && gofmt -w -s .
	cd $(WEB_DIR) && bun run format

types: ## TypeScript typecheck (FE)
	cd $(WEB_DIR) && bun run typecheck

# CI reruns this and fails on diff.
gen-types: ## Generate web API types from Go DTOs
	cd $(API_DIR) && go run ./cmd/gentypes -out ../web/src/types/generated.ts

rfq-fixtures: ## Regenerate the RFQ upload .xlsx test fixtures
	cd $(API_DIR) && go run ./scripts/rfqfixtures -out internal/quotations/testdata

# uv tool keeps the repo Python-free.
hooks-install: ## Install git pre-commit hooks via uv
	@command -v uv >/dev/null 2>&1 || { echo "missing: uv (https://docs.astral.sh/uv/)"; exit 1; }
	@command -v pre-commit >/dev/null 2>&1 || uv tool install pre-commit==4.7.0
	pre-commit install

hooks-run: ## Run all hooks on every file
	@command -v pre-commit >/dev/null 2>&1 || { echo "run: make hooks-install"; exit 1; }
	pre-commit run --all-files

# Container images.
images: image-api image-web ## Build api and web images

image-api: ## Build API image
	podman build -t internalgns-api:local $(API_DIR)

image-web: ## Build FE image
	podman build \
	  --build-arg VITE_API_URL=$${VITE_API_URL:-/api/v1} \
	  -t internalgns-web:local $(WEB_DIR)

# Storage maintenance.
orphan-blobs-dry: ## List unreferenced MinIO keys (read-only)
	cd $(API_DIR) && go run ./cmd/orphan-blobs --dry-run

orphan-blobs-purge: ## Delete unreferenced MinIO keys over 60 min
	cd $(API_DIR) && go run ./cmd/orphan-blobs --dry-run=false

# Host-side backups, see docs/backup_restore.md.
backup: ## Dump Postgres and copy MinIO into BACKUP_ROOT
	scripts/backup.sh

restore: ## Restore SNAPSHOT= into new DB=
	@test -n "$(SNAPSHOT)" -a -n "$(DB)" || { echo "usage: make restore SNAPSHOT=<dir> DB=<new_db> [BUCKET=<bucket>]"; exit 1; }
	scripts/restore.sh "$(SNAPSHOT)" "$(DB)" $(BUCKET)

# Cleanup.
clean: ## Remove build artifacts
	rm -rf $(API_DIR)/bin
	rm -rf $(WEB_DIR)/dist
	rm -rf $(WEB_DIR)/node_modules/.vite
