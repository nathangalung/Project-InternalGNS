package dashboard_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/dashboard"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Open bills group by who owes.
func TestRepo_Bills(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, err := tx.Exec(ctx, `UPDATE invoices SET status = 'cancelled' WHERE status IN ('sent', 'overdue')`)
	require.NoError(t, err)
	repo := dashboard.NewRepo(tx, testutil.Store(t))
	empty, err := repo.Bills(ctx, true)
	require.NoError(t, err)
	assert.Empty(t, empty.Receivables)

	for _, bill := range []struct {
		no, due string
		total   int
	}{{"OLD-1", "CURRENT_DATE - 9", 500}, {"OLD-2", "CURRENT_DATE + 30", 300}, {"OLD-3", "CURRENT_DATE + 31", 200}} {
		_, err := tx.Exec(ctx, `
			INSERT INTO invoices (invoice_no, company_client_id, buyer_name, invoice_date, due_date, status, dpp, ppn_amount, total, ppn_enabled, created_by, updated_by)
			VALUES ($1, 1, 'Uji Klien', CURRENT_DATE - 40, `+bill.due+`, 'sent', 0, 0, $2, FALSE, 1, 1)`, bill.no, bill.total)
		require.NoError(t, err)
	}
	_, err = tx.Exec(ctx, `INSERT INTO purchases (purchase_no, vendor_id, purchase_date, shipping_cost, status, created_by, updated_by)
		SELECT 'PB-UJI-' || n, 1, CURRENT_DATE - 35 + n * 10, 50, 'ordered', 1, 1 FROM generate_series(0, 1) n`)
	require.NoError(t, err)

	got, err := repo.Bills(ctx, true)
	require.NoError(t, err)
	require.Len(t, got.Receivables, 1)
	r := got.Receivables[0]
	assert.Equal(t, [3]int64{1, 3, 9}, [3]int64{r.ID, r.Count, r.DaysLate})
	assert.True(t, mustDecimal(t, r.Amount).Equal(decimal.NewFromInt(1000)), r.Amount)
	assert.True(t, mustDecimal(t, r.LateAmount).Equal(decimal.NewFromInt(500)), r.LateAmount)
	assert.InDelta(t, 100, r.SharePct, 0)
	assert.True(t, mustDecimal(t, got.Outlook.Receivable).Equal(decimal.NewFromInt(800)), "day 31 waits: %s", got.Outlook.Receivable)
	due := mustDecimal(t, got.Outlook.Payable).Sub(mustDecimal(t, empty.Outlook.Payable))
	assert.True(t, due.Equal(decimal.NewFromInt(100)), due.String())
	assert.True(t, scalar(t, ctx, tx, `SELECT SUM(due)::text FROM v_payables WHERE vendor_id = 1 AND due > 0`).
		Equal(mustDecimal(t, got.Payables[0].Amount)))

	input, err := repo.Bills(ctx, false)
	require.NoError(t, err)
	assert.Len(t, input.Receivables, 1)
	assert.Nil(t, input.Payables)
	assert.Nil(t, input.Outlook)
}

// Finance input sees no payables.
func TestHandler_Bills_ByRole(t *testing.T) {
	pool := testutil.Pool(t)
	for role, head := range map[string]bool{"superadmin": true, "finance": true, "finance_input": false} {
		t.Run(role, func(t *testing.T) {
			rec := httptest.NewRecorder()
			roleRouter(t, pool, role).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/dashboard/bills", nil))
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			assert.True(t, containsKey(t, rec.Body.Bytes(), "receivables"))
			assert.Equal(t, head, containsKey(t, rec.Body.Bytes(), "outlook"))
		})
	}
	for _, role := range []string{"operational", "operational_input"} {
		rec := httptest.NewRecorder()
		roleRouter(t, pool, role).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/dashboard/bills", nil))
		assert.Equal(t, http.StatusForbidden, rec.Code, role)
	}
}

// Silent clients and unsold products.
func TestRepo_Findings(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := dashboard.NewRepo(tx, testutil.Store(t))
	line := testutil.POLine{Name: "Uji Baut", Qty: "1", Price: "5000", Cost: "4000"}
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET po_date = CURRENT_DATE - 400`)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE quotations SET created_at = CURRENT_DATE - 400`)
	require.NoError(t, err)

	stopped := func() []dashboard.FindingRecord {
		out, err := repo.Findings(ctx)
		require.NoError(t, err)
		return out.ClientsStopped
	}
	first := soldOn(t, ctx, tx, day(-365), "DELIVERED", line)
	assert.Empty(t, stopped(), "a single order is no habit")
	second := soldOn(t, ctx, tx, day(-61), "DELIVERED", line)
	require.Len(t, stopped(), 1)
	assert.Equal(t, [3]int64{1, 2, 1}, [3]int64{stopped()[0].ID, stopped()[0].Count, stopped()[0].Total})
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET po_date = CURRENT_DATE - 60 WHERE id = $1`, second)
	require.NoError(t, err)
	assert.Empty(t, stopped(), "60 days is still active")
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET po_date = CURRENT_DATE - 61, status = 'CANCELLED' WHERE id = $1`, second)
	require.NoError(t, err)
	assert.Empty(t, stopped(), "a cancelled order does not count")

	var item int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT offered_item_id FROM purchase_order_items WHERE po_id = $1 AND item_type = 'product'`, first).Scan(&item))
	_, err = tx.Exec(ctx, `UPDATE quotations SET created_at = CURRENT_DATE - 1 WHERE id IN (
		SELECT quotation_id FROM quotation_items WHERE offered_item_id = $1)`, item)
	require.NoError(t, err)
	third := insertQuotation(ctx, t, tx, "SQ-TEMUAN", "rejected")
	_, err = tx.Exec(ctx, `
		INSERT INTO quotation_items (quotation_id, line_number, item_type, offered_item_id, requested_name, qty, unit_id,
		                             selling_price, cost_price, created_by, updated_by)
		SELECT $1, 1, 'product', offered_item_id, 'Uji Baut', 1, unit_id, 8000, 2000, 1, 1
		FROM purchase_order_items WHERE po_id = $2 AND item_type = 'product'`, third, first)
	require.NoError(t, err)
	out, err := repo.Findings(ctx)
	require.NoError(t, err)
	assert.Empty(t, out.ProductsNeverOrdered, "it was ordered once")
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET status = 'CANCELLED' WHERE id = $1`, first)
	require.NoError(t, err)
	out, err = repo.Findings(ctx)
	require.NoError(t, err)
	require.Len(t, out.ProductsNeverOrdered, 1)
	assert.Equal(t, [2]int64{item, 3}, [2]int64{out.ProductsNeverOrdered[0].ID, out.ProductsNeverOrdered[0].Count})
}

func TestHandler_FindingsAndBills_Failures(t *testing.T) {
	for _, path := range []string{"/dashboard/findings", "/dashboard/bills"} {
		rec := httptest.NewRecorder()
		roleRouter(t, testutil.FakeExec{}, "superadmin").ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		assert.Equal(t, http.StatusInternalServerError, rec.Code, path)
	}
	rec := httptest.NewRecorder()
	roleRouter(t, testutil.Pool(t), "operational").ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/dashboard/findings", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	assert.True(t, json.Valid(rec.Body.Bytes()))
}
