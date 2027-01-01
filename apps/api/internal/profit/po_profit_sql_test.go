package profit_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/profit"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// profitRow is an fn_po_profit result.
type profitRow struct {
	sales, ship, est, act, cost, estProfit, profit string
	margin                                         string // empty when none
	total, covered                                 int
	actual                                         bool
}

// profitCase builds a PO.
type profitCase struct {
	name  string
	build func(t *testing.T, ctx context.Context, tx pgx.Tx) int64
	want  profitRow
}

// itemOf reads line product.
func itemOf(t *testing.T, ctx context.Context, tx pgx.Tx, line int64) int64 {
	t.Helper()
	var id int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT offered_item_id FROM purchase_order_items WHERE id = $1`, line).Scan(&id))
	return id
}

// untrack marks a legacy PO.
func untrack(t *testing.T, ctx context.Context, tx pgx.Tx, po int64) {
	t.Helper()
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET purchase_tracked = FALSE WHERE id = $1`, po)
	require.NoError(t, err)
}

var goodsPair = []testutil.POLine{
	{Name: "Laba Barang Satu", Qty: "10", Price: "10000", Cost: "5000"},
	{Name: "Laba Barang Dua", Qty: "5", Price: "4000", Cost: "2000"},
}

var singleGoods = []testutil.POLine{{Name: "Laba Barang Tunggal", Qty: "10", Price: "10000", Cost: "5000"}}

var goodsAndService = []testutil.POLine{
	{Name: "Laba Barang Jasa", Qty: "2", Price: "50000", Cost: "30000"},
	{Name: "Laba Jasa Sendiri", Kind: "service", Qty: "1", Price: "20000", Cost: "8000"},
}

var onlyService = []testutil.POLine{{Name: "Laba Jasa Saja", Kind: "service", Qty: "1", Price: "20000", Cost: "8000"}}

// receive records a nota line.
func receive(t *testing.T, ctx context.Context, tx pgx.Tx, status string, line int64, qty, price, share, poQty string) {
	t.Helper()
	testutil.RecordPurchase(t, ctx, tx, status, []testutil.PurchaseLine{{
		ItemID: itemOf(t, ctx, tx, line), Qty: qty, Price: price, ShippingShare: share, PoItemID: line, PoQty: poQty,
	}})
}

// take moves stock to PO.
func take(t *testing.T, ctx context.Context, tx pgx.Tx, po, line int64, opening, value, taken string) {
	t.Helper()
	item := itemOf(t, ctx, tx, line)
	testutil.PostStock(t, ctx, tx, item, "opening", opening, &value, nil, nil)
	testutil.PostStock(t, ctx, tx, item, "take", "-"+taken, nil, &po, &line)
}

var profitCases = []profitCase{
	{
		name: "nothing recorded stays estimated at plan",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, _ := testutil.AcceptedPO(t, ctx, tx, goodsPair, "")
			return po
		},
		want: profitRow{"120000", "0", "60000", "0", "60000", "60000", "60000", "50.00", 2, 0, false},
	},
	{
		name: "a received line keeps plan on the other",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, lines := testutil.AcceptedPO(t, ctx, tx, goodsPair, "")
			receive(t, ctx, tx, "received", lines[0], "10", "4800", "200", "10")
			return po
		},
		want: profitRow{"120000", "0", "60000", "48200", "58200", "60000", "61800", "51.50", 2, 1, false},
	},
	{
		name: "every line covered by purchase and stock is actual",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, lines := testutil.AcceptedPO(t, ctx, tx, goodsPair, "")
			receive(t, ctx, tx, "received", lines[0], "10", "4800", "200", "10")
			take(t, ctx, tx, po, lines[1], "5", "7500", "5")
			return po
		},
		want: profitRow{"120000", "0", "60000", "55700", "55700", "60000", "64300", "53.58", 2, 2, true},
	},
	{
		name: "an ordered purchase covers nothing yet",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, lines := testutil.AcceptedPO(t, ctx, tx, singleGoods, "")
			receive(t, ctx, tx, "ordered", lines[0], "10", "4800", "0", "10")
			return po
		},
		want: profitRow{"100000", "0", "50000", "0", "50000", "50000", "50000", "50.00", 1, 0, false},
	},
	{
		name: "tracked PO needs no record for in-house service",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, lines := testutil.AcceptedPO(t, ctx, tx, goodsAndService, "")
			receive(t, ctx, tx, "received", lines[0], "2", "29000", "1000", "2")
			return po
		},
		want: profitRow{"120000", "0", "68000", "59000", "59000", "52000", "61000", "50.83", 1, 1, true},
	},
	{
		name: "untracked PO keeps the service plan in cost",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, lines := testutil.AcceptedPO(t, ctx, tx, goodsAndService, "")
			untrack(t, ctx, tx, po)
			receive(t, ctx, tx, "received", lines[0], "2", "29000", "1000", "2")
			return po
		},
		want: profitRow{"120000", "0", "68000", "59000", "67000", "52000", "53000", "44.17", 1, 1, true},
	},
	{
		name: "tracked PO with only service is actual",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, _ := testutil.AcceptedPO(t, ctx, tx, onlyService, "")
			return po
		},
		want: profitRow{"20000", "0", "8000", "0", "0", "12000", "20000", "100.00", 0, 0, true},
	},
	{
		name: "untracked PO with only service stays estimated",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, _ := testutil.AcceptedPO(t, ctx, tx, onlyService, "")
			untrack(t, ctx, tx, po)
			return po
		},
		want: profitRow{"20000", "0", "8000", "0", "8000", "12000", "12000", "60.00", 0, 0, false},
	},
	{
		name: "a quantity 0 line never blocks",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, lines := testutil.AcceptedPO(t, ctx, tx, goodsPair, "")
			_, err := tx.Exec(ctx, `UPDATE purchase_order_items SET qty = 0 WHERE id = $1`, lines[1])
			require.NoError(t, err)
			receive(t, ctx, tx, "received", lines[0], "10", "5000", "0", "10")
			return po
		},
		want: profitRow{"100000", "0", "50000", "50000", "50000", "50000", "50000", "50.00", 1, 1, true},
	},
	{
		name: "an unbilled delivery line does not count",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, lines := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
				{Name: "Laba Barang Kirim", Qty: "2", Price: "50000", Cost: "30000"},
				{Name: "Laba Ongkir Lain", Kind: "delivery", Qty: "1", Price: "10000", Cost: "7000"},
			}, "")
			receive(t, ctx, tx, "received", lines[0], "2", "30000", "0", "2")
			return po
		},
		want: profitRow{"100000", "0", "60000", "60000", "60000", "40000", "40000", "40.00", 1, 1, true},
	},
	{
		name: "a partial receipt keeps plan on the rest",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, lines := testutil.AcceptedPO(t, ctx, tx, singleGoods, "")
			receive(t, ctx, tx, "received", lines[0], "6", "4500", "300", "6")
			return po
		},
		want: profitRow{"100000", "0", "50000", "27300", "47300", "50000", "52700", "52.70", 1, 0, false},
	},
	{
		name: "a return lowers the take",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, lines := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
				{Name: "Laba Barang Kembali", Qty: "5", Price: "4000", Cost: "2000"},
			}, "")
			take(t, ctx, tx, po, lines[0], "5", "7500", "5")
			back := "3000"
			testutil.PostStock(t, ctx, tx, itemOf(t, ctx, tx, lines[0]), "return", "2", &back, &po, &lines[0])
			return po
		},
		want: profitRow{"20000", "0", "10000", "4500", "8500", "10000", "11500", "57.50", 1, 0, false},
	},
	{
		name: "an over received line is covered, never negative",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, lines := testutil.AcceptedPO(t, ctx, tx, singleGoods, "")
			receive(t, ctx, tx, "received", lines[0], "12", "5000", "0", "12")
			return po
		},
		want: profitRow{"100000", "0", "50000", "60000", "60000", "50000", "40000", "40.00", 1, 1, true},
	},
	{
		name: "a delivery only order earns nothing on shipping",
		build: func(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
			po, _ := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
				{Name: "Laba Kirim Saja", Kind: "delivery", Qty: "1", Price: "10000", Cost: "7000"},
			}, "25000")
			return po
		},
		want: profitRow{"10000", "25000", "7000", "0", "0", "3000", "10000", "100.00", 0, 0, true},
	},
}

// readProfit runs fn_po_profit for po.
func readProfit(ctx context.Context, q pgx.Tx, po int64) (profitRow, error) {
	var r profitRow
	var margin *string
	err := q.QueryRow(ctx, `SELECT sales_value::text, shipping_value::text, estimated_cost::text,
		actual_cost::text, cost::text, estimated_profit::text, profit::text, margin_pct::text,
		lines_total, lines_covered, is_actual FROM fn_po_profit($1)`, po).
		Scan(&r.sales, &r.ship, &r.est, &r.act, &r.cost, &r.estProfit, &r.profit, &margin,
			&r.total, &r.covered, &r.actual)
	if margin != nil {
		r.margin = *margin
	}
	return r, err
}

// sameRow compares money as decimals.
func sameRow(got, want profitRow) error {
	money := [][3]string{
		{"sales", got.sales, want.sales}, {"shipping", got.ship, want.ship},
		{"estimated cost", got.est, want.est}, {"actual cost", got.act, want.act},
		{"cost", got.cost, want.cost}, {"estimated profit", got.estProfit, want.estProfit},
		{"profit", got.profit, want.profit}, {"margin", got.margin, want.margin},
	}
	for _, m := range money {
		if m[1] == "" || m[2] == "" {
			if m[1] != m[2] {
				return fmt.Errorf("%s %q, want %q", m[0], m[1], m[2])
			}
			continue
		}
		if !decimal.RequireFromString(m[1]).Equal(decimal.RequireFromString(m[2])) {
			return fmt.Errorf("%s %s, want %s", m[0], m[1], m[2])
		}
	}
	if got.total != want.total || got.covered != want.covered || got.actual != want.actual {
		return fmt.Errorf("lines %d of %d actual %v, want %d of %d actual %v",
			got.covered, got.total, got.actual, want.covered, want.total, want.actual)
	}
	return nil
}

// buildCases makes every case PO.
func buildCases(t *testing.T, ctx context.Context, tx pgx.Tx) []int64 {
	t.Helper()
	pos := make([]int64, len(profitCases))
	for i, c := range profitCases {
		pos[i] = c.build(t, ctx, tx)
	}
	return pos
}

// firstMismatch names differing case.
func firstMismatch(ctx context.Context, tx pgx.Tx, pos []int64) string {
	for i, c := range profitCases {
		got, err := readProfit(ctx, tx, pos[i])
		if err != nil {
			return c.name + ": " + err.Error()
		}
		if err := sameRow(got, c.want); err != nil {
			return c.name + ": " + err.Error()
		}
	}
	return ""
}

// Label needs every billed line.
func TestPoProfit_LabelNeedsEveryBilledLine(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	pos := buildCases(t, ctx, tx)
	for i, c := range profitCases {
		t.Run(c.name, func(t *testing.T) {
			got, err := readProfit(ctx, tx, pos[i])
			require.NoError(t, err)
			assert.NoError(t, sameRow(got, c.want))
		})
	}
}

// Missing PO reads empty.
func TestPoProfit_MissingPO(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	got, err := readProfit(ctx, tx, -1)
	require.NoError(t, err)
	assert.NoError(t, sameRow(got, profitRow{"0", "0", "0", "0", "0", "0", "0", "", 0, 0, false}))
}

// killAll runs every mutant.
func killAll(t *testing.T, file string, mutants []testutil.Mutant) {
	t.Helper()
	ctx, tx := testutil.BeginTx(t)
	pos := buildCases(t, ctx, tx)
	testutil.KillMutants(t, ctx, tx, file, mutants, func(ctx context.Context, sp pgx.Tx) bool {
		return firstMismatch(ctx, sp, pos) != ""
	})
}

// Each coverage mutant fails.
func TestMutation_Coverage(t *testing.T) {
	killAll(t, "fn_po_line_coverage.sql", []testutil.Mutant{
		{"ordered counts as received", "p.status = 'received'", "p.status <> 'cancelled'"},
		{"takes ignored", "sm.kind IN ('take', 'return')", "sm.kind = 'return'"},
		{"returns ignored", "sm.kind IN ('take', 'return')", "sm.kind = 'take'"},
		{"open can go negative", "GREATEST(pi.qty - COALESCE(r.qty, 0) - COALESCE(m.qty, 0), 0)",
			"pi.qty - COALESCE(r.qty, 0) - COALESCE(m.qty, 0)"},
		{"billed ignored", "b.line_id IS NOT NULL", "TRUE"},
	})
}

// Each profit mutant fails.
func TestMutation_PoProfit(t *testing.T) {
	killAll(t, "fn_po_profit.sql", []testutil.Mutant{
		{"unbilled lines counted", "WHERE c.billed AND", "WHERE TRUE AND"},
		{"qty 0 lines block", "AND c.qty > 0", "AND TRUE"},
		{"uncovered qty free", "THEN ROUND(l.open_qty * COALESCE(l.cost_price, 0), 2)", "THEN 0"},
		{"Aktual on partial", "c.covered = c.total", "c.covered > 0"},
		{"kind ignored", "COALESCE(pi.billed_kind, it.kind, 'goods') = 'goods' AS goods", "TRUE AS goods"},
		{"tracked ignored in cost", "l.goods OR NOT t.tracked", "l.goods"},
		{"tracked ignored in label", "(t.tracked OR c.total > 0)", "TRUE"},
		{"shipping counted as sales", "FILTER (WHERE pi.item_type = 'product')", ""},
		{"shipping not split out", "FILTER (WHERE pi.item_type = 'shipping')", "FILTER (WHERE FALSE)"},
	})
}

// Filed invoices keep their kinds.
func TestPoProfit_KindChangeKeepsBilledProfit(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	po, _ := testutil.AcceptedPO(t, ctx, tx, goodsPair, "")
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET status = 'DELIVERED', delivery_note_number = 'DN-99901/GNS/I/2027' WHERE id = $1`, po)
	require.NoError(t, err)
	var inv int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT fn_create_invoice($1, 1)`, po).Scan(&inv))
	before, err := readProfit(ctx, tx, po)
	require.NoError(t, err)
	repo := profit.NewRepo(tx, testutil.Store(t))

	for _, kind := range []string{"delivery", "service"} {
		_, err = tx.Exec(ctx, `UPDATE items SET kind = $2 WHERE id = (SELECT offered_item_id FROM purchase_order_items
			WHERE po_id = $1 AND line_number = 2)`, po, kind)
		require.NoError(t, err)
		after, err := readProfit(ctx, tx, po)
		require.NoError(t, err)
		assert.Equal(t, before, after, kind)
		p, err := repo.PO(ctx, po)
		require.NoError(t, err)
		assert.False(t, p.ServiceUncounted, kind)
	}

	// A Pengganti reads today's kind.
	_, err = tx.Exec(ctx, `SELECT fn_change_invoice_status($1, 'cancelled', 1, 'Jenis produk salah')`, inv)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `SELECT fn_replace_invoice($1, 1)`, inv)
	require.NoError(t, err)
	var filed string
	require.NoError(t, tx.QueryRow(ctx, `SELECT string_agg(ii.goods_or_service, '' ORDER BY ii.line_number)
		FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id WHERE i.replaces_invoice_id = $1`, inv).Scan(&filed))
	assert.Equal(t, "BJ", filed)
	replaced, err := readProfit(ctx, tx, po)
	require.NoError(t, err)
	assert.Equal(t, 1, replaced.total, "a single goods line is left")
}
