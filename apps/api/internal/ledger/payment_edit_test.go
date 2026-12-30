package ledger_test

import (
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/ledger"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// A paid move waits, then takes only the rest.
func TestRegression_PaidMoveRacesPayment(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	c := testutil.NewCleaner(t)
	var id, quotation int64
	require.NoError(t, pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		id = invoiceFixture(t, ctx, tx)
		return tx.QueryRow(ctx, `SELECT quotation_id FROM invoices WHERE id = $1`, id).Scan(&quotation)
	}))
	c.Quotation(quotation)
	rows, err := pool.Query(ctx, `SELECT DISTINCT offered_item_id FROM quotation_items
		WHERE quotation_id = $1 AND offered_item_id IS NOT NULL`, quotation)
	require.NoError(t, err)
	items, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	require.NoError(t, err)
	for _, item := range items {
		c.Item(item)
	}

	held, err := pool.Begin(ctx)
	require.NoError(t, err)
	t.Cleanup(func() { _ = held.Rollback(ctx) })
	var pid int32
	require.NoError(t, held.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&pid))
	_, err = held.Exec(ctx, payInvoice, id, version(t, ctx, held, "invoices", id), day(0), "400000", "0", nil)
	require.NoError(t, err)

	done := make(chan error, 1)
	go func() {
		_, err := pool.Exec(ctx, `SELECT fn_change_invoice_status($1, 'paid', 1, NULL, NULL)`, id)
		done <- err
	}()
	require.Eventually(t, func() bool {
		var waiting bool
		_ = pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
		return waiting
	}, 5*time.Second, 10*time.Millisecond, "the paid move waits on the invoice")
	require.NoError(t, held.Commit(ctx))
	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(10 * time.Second):
		t.Fatal("the paid move never finished")
	}
	status, due, _ := invoiceState(t, ctx, pool, id)
	assert.Equal(t, "paid", status)
	assert.Equal(t, "0.00", due, "the bill is recorded once")
}

// The slip arrives after the money.
func TestHandler_PaymentSlip(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	id := invoiceFixture(t, ctx, tx)
	srv := server(t, tx, roles.FinanceInput, proofStore{stored: true})
	pay := func(amount, pph string) {
		code, _ := call(t, srv, http.MethodPost, fmt.Sprintf("/receivables/%d/payments", id),
			ledger.InvoicePaymentInput{EntryDate: day(0), Amount: amount, PphAmount: pph,
				PaymentProofKey: p(fmt.Sprintf("invoices/%d/payment/a.pdf", id))},
			p(version(t, ctx, tx, "invoices", id)), nil)
		require.Equal(t, http.StatusNoContent, code)
	}
	list := func() (out []ledger.Payment) {
		require.Equal(t, 200, first(call(t, srv, http.MethodGet, fmt.Sprintf("/receivables/%d/payments", id), nil, nil, &out)))
		return out
	}
	pay("1090000", "0")
	pay("0", "20000")
	rows := list()
	require.Len(t, rows, 2)
	status, _, _ := invoiceState(t, ctx, tx, id)
	assert.Equal(t, "paid", status, "PPh alone settles the rest")

	set := func(invoice int64, row ledger.Payment, ifMatch int32, no *string) int {
		return first(call(t, srv, http.MethodPut, fmt.Sprintf("/receivables/%d/payments/%d/slip", invoice, row.ID),
			ledger.PaymentSlipInput{PphDocNo: no}, &ifMatch, nil))
	}
	cash, pph := rows[0], rows[1]
	assert.Equal(t, 422, set(id, cash, cash.RowVersion, p("BP-1")), "no PPh, no slip")
	assert.Equal(t, 409, set(id, pph, pph.RowVersion+1, p("BP-1")))
	assert.Equal(t, 404, set(id+1, pph, pph.RowVersion, p("BP-1")), "another invoice's payment")
	assert.Equal(t, 204, set(id, pph, pph.RowVersion, p(" BP-1 ")))
	pph = list()[1]
	require.NotNil(t, pph.PphDocNo)
	assert.Equal(t, "BP-1", *pph.PphDocNo)
	assert.Equal(t, 204, set(id, pph, pph.RowVersion, p("BP-1")), "a retry changes nothing")
	assert.Equal(t, pph.RowVersion, list()[1].RowVersion)

	var logged string
	require.NoError(t, tx.QueryRow(ctx, `SELECT string_agg(after->>'pphDocNo', ',') FROM cash_entry_history
		WHERE entry_id = $1 AND action = 'update'`, pph.ID).Scan(&logged))
	assert.Equal(t, "BP-1", logged)
}

// notaEdits tries what buyers may still change.
func notaEdits(t testing.TB, ctx context.Context, tx pgx.Tx) map[string]string {
	id := notaFixture(t, ctx, tx, "ordered")
	var vendor, other int64
	var lines string
	require.NoError(t, tx.QueryRow(ctx, `
		SELECT p.vendor_id, jsonb_agg(jsonb_build_object('itemId', l.item_id, 'unitId', l.unit_id,
		       'qty', l.qty, 'unitPrice', l.unit_price))::text
		FROM purchases p JOIN purchase_lines l ON l.purchase_id = p.id WHERE p.id = $1 GROUP BY p.id`, id).
		Scan(&vendor, &lines))
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO vendors (name, phone, created_by, updated_by)
		VALUES ('Vendor ' || clock_timestamp(), '081234567890', 1, 1) RETURNING id`).Scan(&other))
	save := func(vendor int64, ppn string) string {
		var got string
		savepoint(t, ctx, tx, func(sp pgx.Tx) {
			_, err := sp.Exec(ctx, `SELECT fn_purchase_save($1, $2, 1, $3, CURRENT_DATE, NULL, 0, NULL, $4::jsonb, NULL, $5::numeric)`,
				id, version(t, ctx, sp, "purchases", id), vendor, lines, ppn)
			got = problem(err)
		})
		return got
	}
	out := map[string]string{"open": save(other, "1000")}
	savepoint(t, ctx, tx, func(sp pgx.Tx) {
		_, err := sp.Exec(ctx, payPurchase, id, version(t, ctx, sp, "purchases", id), day(0), "out", "1000")
		require.NoError(t, err)
		out["paid, ppn"], out["paid, vendor"] = save(vendor, "1000"), save(other, "0")
	})
	_, err := tx.Exec(ctx, `UPDATE purchases SET ppn_amount = 55000, faktur_no = '010', faktur_date = CURRENT_DATE WHERE id = $1`, id)
	require.NoError(t, err)
	out["faktur, same"], out["faktur, ppn"], out["faktur, vendor"] = save(vendor, "55000"), save(vendor, "1"), save(other, "55000")
	return out
}

// Filed tax and paid money keep their nota.
func TestPurchaseSave_KeepsFiledFigures(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	assert.Equal(t, map[string]string{
		"open": "", "paid, ppn": "", "paid, vendor": "P0014 vendorId",
		"faktur, same": "", "faktur, ppn": "P0014 ppnAmount", "faktur, vendor": "P0014 vendorId",
	}, notaEdits(t, ctx, tx))
}
