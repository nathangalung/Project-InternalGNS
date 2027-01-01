package stock_test

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// newItem adds a product.
func newItem(t *testing.T, ctx context.Context, tx pgx.Tx, kind string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
		VALUES ('Stok Uji ' || $1, $2, $1, 1, 1) RETURNING id`, kind, testutil.FixtureUnitID).Scan(&id))
	return id
}

// post calls fn_stock_post safely.
func post(ctx context.Context, tx pgx.Tx, item int64, kind, qty string, amount *string) (string, error) {
	sp, err := tx.Begin(ctx)
	if err != nil {
		return "", err
	}
	var id int64
	var stored string
	err = sp.QueryRow(ctx, `SELECT fn_stock_post($1, $2, $3::text, $4::numeric, $5::numeric, NULL, NULL, NULL, NULL,
		CASE WHEN $3::text = 'adjust' THEN 'Uji' END, 1)`,
		item, testutil.FixtureUnitID, kind, qty, amount).Scan(&id)
	if err == nil {
		err = sp.QueryRow(ctx, `SELECT amount::text FROM stock_movements WHERE id = $1`, id).Scan(&stored)
	}
	if err != nil {
		_ = sp.Rollback(ctx)
		return "", err
	}
	return stored, sp.Commit(ctx)
}

// balance reads the view.
func balance(t *testing.T, ctx context.Context, tx pgx.Tx, item int64) (string, string) {
	t.Helper()
	var qty, value string
	require.NoError(t, tx.QueryRow(ctx, `SELECT COALESCE(qty, 0)::text, COALESCE(value, 0)::text
		FROM (SELECT 1) base LEFT JOIN v_stock_balances b ON b.item_id = $1 AND b.unit_id = $2`,
		item, testutil.FixtureUnitID).Scan(&qty, &value))
	return qty, value
}

// pgCode reads SQLSTATE and field.
func pgCode(err error) (string, string, string) {
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		return pg.Code, pg.ColumnName, pg.Message
	}
	return "", "", ""
}

func money(s string) *string { return &s }

// step is a checked write.
type step struct {
	kind, qty string
	amount    *string
	stored    string // stored amount, empty when refused
	code      string // SQLSTATE when refused
	column    string
}

// ledgerScript walks a balance.
var ledgerScript = []step{
	{kind: "opening", qty: "3", amount: money("100.00"), stored: "100.00"},
	{kind: "adjust", qty: "-2", stored: "-66.67"},
	{kind: "adjust", qty: "1", stored: "33.33"},
	{kind: "adjust", qty: "-4", code: "P0014", column: "qty"},
	{kind: "adjust", qty: "-2", stored: "-66.66"},
	{kind: "adjust", qty: "2", code: "P0014", column: "unitCost"},
	{kind: "adjust", qty: "2", amount: money("40.00"), stored: "40.00"},
}

// runScript returns first wrong step.
func runScript(ctx context.Context, tx pgx.Tx, item int64) string {
	for i, s := range ledgerScript {
		stored, err := post(ctx, tx, item, s.kind, s.qty, s.amount)
		code, column, _ := pgCode(err)
		switch {
		case s.code != "" && (code != s.code || column != s.column):
			return fmt.Sprintf("step %d: want %s on %s, got %q on %q", i, s.code, s.column, code, column)
		case s.code == "" && err != nil:
			return fmt.Sprintf("step %d: %v", i, err)
		case s.code == "" && stored != s.stored:
			return fmt.Sprintf("step %d stored %s, want %s", i, stored, s.stored)
		}
	}
	return ""
}

// The ledger values every move.
func TestStockPost_ValuesEveryMove(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	item := newItem(t, ctx, tx, "goods")
	require.Empty(t, runScript(ctx, tx, item))
	qty, value := balance(t, ctx, tx, item)
	assert.Equal(t, "2.00", qty)
	assert.Equal(t, "40.00", value)
}

// Short stock names the product.
func TestStockPost_ShortStockMessage(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	item := newItem(t, ctx, tx, "goods")
	_, err := post(ctx, tx, item, "opening", "2", money("20000"))
	require.NoError(t, err)
	_, err = post(ctx, tx, item, "adjust", "-5", nil)
	code, column, msg := pgCode(err)
	assert.Equal(t, "P0014", code)
	assert.Equal(t, "qty", column)
	var unit string
	require.NoError(t, tx.QueryRow(ctx, `SELECT code FROM units WHERE id = $1`, testutil.FixtureUnitID).Scan(&unit))
	assert.Equal(t, "Stok Stok Uji goods tidak cukup. Tersedia 2 "+unit+".", msg)
}

// Only goods enter stock.
func TestStockPost_GoodsOnlyIn(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	for _, kind := range []string{"service", "delivery"} {
		item := newItem(t, ctx, tx, kind)
		_, err := post(ctx, tx, item, "opening", "1", money("1000"))
		code, column, msg := pgCode(err)
		assert.Equal(t, "P0014", code, kind)
		assert.Equal(t, "itemId", column, kind)
		assert.Equal(t, "Stok hanya untuk produk jenis Barang.", msg, kind)
	}

	// Kind changes never trap stock.
	item := newItem(t, ctx, tx, "goods")
	_, err := post(ctx, tx, item, "opening", "2", money("2000"))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE items SET kind = 'service' WHERE id = $1`, item)
	require.NoError(t, err)
	stored, err := post(ctx, tx, item, "adjust", "-2", nil)
	require.NoError(t, err)
	assert.Equal(t, "-2000.00", stored)
	_, err = post(ctx, tx, item, "adjust", "1", money("1000"))
	_, _, msg := pgCode(err)
	assert.Equal(t, "Stok hanya untuk produk jenis Barang.", msg)
}

// A missing product is refused.
func TestStockPost_MissingItem(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, err := post(ctx, tx, -1, "opening", "1", money("1"))
	code, column, _ := pgCode(err)
	assert.Equal(t, "P0014", code)
	assert.Equal(t, "itemId", column)
}

// Ledger rows never change.
func TestStockMovements_Immutable(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	po, lines := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
		{Name: "Stok Uji Tetap", Qty: "2", Price: "1000", Cost: "500"},
	}, "")
	var item int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT offered_item_id FROM purchase_order_items WHERE id = $1`, lines[0]).Scan(&item))
	testutil.PostStock(t, ctx, tx, item, "opening", "2", money("1000"), nil, nil)
	id := testutil.PostStock(t, ctx, tx, item, "take", "-1", nil, &po, &lines[0])

	refused := func(sql string) {
		t.Helper()
		sp, err := tx.Begin(ctx)
		require.NoError(t, err)
		defer func() { _ = sp.Rollback(ctx) }()
		_, err = sp.Exec(ctx, sql, id)
		code, _, msg := pgCode(err)
		assert.Equal(t, "P0013", code, sql)
		assert.Equal(t, "Riwayat stok tidak dapat diubah.", msg, sql)
	}
	refused(`DELETE FROM stock_movements WHERE id = $1`)
	refused(`UPDATE stock_movements SET qty = -2 WHERE id = $1`)
	refused(`UPDATE stock_movements SET po_id = NULL, po_item_id = NULL WHERE id = $1`)

	// Ubah PO only relinks.
	_, err := tx.Exec(ctx, `UPDATE stock_movements SET po_item_id = NULL WHERE id = $1`, id)
	require.NoError(t, err)
}

// Locked item blocks others.
func TestStockLock_LocksEveryItem(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, err := tx.Exec(ctx, `SELECT fn_stock_lock(ARRAY[9000001, 1]::bigint[])`)
	require.NoError(t, err)
	var n int
	wait, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	err = testutil.Pool(t).QueryRow(wait, `SELECT count(*) FROM (
		SELECT 1 FROM items WHERE id = 9000001 FOR NO KEY UPDATE NOWAIT) x`).Scan(&n)
	code, _, _ := pgCode(err)
	assert.Equal(t, "55P03", code)
}

// Each outflow mutant fails.
func TestMutation_StockOut(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	testutil.KillMutants(t, ctx, tx, "fn_stock_out_amount.sql", []testutil.Mutant{
		{"the whole balance refused", "IF p_qty > v_qty THEN", "IF p_qty >= v_qty THEN"},
		{"short stock allowed", "IF p_qty > v_qty THEN", "IF FALSE THEN"},
		{"rounding ignored", "ROUND(v_value * p_qty / v_qty, 2)", "TRUNC(v_value * p_qty / v_qty, 2)"},
	}, func(ctx context.Context, sp pgx.Tx) bool {
		return runScript(ctx, sp, newItem(t, ctx, sp, "goods")) != ""
	})
}

// Messages print Indonesian numbers.
func TestQtyText(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	for in, want := range map[string]string{
		"0": "0", "0.5": "0,5", "1.50": "1,5", "10": "10", "1450": "1.450", "-3": "-3", "9999999999.99": "9.999.999.999,99",
	} {
		var got string
		require.NoError(t, tx.QueryRow(ctx, `SELECT fn_qty_text($1::numeric)`, in).Scan(&got))
		assert.Equal(t, want, got, in)
	}
}
