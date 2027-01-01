package purchases_test

import (
	"context"
	"errors"
	"regexp"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// tryExec runs sql in savepoint.
func tryExec(ctx context.Context, tx pgx.Tx, sql string, args ...any) error {
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	if _, err := sp.Exec(ctx, sql, args...); err != nil {
		_ = sp.Rollback(ctx)
		return err
	}
	return sp.Commit(ctx)
}

func sqlState(err error) string {
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		return pg.Code
	}
	return ""
}

// Filed lines stay as sold.
func TestPurchaseLines_FrozenOnceFiled(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, lines := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
		{Name: "Beli Uji Beku", Qty: "4", Price: "2000", Cost: "1000"},
	}, "")
	var item int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT offered_item_id FROM purchase_order_items WHERE id = $1`, lines[0]).Scan(&item))
	line := []testutil.PurchaseLine{{ItemID: item, Qty: "4", Price: "900", PoItemID: lines[0], PoQty: "4"}}

	for _, status := range []string{"received", "cancelled"} {
		t.Run(status, func(t *testing.T) {
			id := testutil.RecordPurchase(t, ctx, tx, status, line)
			for _, sql := range []string{
				`UPDATE purchase_lines SET unit_price = 800 WHERE purchase_id = $1`,
				`UPDATE purchase_lines SET qty = 3, po_qty = 3 WHERE purchase_id = $1`,
				`UPDATE purchase_lines SET shipping_share = 5 WHERE purchase_id = $1`,
				`DELETE FROM purchase_lines WHERE purchase_id = $1`,
			} {
				err := tryExec(ctx, tx, sql, id)
				assert.Equal(t, "P0013", sqlState(err), sql)
			}
			// Receive and Pindahkan move these.
			require.NoError(t, tryExec(ctx, tx, `UPDATE purchase_lines SET po_qty = 1 WHERE purchase_id = $1`, id))
			require.NoError(t, tryExec(ctx, tx, `UPDATE purchase_lines SET po_item_id = NULL, po_qty = NULL WHERE purchase_id = $1`, id))
		})
	}

	ordered := testutil.RecordPurchase(t, ctx, tx, "ordered", line)
	require.NoError(t, tryExec(ctx, tx, `UPDATE purchase_lines SET unit_price = 800 WHERE purchase_id = $1`, ordered))
	require.NoError(t, tryExec(ctx, tx, `DELETE FROM purchase_lines WHERE purchase_id = $1`, ordered))

	// Deleted nota takes lines.
	received := testutil.RecordPurchase(t, ctx, tx, "received", line)
	require.NoError(t, tryExec(ctx, tx, `DELETE FROM purchases WHERE id = $1`, received))
}

// Nota numbers are unique per vendor.
func TestPurchases_UniqueReceiptPerVendor(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	insert := func(no, receipt, status string) error {
		return tryExec(ctx, tx, `INSERT INTO purchases (purchase_no, vendor_id, purchase_date, receipt_no, status, received_at, cancel_reason, created_by)
			VALUES ($1, $2, CURRENT_DATE, NULLIF($3, ''), $4::text, CASE WHEN $4::text = 'received' THEN NOW() END,
			        CASE WHEN $4::text = 'cancelled' THEN 'Salah catat' END, 1)`,
			no, testutil.SeedVendorID, receipt, status)
	}
	require.NoError(t, insert("PB-NOTA-1", "INV-77", "ordered"))
	assert.Equal(t, "23505", sqlState(insert("PB-NOTA-2", "inv-77", "received")))
	require.NoError(t, insert("PB-NOTA-3", "INV-77", "cancelled"))
	require.NoError(t, insert("PB-NOTA-4", "", "ordered"))
	require.NoError(t, insert("PB-NOTA-5", "", "ordered"))
}

// New POs track purchases.
func TestPurchaseOrders_NewOrderIsTracked(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	po, _ := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
		{Name: "Beli Uji Lacak", Qty: "1", Price: "2000", Cost: "1000"},
	}, "")
	var tracked bool
	require.NoError(t, tx.QueryRow(ctx, `SELECT purchase_tracked FROM purchase_orders WHERE id = $1`, po).Scan(&tracked))
	assert.True(t, tracked)
}

// Purchases share the yearly counter.
func TestNextDocNo_Purchase(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	var first, second string
	require.NoError(t, tx.QueryRow(ctx, `SELECT fn_next_doc_no('PB')`).Scan(&first))
	require.NoError(t, tx.QueryRow(ctx, `SELECT fn_next_doc_no('PB')`).Scan(&second))
	assert.Regexp(t, regexp.MustCompile(`^PB-\d{5,}/GNS/[IVX]+/\d{4}$`), first)
	assert.NotEqual(t, first, second)
}
