package purchaseorders_test

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"net/http"
	"os"
	"reflect"
	"strconv"
	"testing"
	"testing/quick"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// costLines reads Ubah PO lines.
func costLines(t *testing.T, ctx context.Context, tx pgx.Tx, poID int64) []purchaseorders.UpdateItemsLine {
	t.Helper()
	rows, err := tx.Query(ctx, `
		SELECT id, offered_item_id, item_name, qty::text, unit_id, selling_price::text,
		       cost_price::text, vendor_product_id
		FROM purchase_order_items
		WHERE po_id = $1 AND item_type = 'product' ORDER BY line_number`, poID)
	require.NoError(t, err)
	var out []purchaseorders.UpdateItemsLine
	for rows.Next() {
		var l purchaseorders.UpdateItemsLine
		var id int64
		require.NoError(t, rows.Scan(&id, &l.OfferedItemID, &l.ItemName, &l.Qty, &l.UnitID,
			&l.SellingPrice, &l.CostPrice, &l.VendorProductID))
		l.ID = &id
		out = append(out, l)
	}
	require.NoError(t, rows.Err())
	return out
}

// editPO saves in savepoint.
func editPO(t *testing.T, ctx context.Context, tx pgx.Tx, poID int64, lines []purchaseorders.UpdateItemsLine) error {
	t.Helper()
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	po, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	sp, err := tx.Begin(ctx)
	require.NoError(t, err)
	_, err = purchaseorders.NewRepo(sp, testutil.Store(t)).UpdateItems(ctx, poID,
		purchaseorders.UpdateItemsRequest{DiscountPct: "0", Items: lines}, 1, po.RowVersion)
	if err == nil {
		// Deferred links must hold now.
		_, err = sp.Exec(ctx, `SET CONSTRAINTS ALL IMMEDIATE`)
	}
	if err != nil {
		require.NoError(t, sp.Rollback(ctx))
		return err
	}
	_, err = sp.Exec(ctx, `SET CONSTRAINTS ALL DEFERRED`)
	require.NoError(t, err)
	require.NoError(t, sp.Commit(ctx))
	return nil
}

// covered reads received plus taken.
func covered(t *testing.T, ctx context.Context, tx pgx.Tx, poID, lineID int64) string {
	t.Helper()
	var qty string
	require.NoError(t, tx.QueryRow(ctx, `SELECT (received_qty + taken_qty)::text
		FROM fn_po_line_coverage($1) WHERE line_id = $2`, poID, lineID).Scan(&qty))
	return qty
}

// pgErr unwraps a database refusal.
func pgErr(err error) *pgconn.PgError {
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		return pg
	}
	return &pgconn.PgError{}
}

// lineItem reads line product.
func lineItem(t *testing.T, ctx context.Context, tx pgx.Tx, lineID int64) int64 {
	t.Helper()
	var item int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT offered_item_id FROM purchase_order_items WHERE id = $1`, lineID).Scan(&item))
	return item
}

// coveredFixture: A bought, B open.
func coveredFixture(t *testing.T, ctx context.Context, tx pgx.Tx) (int64, []int64, int64) {
	t.Helper()
	po, lines := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
		{Name: "Biaya Uji Baut A", Qty: "10", Price: "15000", Cost: "10000"},
		{Name: "Biaya Uji Mur B", Qty: "5", Price: "8000", Cost: "5000"},
	}, "")
	pb := testutil.RecordPurchase(t, ctx, tx, "received", []testutil.PurchaseLine{
		{ItemID: lineItem(t, ctx, tx, lines[0]), Qty: "10", Price: "10000", PoItemID: lines[0], PoQty: "10"},
	})
	return po, lines, pb
}

// Ubah PO keeps purchase links.
func TestRepo_UpdateItems_KeepsPurchaseLink(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	po, lines, pb := coveredFixture(t, ctx, tx)
	sent := costLines(t, ctx, tx, po)
	added := sent[1]
	added.ID, added.ItemName = nil, "Baris Baru C"
	require.NoError(t, editPO(t, ctx, tx, po, []purchaseorders.UpdateItemsLine{sent[1], sent[0], added}))

	after := costLines(t, ctx, tx, po)
	require.Len(t, after, 3)
	assert.Equal(t, "Biaya Uji Baut A", after[1].ItemName)
	var linked int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT po_item_id FROM purchase_lines WHERE purchase_id = $1`, pb).Scan(&linked))
	assert.Equal(t, *after[1].ID, linked)
	assert.NotEqual(t, lines[0], linked)
	assert.Equal(t, "10.00", covered(t, ctx, tx, po, *after[1].ID))
	assert.Equal(t, "0", covered(t, ctx, tx, po, *after[0].ID))
	assert.Equal(t, "0", covered(t, ctx, tx, po, *after[2].ID))
}

// Covered lines are never dropped.
func TestRepo_UpdateItems_RefusesDroppingCoveredLine(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	po, lines, pb := coveredFixture(t, ctx, tx)
	sent := costLines(t, ctx, tx, po)
	err := editPO(t, ctx, tx, po, sent[1:])
	pg := pgErr(err)
	assert.Equal(t, "P0014", pg.Code)
	assert.Equal(t, "Baris 1 Biaya Uji Baut A sudah punya pembelian atau stok yang diambil. "+
		"Pindahkan ke stok atau batalkan pembeliannya dulu sebelum menghapus barisnya.", pg.Message)

	after := costLines(t, ctx, tx, po)
	require.Len(t, after, 2)
	assert.Equal(t, lines, []int64{*after[0].ID, *after[1].ID})
	var linked int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT po_item_id FROM purchase_lines WHERE purchase_id = $1`, pb).Scan(&linked))
	assert.Equal(t, lines[0], linked)
}

// Goods bought block a cancel.
func TestRepo_Transition_RefusesCancelWithPurchases(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	po, lines := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
		{Name: "Biaya Uji Batal", Qty: "4", Price: "9000", Cost: "6000"},
	}, "")
	testutil.RecordPurchase(t, ctx, tx, "ordered", []testutil.PurchaseLine{
		{ItemID: lineItem(t, ctx, tx, lines[0]), Qty: "4", Price: "6000", PoItemID: lines[0], PoQty: "4"},
	})
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	before, err := repo.GetByID(ctx, po)
	require.NoError(t, err)

	sp, err := tx.Begin(ctx)
	require.NoError(t, err)
	err = purchaseorders.NewRepo(sp, testutil.Store(t)).Transition(ctx, po, purchaseorders.StatusCancelled, "Klien batal", 1)
	require.NoError(t, sp.Rollback(ctx))
	require.ErrorIs(t, err, purchaseorders.ErrLocked)
	assert.Equal(t, "PO ini sudah punya pembelian atau stok yang diambil. "+
		"Pindahkan semuanya ke stok atau batalkan pembeliannya dulu, lalu batalkan PO.", err.Error())

	after, err := repo.GetByID(ctx, po)
	require.NoError(t, err)
	assert.Equal(t, before.Status, after.Status)
	assert.Equal(t, before.RowVersion, after.RowVersion)
}

// takeStock opens stock then takes.
func takeStock(t *testing.T, ctx context.Context, tx pgx.Tx, lineID int64, qty string) {
	t.Helper()
	_, err := tx.Exec(ctx, `SELECT fn_stock_opening(offered_item_id, unit_id, 50, 100, NULL, 1)
		FROM purchase_order_items WHERE id = $1`, lineID)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `SELECT fn_stock_take($1, $2::numeric, 1)`, lineID, qty)
	require.NoError(t, err)
}

// inSavepoint runs then rolls back.
func inSavepoint(t *testing.T, ctx context.Context, tx pgx.Tx, fn func(pgx.Tx) string) string {
	t.Helper()
	sp, err := tx.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = sp.Rollback(ctx) }()
	return fn(sp)
}

// editPOCases returns first failure.
func editPOCases(t *testing.T, ctx context.Context, tx pgx.Tx) string {
	t.Helper()
	checks := []func(pgx.Tx) string{
		// Reorder keeps both costs.
		func(sp pgx.Tx) string {
			po, lines, _ := coveredFixture(t, ctx, sp)
			takeStock(t, ctx, sp, lines[1], "2")
			sent := costLines(t, ctx, sp, po)
			if err := editPO(t, ctx, sp, po, []purchaseorders.UpdateItemsLine{sent[1], sent[0]}); err != nil {
				return "reorder refused: " + err.Error()
			}
			after := costLines(t, ctx, sp, po)
			if got := covered(t, ctx, sp, po, *after[0].ID) + "/" + covered(t, ctx, sp, po, *after[1].ID); got != "2.00/10.00" {
				return "reorder coverage " + got
			}
			return ""
		},
		// Covered lines stay.
		func(sp pgx.Tx) string {
			po, _, _ := coveredFixture(t, ctx, sp)
			if editPO(t, ctx, sp, po, costLines(t, ctx, sp, po)[1:]) == nil {
				return "drop allowed"
			}
			return ""
		},
		// Qty never falls under takes.
		func(sp pgx.Tx) string {
			po, lines, _ := coveredFixture(t, ctx, sp)
			takeStock(t, ctx, sp, lines[1], "4")
			sent := costLines(t, ctx, sp, po)
			sent[1].Qty = "3"
			if pgErr(editPO(t, ctx, sp, po, sent)).ColumnName != "items[1].qty" {
				return "qty cut allowed"
			}
			return ""
		},
		// Qty never falls under received.
		func(sp pgx.Tx) string {
			po, _, _ := coveredFixture(t, ctx, sp)
			sent := costLines(t, ctx, sp, po)
			sent[0].Qty = "5"
			if pgErr(editPO(t, ctx, sp, po, sent)).ColumnName != "items[0].qty" {
				return "qty cut under received allowed"
			}
			return ""
		},
		// Ordered goods set no floor.
		func(sp pgx.Tx) string {
			po, lines, _ := coveredFixture(t, ctx, sp)
			testutil.RecordPurchase(t, ctx, sp, "ordered", []testutil.PurchaseLine{
				{ItemID: lineItem(t, ctx, sp, lines[1]), Qty: "5", Price: "5000", PoItemID: lines[1], PoQty: "5"},
			})
			sent := costLines(t, ctx, sp, po)
			sent[1].Qty = "2"
			if err := editPO(t, ctx, sp, po, sent); err != nil {
				return "qty cut under ordered refused: " + err.Error()
			}
			return ""
		},
		// Dead links drop and clear.
		func(sp pgx.Tx) string {
			for _, dead := range []struct{ status, qty string }{{"cancelled", "5"}, {"received", "0"}} {
				po, lines, _ := coveredFixture(t, ctx, sp)
				pb := testutil.RecordPurchase(t, ctx, sp, dead.status, []testutil.PurchaseLine{
					{ItemID: lineItem(t, ctx, sp, lines[1]), Qty: "5", Price: "5000", PoItemID: lines[1], PoQty: dead.qty},
				})
				if err := editPO(t, ctx, sp, po, costLines(t, ctx, sp, po)[:1]); err != nil {
					return dead.status + " dead link drop refused: " + err.Error()
				}
				var linked *int64
				require.NoError(t, sp.QueryRow(ctx, `SELECT po_item_id FROM purchase_lines WHERE purchase_id = $1`, pb).Scan(&linked))
				if linked != nil {
					return dead.status + " dead link kept"
				}
			}
			return ""
		},
		// A covered product stays.
		func(sp pgx.Tx) string {
			po, _, _ := coveredFixture(t, ctx, sp)
			sent := costLines(t, ctx, sp, po)
			sent[0].OfferedItemID, sent[0].VendorProductID = sent[1].OfferedItemID, sent[1].VendorProductID
			if pgErr(editPO(t, ctx, sp, po, sent)).ColumnName != "items[0].offeredItemId" {
				return "product change allowed"
			}
			return ""
		},
		// A covered coded unit stays.
		func(sp pgx.Tx) string {
			po, _, _ := coveredFixture(t, ctx, sp)
			sent := costLines(t, ctx, sp, po)
			var other int16
			require.NoError(t, sp.QueryRow(ctx, `SELECT id FROM units WHERE id <> $1 AND is_active
				ORDER BY id LIMIT 1`, *sent[0].UnitID).Scan(&other))
			_, err := sp.Exec(ctx, `UPDATE items SET impa_code = $2 WHERE id = $1`, *sent[0].OfferedItemID, testutil.UniqueIMPA(t))
			require.NoError(t, err)
			sent[0].UnitID = &other
			if pgErr(editPO(t, ctx, sp, po, sent)).ColumnName != "items[0].offeredItemId" {
				return "unit change allowed"
			}
			return ""
		},
		// Repeated line id refused.
		func(sp pgx.Tx) string {
			po, _, _ := coveredFixture(t, ctx, sp)
			sent := costLines(t, ctx, sp, po)
			err := editPO(t, ctx, sp, po, []purchaseorders.UpdateItemsLine{sent[0], sent[1], sent[1]})
			if pgErr(err).Message != "Baris PO terkirim 2 kali. Muat ulang halaman." {
				return fmt.Sprintf("repeated id allowed: %v", err)
			}
			return ""
		},
		// Confirmed price renews expired link.
		func(sp pgx.Tx) string {
			po, _, _ := coveredFixture(t, ctx, sp)
			sent := costLines(t, ctx, sp, po)
			_, err := sp.Exec(ctx, `UPDATE vendor_products SET last_quoted_at = NOW() - INTERVAL '8 months'
				WHERE id = $1`, *sent[1].VendorProductID)
			require.NoError(t, err)
			// The PO held another price.
			_, err = sp.Exec(ctx, `UPDATE purchase_order_items SET cost_price = cost_price + 1 WHERE id = $1`, *sent[1].ID)
			require.NoError(t, err)
			if err := editPO(t, ctx, sp, po, sent); err != nil {
				return "same price refused: " + err.Error()
			}
			var fresh bool
			require.NoError(t, sp.QueryRow(ctx, `SELECT fn_price_is_fresh(last_quoted_at::date)
				FROM vendor_products WHERE id = $1`, *sent[1].VendorProductID).Scan(&fresh))
			if !fresh {
				return "expired price not renewed"
			}
			return ""
		},
		// Unrelated save keeps price expired.
		func(sp pgx.Tx) string {
			po, _, _ := coveredFixture(t, ctx, sp)
			sent := costLines(t, ctx, sp, po)
			_, err := sp.Exec(ctx, `UPDATE vendor_products SET last_quoted_at = NOW() - INTERVAL '8 months'
				WHERE id = $1`, *sent[1].VendorProductID)
			require.NoError(t, err)
			if err := editPO(t, ctx, sp, po, sent); err != nil {
				return "unrelated save refused: " + err.Error()
			}
			var fresh bool
			require.NoError(t, sp.QueryRow(ctx, `SELECT fn_price_is_fresh(last_quoted_at::date)
				FROM vendor_products WHERE id = $1`, *sent[1].VendorProductID).Scan(&fresh))
			if fresh {
				return "unrelated save renewed the price"
			}
			return ""
		},
		// Same fresh price keeps date.
		func(sp pgx.Tx) string {
			po, _, _ := coveredFixture(t, ctx, sp)
			sent := costLines(t, ctx, sp, po)
			_, err := sp.Exec(ctx, `UPDATE vendor_products SET last_quoted_at = NOW() - INTERVAL '3 months'
				WHERE id = $1`, *sent[1].VendorProductID)
			require.NoError(t, err)
			_, err = sp.Exec(ctx, `UPDATE purchase_order_items SET cost_price = cost_price + 1 WHERE id = $1`, *sent[1].ID)
			require.NoError(t, err)
			if err := editPO(t, ctx, sp, po, sent); err != nil {
				return "same fresh price refused: " + err.Error()
			}
			var kept bool
			require.NoError(t, sp.QueryRow(ctx, `SELECT last_quoted_at = NOW() - INTERVAL '3 months'
				FROM vendor_products WHERE id = $1`, *sent[1].VendorProductID).Scan(&kept))
			if !kept {
				return "fresh price renewed"
			}
			return ""
		},
	}
	for _, check := range checks {
		if msg := inSavepoint(t, ctx, tx, check); msg != "" {
			return msg
		}
	}
	return ""
}

// Ubah PO guards costs.
func TestEditPO_CostCases(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	assert.Empty(t, editPOCases(t, ctx, tx))
}

// Each guard mutant is caught.
func TestMutation_EditPOCosts(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	testutil.KillMutants(t, ctx, tx, "fn_update_po_items.sql", []testutil.Mutant{
		{"no purchase remap",
			"UPDATE purchase_lines  SET po_item_id = v_new_id WHERE po_item_id = (it->>'id')::BIGINT;", "NULL;"},
		{"no stock remap",
			"UPDATE stock_movements SET po_item_id = v_new_id WHERE po_item_id = (it->>'id')::BIGINT;", "NULL;"},
		{"drop guard removed",
			"IF (SELECT live FROM fn_po_line_cost_state(v_key::BIGINT)) THEN", "IF FALSE THEN"},
		{"product guard removed", "IF v_cov.live AND (", "IF FALSE AND ("},
		{"unit guard removed",
			"OR (v_prev->>'unit')::SMALLINT IS DISTINCT FROM NULLIF(it->>'unitId','')::SMALLINT", ""},
		{"duplicate guard removed", "HAVING COUNT(*) > 1", "HAVING FALSE"},
		{"expired price kept", "NOT fn_price_is_fresh(last_quoted_at::date)", "FALSE"},
		{"unrelated save renews",
			"NOT v_old_costs ? (v_link || ':' || v_cost::NUMERIC(15,2))", "TRUE"},
		{"fresh price renewed", "NOT fn_price_is_fresh(last_quoted_at::date)", "TRUE"},
		{"dead purchase link kept",
			"UPDATE purchase_lines  SET po_item_id = NULL, po_qty = NULL WHERE po_item_id = v_key::BIGINT;", "NULL;"},
	}, caughtBy(t, editPOCases))
	testutil.KillMutants(t, ctx, tx, "fn_po_line_cost_state.sql", []testutil.Mutant{
		{"qty floor ignores takes", "p.received + m.taken,", "p.received,"},
		{"qty floor ignores received", "p.received + m.taken,", "m.taken,"},
		{"qty floor counts ordered", "FILTER (WHERE pu.status = 'received')", ""},
		{"cancelled purchase live",
			"pu.status <> 'cancelled' AND pl.po_qty > 0", "pl.po_qty > 0"},
		{"po_qty 0 live",
			"pu.status <> 'cancelled' AND pl.po_qty > 0", "pu.status <> 'cancelled'"},
	}, caughtBy(t, editPOCases))
}

// caughtBy reports a failing case.
func caughtBy(t *testing.T, cases func(*testing.T, context.Context, pgx.Tx) string) func(context.Context, pgx.Tx) bool {
	return func(ctx context.Context, sp pgx.Tx) bool { return cases(t, ctx, sp) != "" }
}

// cancelCases returns first failure.
func cancelCases(t *testing.T, ctx context.Context, tx pgx.Tx) string {
	t.Helper()
	checks := []func(pgx.Tx) string{
		// Costs block a cancel.
		func(sp pgx.Tx) string {
			po, _, _ := coveredFixture(t, ctx, sp)
			if _, err := sp.Exec(ctx, `SELECT fn_change_po_status($1, 'CANCELLED', 1, 'Klien batal')`, po); err == nil {
				return "cancel allowed"
			}
			return ""
		},
		// Costs never block work.
		func(sp pgx.Tx) string {
			po, lines, _ := coveredFixture(t, ctx, sp)
			takeStock(t, ctx, sp, lines[1], "2")
			_, err := sp.Exec(ctx, `UPDATE purchase_orders SET status = 'UPLOADED',
				file_object_key = 'po/uji/1-po.pdf', po_number = 'PO-BIAYA-' || id WHERE id = $1`, po)
			require.NoError(t, err)
			for _, to := range []string{"ON_PROGRESS", "UPLOADED", "ON_PROGRESS", "DELIVERED"} {
				if _, err := sp.Exec(ctx, `SELECT fn_change_po_status($1, $2, 1, NULL)`, po, to); err != nil {
					return "move to " + to + " refused: " + err.Error()
				}
			}
			return ""
		},
	}
	for _, check := range checks {
		if msg := inSavepoint(t, ctx, tx, check); msg != "" {
			return msg
		}
	}
	return ""
}

// Each cancel guard mutant fails.
func TestMutation_CancelPOCosts(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	assert.Empty(t, cancelCases(t, ctx, tx))
	testutil.KillMutants(t, ctx, tx, "fn_change_po_status.sql", []testutil.Mutant{
		{"cancel guard removed",
			"IF p_new_status = 'CANCELLED' AND fn_po_has_costs(p_po_id) THEN", "IF FALSE THEN"},
		{"guard on every move",
			"p_new_status = 'CANCELLED' AND fn_po_has_costs", "fn_po_has_costs"},
	}, caughtBy(t, cancelCases))
}

// poEdit is random Ubah PO.
type poEdit struct {
	Covers []int // per line cover kind
	Order  []int // kept lines, permuted
	Added  int
	Raise  []bool // raise kept qty
}

func (poEdit) Generate(r *rand.Rand, _ int) reflect.Value {
	n := 2 + r.Intn(5)
	e := poEdit{Covers: make([]int, n), Added: r.Intn(3), Raise: make([]bool, n)}
	for i := range e.Covers {
		e.Covers[i] = r.Intn(5)
		e.Raise[i] = r.Intn(3) == 0
	}
	for _, i := range r.Perm(n) {
		if r.Intn(4) > 0 {
			e.Order = append(e.Order, i)
		}
	}
	if len(e.Order) == 0 {
		e.Order = []int{r.Intn(n)}
	}
	return reflect.ValueOf(e)
}

// coverState is recorded cost.
type coverState struct{ received, receivedCost, taken, takenCost, ordered string }

func coverOf(ctx context.Context, tx pgx.Tx, poID, lineID int64) (coverState, error) {
	var c coverState
	err := tx.QueryRow(ctx, `SELECT received_qty::text, received_cost::text, taken_qty::text,
		taken_cost::text, ordered_qty::text FROM fn_po_line_coverage($1) WHERE line_id = $2`, poID, lineID).
		Scan(&c.received, &c.receivedCost, &c.taken, &c.takenCost, &c.ordered)
	return c, err
}

// checkEdit applies an edit.
func checkEdit(t *testing.T, ctx context.Context, tx pgx.Tx, e poEdit) error {
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = sp.Rollback(ctx) }()
	fixture := make([]testutil.POLine, len(e.Covers))
	for i := range fixture {
		fixture[i] = testutil.POLine{Name: "Prop Baris " + strconv.Itoa(i), Qty: "10", Price: "1000", Cost: "500"}
	}
	po, lines := testutil.AcceptedPO(t, ctx, sp, fixture, "")
	live := map[int]bool{}
	for i, c := range e.Covers {
		item := lineItem(t, ctx, sp, lines[i])
		switch c {
		case 1, 2:
			status := map[int]string{1: "received", 2: "ordered"}[c]
			testutil.RecordPurchase(t, ctx, sp, status, []testutil.PurchaseLine{
				{ItemID: item, Qty: "8", Price: "450", ShippingShare: "7", PoItemID: lines[i], PoQty: strconv.Itoa(3 + i)},
			})
			live[i] = true
		case 3, 4:
			takeStock(t, ctx, sp, lines[i], strconv.Itoa(1+i))
			live[i] = c == 3
			if c == 4 {
				if _, err := sp.Exec(ctx, `SELECT fn_stock_return($1, $2::numeric, 1)`, lines[i], strconv.Itoa(1+i)); err != nil {
					return err
				}
			}
		}
	}
	before := make([]coverState, len(lines))
	for i, id := range lines {
		if before[i], err = coverOf(ctx, sp, po, id); err != nil {
			return err
		}
	}

	stored := costLines(t, ctx, sp, po)
	var sent []purchaseorders.UpdateItemsLine
	kept := map[int]bool{}
	for _, i := range e.Order {
		l := stored[i]
		l.ItemName += " diubah"
		l.SellingPrice = "1100"
		if e.Raise[i] {
			l.Qty = "12"
		}
		sent = append(sent, l)
		kept[i] = true
	}
	for a := range e.Added {
		sent = append(sent, purchaseorders.UpdateItemsLine{
			ItemName: "Prop Tambahan " + strconv.Itoa(a), Qty: "1", UnitID: stored[0].UnitID, SellingPrice: "500",
		})
	}
	refuse := false
	for i := range lines {
		refuse = refuse || (!kept[i] && live[i])
	}

	err = editPO(t, ctx, sp, po, sent)
	switch {
	case refuse && err == nil:
		return errors.New("dropped a covered line")
	case !refuse && err != nil:
		return fmt.Errorf("refused: %w", err)
	}
	after := costLines(t, ctx, sp, po)
	became := lines
	if !refuse {
		if len(after) != len(sent) {
			return fmt.Errorf("got %d lines, sent %d", len(after), len(sent))
		}
		became = make([]int64, len(lines))
		for j, i := range e.Order {
			became[i] = *after[j].ID
		}
	} else if len(after) != len(lines) || *after[0].ID != lines[0] {
		return errors.New("refused edit changed lines")
	}
	for i := range lines {
		if became[i] == 0 {
			continue
		}
		got, err := coverOf(ctx, sp, po, became[i])
		if err != nil {
			return err
		}
		if got != before[i] {
			return fmt.Errorf("line %d coverage %+v, was %+v", i, got, before[i])
		}
	}
	return nil
}

// Ubah PO keeps recorded cost.
func TestProperty_EditPOKeepsCoverage(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	seed := int64(20261224)
	if s := os.Getenv("GNS_PROPERTY_SEED"); s != "" {
		seed, _ = strconv.ParseInt(s, 10, 64)
	}
	cfg := &quick.Config{MaxCount: 30, Rand: rand.New(rand.NewSource(seed))}
	err := quick.Check(func(e poEdit) bool {
		if err := checkEdit(t, ctx, tx, e); err != nil {
			t.Logf("seed %d: %+v: %v", seed, e, err)
			return false
		}
		return true
	}, cfg)
	require.NoError(t, err)
}

// Cancel refusal is 409.
func TestHandler_CancelWithCostsConflicts(t *testing.T) {
	ctx, tx, srv := txServer(t)
	po, lines := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
		{Name: "Biaya Uji Batal Http", Qty: "2", Price: "9000", Cost: "6000"},
	}, "")
	takeStock(t, ctx, tx, lines[0], "1")
	res := testutil.DoJSON(t, srv, http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/status", po),
		purchaseorders.ChangeStatusRequest{Status: purchaseorders.StatusCancelled, Note: "Klien batal"}, nil)
	defer res.Body.Close()
	require.Equal(t, http.StatusConflict, res.StatusCode)
	assert.Contains(t, readProblem(t, res).Detail, "Pindahkan semuanya ke stok atau batalkan pembeliannya dulu")
}
