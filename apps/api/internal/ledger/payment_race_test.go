package ledger_test

import (
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// meanwhile runs second while first is uncommitted.
func meanwhile(t *testing.T, pool *pgxpool.Pool, first func(pgx.Tx), second func() error) error {
	t.Helper()
	ctx := t.Context()
	held, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = held.Rollback(context.WithoutCancel(ctx)) }()
	var pid int32
	require.NoError(t, held.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&pid))
	first(held)

	done := make(chan error, 1)
	go func() { done <- second() }()
	require.Eventually(t, func() bool {
		var waiting bool
		_ = pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
		return waiting
	}, 5*time.Second, 10*time.Millisecond, "the later write waits")
	require.NoError(t, held.Commit(ctx))
	select {
	case err := <-done:
		return err
	case <-time.After(10 * time.Second):
		t.Fatal("the later write never finished")
		return nil
	}
}

// Money moved at once counts once.
func TestPayments_AtOnce(t *testing.T) {
	pool := testutil.Pool(t)
	clean := testutil.NewCleaner(t)
	type write struct {
		sql string
		// Nil writes read no version
		args []any
	}
	pay := func(amount string) write { return write{payInvoice, []any{day(0), amount, "0", nil}} }
	refund := func(amount string) write {
		return write{`SELECT fn_invoice_refund($1, $2, NULL, $3::date, $4::numeric, NULL, NULL, 1)`, []any{day(0), amount}}
	}
	vendor := func(direction, amount string) write { return write{payPurchase, []any{day(0), direction, amount}} }
	settle := write{sql: `SELECT fn_change_invoice_status($1, 'paid', 1, NULL, NULL)`}
	undoFirst := write{sql: `SELECT fn_cash_delete(
		(SELECT min(id) FROM cash_entries WHERE $1 IN (invoice_id, purchase_id)), 1)`}
	cancelInvoice := write{sql: `UPDATE invoices SET status = 'cancelled' WHERE id = $1`}
	cancelPurchase := write{sql: `UPDATE purchases SET status = 'cancelled', cancel_reason = 'Uji' WHERE id = $1`}

	for _, tc := range []struct {
		name                string
		table               string
		before              []write
		first, second       write
		refused             string
		cash, status, moves string
	}{
		{"2 users pay the same invoice", "invoice", nil, pay("600000"), pay("500000"), "P0010 ", "600000.00", "sent", ""},
		{"a paid move takes what the payment left", "invoice", nil, pay("400000"), settle, "", "1110000.00", "paid", "paid"},
		{"a payment is undone as the rest arrives", "invoice", []write{pay("110000")}, pay("1000000"), undoFirst,
			"", "1000000.00", "sent", "paid,sent"},
		{"2 users refund the same client", "invoice", []write{pay("1110000"), cancelInvoice}, refund("600000"), refund("400000"),
			"P0010 ", "510000.00", "cancelled", "paid"},
		{"a payment is undone as it is refunded", "invoice", []write{pay("1110000"), cancelInvoice}, refund("1000000"), undoFirst,
			"P0013 ", "110000.00", "cancelled", "paid"},
		{"2 users pay the same purchase", "purchase", nil, vendor("out", "300000"), vendor("out", "200000"),
			"P0010 ", "-300000.00", "ordered", ""},
		{"a vendor payment is undone as it is refunded", "purchase", []write{vendor("out", "500000"), cancelPurchase},
			vendor("in", "500000"), undoFirst, "P0013 ", "0.00", "cancelled", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := t.Context()
			var id int64
			send := func(exec db.Executor, w write, read int32) error {
				args := []any{id}
				if w.args != nil {
					args = append([]any{id, read}, w.args...)
				}
				_, err := exec.Exec(ctx, w.sql, args...)
				return err
			}
			require.NoError(t, pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
				if tc.table == "purchase" {
					id = purchaseFixture(t, ctx, tx, "ordered")
				} else {
					id = invoiceFixture(t, ctx, tx)
				}
				for _, w := range tc.before {
					require.NoError(t, send(tx, w, version(t, ctx, tx, tc.table+"s", id)))
				}
				return nil
			}))
			track(t, pool, clean, tc.table, id)

			// Both users opened the same version.
			read := version(t, ctx, pool, tc.table+"s", id)
			err := meanwhile(t, pool, func(tx pgx.Tx) { require.NoError(t, send(tx, tc.first, read)) },
				func() error { return send(pool, tc.second, read) })
			assert.Equal(t, tc.refused, problem(err))

			var cash, status, moves string
			require.NoError(t, pool.QueryRow(ctx, fmt.Sprintf(`
				SELECT (SELECT SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END) FROM cash_entries WHERE %[1]s_id = d.id)::text,
				       d.status, COALESCE((SELECT string_agg(h.to_status, ',' ORDER BY h.id) FROM %[1]s_status_history h WHERE h.%[1]s_id = d.id), '')
				FROM %[1]ss d WHERE d.id = $1`, tc.table), id).Scan(&cash, &status, &moves))
			assert.Equal(t, []string{tc.cash, tc.status, tc.moves}, []string{cash, status, moves})
		})
	}
}

// track removes a committed fixture afterwards.
func track(t *testing.T, pool *pgxpool.Pool, clean *testutil.Cleaner, table string, id int64) {
	t.Helper()
	ctx := t.Context()
	query := `SELECT 0::bigint, array_agg(item_id) FROM purchase_lines WHERE purchase_id = $1`
	if table == "invoice" {
		query = `SELECT i.quotation_id, array_agg(q.offered_item_id) FROM invoices i
			JOIN quotation_items q ON q.quotation_id = i.quotation_id AND q.offered_item_id IS NOT NULL
			WHERE i.id = $1 GROUP BY i.id`
	}
	var quotation int64
	var items []int64
	require.NoError(t, pool.QueryRow(ctx, query, id).Scan(&quotation, &items))
	clean.Quotation(quotation)
	for _, item := range items {
		clean.Item(item)
	}
}

// An old bill is stored once.
func TestOpeningInvoice_AtOnce(t *testing.T) {
	pool := testutil.Pool(t)
	clean := testutil.NewCleaner(t)
	ctx := t.Context()
	var client int64
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO company_client (number, name, country_code, created_by, updated_by)
		VALUES (fn_next_client_number(), 'PT Uji Serentak', 'IDN', 1, 1) RETURNING id`).Scan(&client))
	clean.Client(client)
	create := func(exec db.Executor) error {
		_, err := exec.Exec(ctx, `SELECT fn_opening_invoice_create($1, 'INV-UJI-SERENTAK', CURRENT_DATE, NULL, 1000, 1)`, client)
		return err
	}
	err := meanwhile(t, pool, func(tx pgx.Tx) { require.NoError(t, create(tx)) }, func() error { return create(pool) })
	require.Error(t, err)
	assert.Equal(t, http.StatusConflict, httperr.FromDBErr(err).Status)
	var bills int
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM v_receivables WHERE client_name = 'PT Uji Serentak'`).Scan(&bills))
	assert.Equal(t, 1, bills)
}
