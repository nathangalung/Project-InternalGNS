package dashboard_test

import (
	"context"
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/dashboard"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

var invSeq atomic.Int64

// bill files an invoice.
func bill(t *testing.T, ctx context.Context, tx pgx.Tx, quotation int64, po *int64, on, status, dpp, ship string) {
	t.Helper()
	no := fmt.Sprintf("INV-LABA-%d-%d", time.Now().UnixNano(), invSeq.Add(1))
	var id int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO invoices (invoice_no, quotation_id, po_id, company_client_id, buyer_name,
		                      invoice_date, due_date, subtotal, dpp, other_tax_base,
		                      ppn_amount, total, status, created_by, updated_by)
		VALUES ($1, $2, $3, 1, 'PT Uji', $4::date, $4::date + 30, $5::numeric, $5::numeric, 0,
		        0, $5::numeric, $6, 1, 1)
		RETURNING id`, no, quotation, po, on, dpp, status).Scan(&id))
	_, err := tx.Exec(ctx, `
		INSERT INTO invoice_items (invoice_id, line_type, item_name, qty, unit_price, dpp, created_by)
		VALUES ($1, 'product', 'Barang Uji', 1, $2::numeric - $3::numeric, $2::numeric - $3::numeric, 1)`,
		id, dpp, ship)
	require.NoError(t, err)
	if ship != "0" {
		_, err = tx.Exec(ctx, `
			INSERT INTO invoice_items (invoice_id, line_type, item_name, qty, unit_price, dpp, created_by)
			VALUES ($1, 'shipping', 'Pengiriman', 1, $2::numeric, $2::numeric, 1)`, id, ship)
		require.NoError(t, err)
	}
}

// soldPO accepts and sets status.
func soldPO(t *testing.T, ctx context.Context, tx pgx.Tx, status string, lines []testutil.POLine) (int64, int64, []int64) {
	t.Helper()
	po, ids := testutil.AcceptedPO(t, ctx, tx, lines, "")
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET status = $2 WHERE id = $1`, po, status)
	require.NoError(t, err)
	var q int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT quotation_id FROM purchase_orders WHERE id = $1`, po).Scan(&q))
	return q, po, ids
}

// bought records a received line.
func bought(t *testing.T, ctx context.Context, tx pgx.Tx, line int64, qty, price, share string) {
	t.Helper()
	var item int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT offered_item_id FROM purchase_order_items WHERE id = $1`, line).Scan(&item))
	testutil.RecordPurchase(t, ctx, tx, "received", []testutil.PurchaseLine{{
		ItemID: item, Qty: qty, Price: price, ShippingShare: share, PoItemID: line, PoQty: qty,
	}})
}

// unPOed sells without a PO.
func unPOed(t *testing.T, ctx context.Context, tx pgx.Tx, cost string) int64 {
	t.Helper()
	var q int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO quotations (quotation_no, company_client_id, company_client_name,
		                        discount_pct, product_total, total, total_discount, created_by, updated_by)
		VALUES ($1, 1, 'PT Uji', 0, 0, 0, 0, 1, 1) RETURNING id`,
		fmt.Sprintf("SQ-LABA-%d", invSeq.Add(1))).Scan(&q))
	_, err := tx.Exec(ctx, `
		INSERT INTO quotation_items (quotation_id, line_number, item_type, requested_name, qty, unit_id,
		                             selling_price, cost_price, discount_pct, created_by)
		VALUES ($1, 1, 'product', 'Lama Tanpa PO', 1, 19, 1, $2::numeric, 0, 1)`, q, cost)
	require.NoError(t, err)
	return q
}

// seriesCase is a window read.
type seriesCase struct {
	metric, from, to, interval string
	want                       map[string]string
}

// costFixture spans 2034 only.
func costFixture(t *testing.T, ctx context.Context, tx pgx.Tx) {
	t.Helper()
	// March: actual replaces the plan.
	q, po, l := soldPO(t, ctx, tx, "DELIVERED", []testutil.POLine{
		{Name: "Dasbor Barang Aktual", Qty: "10", Price: "10000", Cost: "5000"},
	})
	bought(t, ctx, tx, l[0], "10", "4800", "200")
	bill(t, ctx, tx, q, &po, "2034-03-10", "paid", "100000", "0")

	// March: in-house Jasa costs nothing.
	q, po, l = soldPO(t, ctx, tx, "DELIVERED", []testutil.POLine{
		{Name: "Dasbor Barang Jasa", Qty: "2", Price: "50000", Cost: "30000"},
		{Name: "Dasbor Jasa Sendiri", Kind: "service", Qty: "1", Price: "20000", Cost: "8000"},
	})
	bought(t, ctx, tx, l[0], "2", "29000", "1000")
	bill(t, ctx, tx, q, &po, "2034-03-12", "paid", "120000", "0")

	// No PO: plan, first invoice.
	q = unPOed(t, ctx, tx, "7000")
	bill(t, ctx, tx, q, nil, "2034-03-20", "paid", "9000", "0")
	bill(t, ctx, tx, q, nil, "2034-04-02", "paid", "1000", "0")

	// May: paid counts in both.
	q, po, _ = soldPO(t, ctx, tx, "DELIVERED", []testutil.POLine{
		{Name: "Dasbor Lunas Mei", Qty: "1", Price: "40000", Cost: "10000"},
	})
	bill(t, ctx, tx, q, &po, "2034-05-08", "paid", "40000", "0")

	// May: delivered unpaid, delivered only.
	q, po, _ = soldPO(t, ctx, tx, "DELIVERED", []testutil.POLine{
		{Name: "Dasbor Terkirim Mei", Qty: "1", Price: "100000", Cost: "50000"},
	})
	bill(t, ctx, tx, q, &po, "2034-05-05", "sent", "100000", "0")
	q, po, _ = soldPO(t, ctx, tx, "DELIVERED", []testutil.POLine{
		{Name: "Dasbor Draf Mei", Qty: "1", Price: "25000", Cost: "5000"},
	})
	bill(t, ctx, tx, q, &po, "2034-05-06", "draft", "30000", "5000")

	// May: never counted.
	q, po, _ = soldPO(t, ctx, tx, "ON_PROGRESS", []testutil.POLine{
		{Name: "Dasbor Belum Terkirim", Qty: "1", Price: "70000", Cost: "1000"},
	})
	bill(t, ctx, tx, q, &po, "2034-05-07", "sent", "70000", "0")
	q, po, _ = soldPO(t, ctx, tx, "DELIVERED", []testutil.POLine{
		{Name: "Dasbor Batal", Qty: "1", Price: "60000", Cost: "1000"},
	})
	bill(t, ctx, tx, q, &po, "2034-05-09", "cancelled", "60000", "0")
}

var costSeries = []seriesCase{
	// 100000-48200, 120000-59000, 9000-7000.
	{"profit", "2034-03-01", "2034-04-01", "month", map[string]string{"2034-03": "114800"}},
	{"expenses", "2034-03-01", "2034-04-01", "month", map[string]string{"2034-03": "114200"}},
	{"profit_delivered", "2034-03-01", "2034-05-01", "month", map[string]string{"2034-03": "114800", "2034-04": "1000"}},
	// 40000-10000, plus 50000 and 20000.
	{"profit", "2034-05-01", "2034-06-01", "month", map[string]string{"2034-05": "30000"}},
	{"profit_delivered", "2034-05-01", "2034-06-01", "month", map[string]string{"2034-05": "100000"}},
	{"profit_delivered", "2034-05-05", "2034-05-07", "day", map[string]string{"2034-05-05": "50000", "2034-05-06": "20000"}},
}

// readSeries runs every window.
func readSeries(ctx context.Context, repo *dashboard.Repo) (string, error) {
	for _, c := range costSeries {
		from, _ := time.Parse(time.DateOnly, c.from)
		to, _ := time.Parse(time.DateOnly, c.to)
		points, err := repo.Timeseries(ctx, c.metric, from, to, c.interval)
		if err != nil {
			return "", err
		}
		got := map[string]string{}
		for _, p := range points {
			got[p.Month] = p.Value
		}
		if len(got) != len(c.want) {
			return fmt.Sprintf("%s %s: %v, want %v", c.metric, c.from, got, c.want), nil
		}
		for k, v := range c.want {
			if g, ok := got[k]; !ok || !decimal.RequireFromString(g).Equal(decimal.RequireFromString(v)) {
				return fmt.Sprintf("%s %s %s: %s, want %s", c.metric, c.from, k, g, v), nil
			}
		}
	}
	return "", nil
}

// Profit series read cost.
func TestRepo_Timeseries_CostToDate(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	costFixture(t, ctx, tx)
	miss, err := readSeries(ctx, dashboard.NewRepo(tx, testutil.Store(t)))
	require.NoError(t, err)
	assert.Empty(t, miss)
}

// Totals share the cost source.
func TestRepo_Totals_CostToDate(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	costFixture(t, ctx, tx)
	from := time.Date(2034, 3, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2034, 4, 1, 0, 0, 0, 0, time.UTC)
	s, err := dashboard.NewRepo(tx, testutil.Store(t)).Totals(ctx, &from, &to)
	require.NoError(t, err)
	assert.Equal(t, "229000", decimal.RequireFromString(s.TotalRevenue).String())
	assert.Equal(t, "114200", decimal.RequireFromString(s.TotalExpenses).String())
	assert.Equal(t, "114800", decimal.RequireFromString(s.TotalProfit).String())
}

// Each broken series rule fails.
func TestMutation_ProfitByPeriod(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	costFixture(t, ctx, tx)
	caught := func(ctx context.Context, sp pgx.Tx) bool {
		miss, err := readSeries(ctx, dashboard.NewRepo(sp, testutil.Store(t)))
		require.NoError(t, err)
		return miss != ""
	}
	testutil.KillMutants(t, ctx, tx, "fn_profit_by_period.sql", []testutil.Mutant{
		{"delivered ignored", "OR (p_with_delivered", "OR (FALSE"},
		{"delivered always", "OR (p_with_delivered", "OR (TRUE"},
		{"undelivered PO counted", "AND dp.status = 'DELIVERED'", ""},
		{"cancelled counted", "i.status IN ('draft', 'sent', 'overdue')", "i.status <> 'paid'"},
		{"draft left out", "i.status IN ('draft', 'sent', 'overdue')", "i.status IN ('sent', 'overdue')"},
		{"shipping is profit", "i.dpp - COALESCE(sh.dpp, 0)", "i.dpp"},
		{"cost at the last invoice", "MIN(inv.invoice_date)", "MAX(inv.invoice_date)"},
		{"days bucket by month", "WHEN 'day' THEN 'YYYY-MM-DD'", "WHEN 'day' THEN 'YYYY-MM'"},
	}, caught)
	testutil.KillMutants(t, ctx, tx, "fn_quotation_cost.sql", []testutil.Mutant{
		{"cost at plan", "SUM(pp.cost)", "SUM(pp.estimated_cost)"},
		{"no plan without a PO", "COALESCE(SUM(qi.qty * qi.cost_price)", "COALESCE(0 * SUM(qi.qty * qi.cost_price)"},
	}, caught)
}
