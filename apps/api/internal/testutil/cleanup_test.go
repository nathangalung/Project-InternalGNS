package testutil

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Cleaner removes purchasing rows.
func TestCleaner_PurchasingRows(t *testing.T) {
	pool := Pool(t)
	ctx := context.Background()
	poID, lineIDs := AcceptedPO(t, ctx, pool, []POLine{
		{Name: "Tali Uji Bersih", Qty: "2", Price: "50000", Cost: "30000"},
	}, "")
	var qid, itemID int64
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT po.quotation_id, poi.offered_item_id FROM purchase_orders po
		JOIN purchase_order_items poi ON poi.po_id = po.id WHERE poi.id = $1`, lineIDs[0]).Scan(&qid, &itemID))

	purchaseID := RecordPurchase(t, ctx, pool, "received", []PurchaseLine{
		{ItemID: itemID, Qty: "1", Price: "30000", PoItemID: lineIDs[0], PoQty: "1"},
	})
	cost := "30000"
	PostStock(t, ctx, pool, itemID, "opening", "1", &cost, nil, nil)
	PostStock(t, ctx, pool, itemID, "take", "-1", nil, &poID, &lineIDs[0])

	c := &Cleaner{ids: map[string][]int64{}}
	c.Quotation(qid)
	c.Item(itemID)
	c.run(t)

	for _, tc := range []struct {
		name, sql string
		id        int64
	}{
		{"purchase", `SELECT count(*) FROM purchases WHERE id = $1`, purchaseID},
		{"ledger", `SELECT count(*) FROM stock_movements WHERE item_id = $1`, itemID},
		{"po", `SELECT count(*) FROM purchase_orders WHERE id = $1`, poID},
		{"item", `SELECT count(*) FROM items WHERE id = $1`, itemID},
	} {
		var n int
		require.NoError(t, pool.QueryRow(ctx, tc.sql, tc.id).Scan(&n), tc.name)
		assert.Zero(t, n, tc.name)
	}
}
