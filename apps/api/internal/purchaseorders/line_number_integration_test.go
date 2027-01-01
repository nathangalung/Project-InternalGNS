package purchaseorders_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// An unoffered request leaves no gap.
func TestCreatePurchaseOrder_NumbersLinesWithoutGap(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	first, _ := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
		{Name: "Tali Nomor Uji", Qty: "1", Price: "9000", Cost: "5000"},
		{Name: "Cat Nomor Uji", Qty: "1", Price: "9000", Cost: "5000"},
		{Name: "Mur Nomor Uji", Qty: "1", Price: "9000", Cost: "5000"}}, "1000")
	var quotation, po int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT quotation_id FROM purchase_orders WHERE id = $1`, first).Scan(&quotation))
	for _, sql := range []string{
		`DELETE FROM po_status_history WHERE po_id IN (SELECT id FROM purchase_orders WHERE quotation_id = $1)`,
		`DELETE FROM purchase_order_items WHERE po_id IN (SELECT id FROM purchase_orders WHERE quotation_id = $1)`,
		`DELETE FROM purchase_orders WHERE quotation_id = $1`,
		`UPDATE quotation_items SET is_available = FALSE WHERE quotation_id = $1 AND line_number = 1`,
	} {
		_, err := tx.Exec(ctx, sql, quotation)
		require.NoError(t, err)
	}
	require.NoError(t, tx.QueryRow(ctx, `SELECT fn_create_purchase_order($1, 1)`, quotation).Scan(&po))
	var got []string
	require.NoError(t, tx.QueryRow(ctx, `SELECT array_agg(line_number || ' ' || item_type ORDER BY line_number)
		FROM purchase_order_items WHERE po_id = $1`, po).Scan(&got))
	assert.Equal(t, []string{"1 product", "2 product", "3 shipping"}, got)
}
