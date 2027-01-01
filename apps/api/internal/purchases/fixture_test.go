package purchases_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const seedUser int64 = 1

// fixture holds a PO's items.
type fixture struct {
	po    int64
	lines []int64
	items []int64
}

// newPO accepts a goods quotation.
func newPO(t testing.TB, ctx context.Context, exec db.Executor, lines ...testutil.POLine) fixture {
	t.Helper()
	for i := range lines {
		lines[i].Name = fmt.Sprintf("%s %d", lines[i].Name, time.Now().UnixNano())
	}
	po, ids := testutil.AcceptedPO(t, ctx, exec, lines, "")
	f := fixture{po: po, lines: ids}
	for _, id := range ids {
		var item int64
		require.NoError(t, exec.QueryRow(ctx, `SELECT offered_item_id FROM purchase_order_items WHERE id = $1`, id).Scan(&item))
		f.items = append(f.items, item)
	}
	return f
}

// newVendor adds an active vendor.
func newVendor(t testing.TB, ctx context.Context, exec db.Executor, name string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, exec.QueryRow(ctx, `
		INSERT INTO vendors (name, phone, created_by, updated_by) VALUES ($1, '081234567890', 1, 1) RETURNING id`,
		fmt.Sprintf("%s %d", name, time.Now().UnixNano())).Scan(&id))
	return id
}

// newItem adds a catalog item.
func newItem(t testing.TB, ctx context.Context, exec db.Executor, kind string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, exec.QueryRow(ctx, `
		INSERT INTO items (name, default_unit_id, kind, created_by, updated_by) VALUES ($1, $2, $3, 1, 1) RETURNING id`,
		fmt.Sprintf("Barang Beli %d", time.Now().UnixNano()), testutil.FixtureUnitID, kind).Scan(&id))
	return id
}

// line builds a nota line.
func line(item int64, qty, price string, poItem int64) purchases.LineInput {
	l := purchases.LineInput{ItemID: item, UnitID: testutil.FixtureUnitID, Qty: qty, UnitPrice: price}
	if poItem != 0 {
		l.PoItemID = &poItem
	}
	return l
}

// nota builds a purchase input.
func purchaseInput(vendor int64, date, shipping string, lines ...purchases.LineInput) purchases.Input {
	return purchases.Input{VendorID: vendor, PurchaseDate: date, ShippingCost: shipping, Lines: lines}
}

// repoOf wraps the executor.
func repoOf(t testing.TB, exec db.Executor) *purchases.Repo {
	return purchases.NewRepo(exec, testutil.Store(t))
}

// dec parses a decimal string.
func dec(s string) decimal.Decimal { return decimal.RequireFromString(s) }

// sameDec compares 2 decimals.
func sameDec(a, b string) bool { return dec(a).Equal(dec(b)) }

// stockOf reads a balance.
func stockOf(ctx context.Context, q db.Executor, item int64) (qty, value string, err error) {
	err = q.QueryRow(ctx, `SELECT COALESCE(SUM(qty), 0)::text, COALESCE(SUM(amount), 0)::text
		FROM stock_movements WHERE item_id = $1 AND unit_id = $2`, item, testutil.FixtureUnitID).Scan(&qty, &value)
	return
}

// poQtys lists po_qty by line.
func poQtys(ctx context.Context, q db.Executor, purchase int64) ([]string, error) {
	rows, err := q.Query(ctx, `SELECT COALESCE(po_qty, 0)::text FROM purchase_lines WHERE purchase_id = $1 ORDER BY id`, purchase)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// coverage reads a PO line.
func coverage(ctx context.Context, q db.Executor, po, poItem int64) (received, cost, open string, err error) {
	err = q.QueryRow(ctx, `SELECT received_qty::text, received_cost::text, open_qty::text
		FROM fn_po_line_coverage($1) WHERE line_id = $2`, po, poItem).Scan(&received, &cost, &open)
	return
}

// attachReceipt gives a nota its file.
func attachReceipt(ctx context.Context, q db.Executor, id int64) (v int32, err error) {
	err = q.QueryRow(ctx, `UPDATE purchases SET receipt_object_key = 'purchases/' || id || '/uji.pdf'
		WHERE id = $1 RETURNING row_version`, id).Scan(&v)
	return
}

// saveReceived saves, attaches, then receives.
func saveReceived(ctx context.Context, r *purchases.Repo, q db.Executor, in purchases.Input) (int64, error) {
	id, err := r.Save(ctx, 0, 0, in, seedUser)
	if err != nil {
		return 0, err
	}
	return id, receive(ctx, r, q, id)
}

// versionOf reads a row version.
func versionOf(ctx context.Context, q db.Executor, id int64) (v int32, err error) {
	err = q.QueryRow(ctx, `SELECT row_version FROM purchases WHERE id = $1`, id).Scan(&v)
	return
}
