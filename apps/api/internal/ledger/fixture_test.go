package ledger_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/ledger"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const seedUser int64 = 1

// day counts from today in WIB.
func day(n int) string { return tz.Now().AddDate(0, 0, n).Format(time.DateOnly) }

// invoiceFixture is a bill of 1.110.000, due 10 days ago.
func invoiceFixture(t testing.TB, ctx context.Context, exec db.Executor) int64 {
	t.Helper()
	po, _ := testutil.AcceptedPO(t, ctx, exec, []testutil.POLine{
		{Name: fmt.Sprintf("Tagihan %d", time.Now().UnixNano()), Qty: "1", Price: "1000000", Cost: "700000"},
	}, "")
	var id int64
	require.NoError(t, exec.QueryRow(ctx, `
		INSERT INTO invoices (invoice_no, quotation_id, po_id, company_client_id, buyer_name, invoice_date, due_date,
		                      total, ppn_amount, status, created_by)
		SELECT 'INV-UJI-' || $1::bigint, quotation_id, id, company_client_id, 'PT Pembeli Uji', $2::date, $3::date,
		       1110000, 110000, 'sent', 1
		FROM purchase_orders WHERE id = $1::bigint RETURNING id`, po, day(-40), day(-10)).Scan(&id))
	return id
}

// purchaseFixture is a received nota of 500.000.
func purchaseFixture(t testing.TB, ctx context.Context, exec db.Executor, status string) int64 {
	t.Helper()
	var item int64
	require.NoError(t, exec.QueryRow(ctx, `
		INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
		VALUES ('Barang ' || clock_timestamp(), $1, 'goods', 1, 1) RETURNING id`, testutil.FixtureUnitID).Scan(&item))
	return testutil.RecordPurchase(t, ctx, exec, status, []testutil.PurchaseLine{{ItemID: item, Qty: "5", Price: "100000"}})
}

// version reads a row's version.
func version(t testing.TB, ctx context.Context, exec db.Executor, table string, id int64) int32 {
	t.Helper()
	var v int32
	require.NoError(t, exec.QueryRow(ctx, `SELECT row_version FROM `+table+` WHERE id = $1`, id).Scan(&v))
	return v
}

// problem names a refusal by code and column.
func problem(err error) string {
	if pg := (*pgconn.PgError)(nil); errors.As(err, &pg) {
		return pg.Code + " " + pg.ColumnName
	}
	if err != nil {
		return err.Error()
	}
	return ""
}

// proofStore answers every stat.
type proofStore struct {
	stored bool
	err    error
}

func (p proofStore) ObjectExists(context.Context, string, string) (bool, error) {
	return p.stored, p.err
}

// savepointed keeps the transaction after a refusal.
type savepointed struct{ pgx.Tx }

func (s savepointed) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	sp, err := s.Begin(ctx)
	if err != nil {
		return pgconn.CommandTag{}, err
	}
	tag, err := sp.Exec(ctx, sql, args...)
	if err != nil {
		_ = sp.Rollback(ctx)
		return tag, err
	}
	return tag, sp.Commit(ctx)
}

// savedRow ends its savepoint after the scan.
type savedRow struct {
	pgx.Row
	ctx context.Context
	sp  pgx.Tx
}

func (s savepointed) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	sp, err := s.Begin(ctx)
	if err != nil {
		return s.Tx.QueryRow(ctx, sql, args...)
	}
	return savedRow{sp.QueryRow(ctx, sql, args...), ctx, sp}
}

func (r savedRow) Scan(dest ...any) error {
	if err := r.Row.Scan(dest...); err != nil {
		_ = r.sp.Rollback(r.ctx)
		return err
	}
	return r.sp.Commit(r.ctx)
}

// server mounts the slice on a transaction.
func server(t testing.TB, tx pgx.Tx, role string, proofs deps.ObjectStore) *httptest.Server {
	t.Helper()
	d := deps.Deps{Pool: savepointed{tx}, Queries: testutil.Store(t), Objects: proofs}
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			next.ServeHTTP(w, req.WithContext(deps.WithUserRole(deps.WithUserID(req.Context(), seedUser), role)))
		})
	})
	mount(r, d)
	srv := httptest.NewServer(r)
	t.Cleanup(srv.Close)
	return srv
}

func mount(r chi.Router, d deps.Deps) {
	r.Mount("/bank-accounts", ledger.AccountRoutes(d))
	r.Mount("/receivables", ledger.ReceivableRoutes(d))
	r.Mount("/payables", ledger.PayableRoutes(d))
	r.Mount("/tax-recap", ledger.TaxRoutes(d))
}

// call sends JSON and reads the answer into out.
func call(t testing.TB, srv *httptest.Server, method, path string, body any, ifMatch *int32, out any) (int, httperr.Error) {
	t.Helper()
	headers := map[string]string{}
	if ifMatch != nil {
		headers["If-Match"] = fmt.Sprint(*ifMatch)
	}
	res := testutil.DoJSON(t, srv, method, path, body, headers)
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode >= 400 {
		var p httperr.Error
		require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
		return res.StatusCode, p
	}
	if out != nil {
		require.NoError(t, json.NewDecoder(res.Body).Decode(out))
	}
	return res.StatusCode, httperr.Error{}
}

// savepoint runs fn and undoes it.
func savepoint(t testing.TB, ctx context.Context, tx pgx.Tx, fn func(pgx.Tx)) {
	t.Helper()
	sp, err := tx.Begin(ctx)
	require.NoError(t, err)
	fn(sp)
	require.NoError(t, sp.Rollback(ctx))
}
