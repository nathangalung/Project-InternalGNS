package purchaseorders_test

import (
	"fmt"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// A changed harga beli updates the catalog.
func TestHandler_UpdateItems_SyncsCatalogPrice(t *testing.T) {
	ctx, tx, srv := txServer(t)
	_, poID := acceptedQuotationWithPO(t, tx)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	stored, err := repo.ListItems(ctx, poID)
	require.NoError(t, err)
	var line purchaseorders.PurchaseOrderItem
	for _, l := range stored {
		if l.ItemType == "product" && l.VendorProductID != nil {
			line = l
		}
	}
	require.NotNil(t, line.VendorProductID, "the fixture links a vendor")

	catalog := func() (string, string) {
		var cost, quoted string
		require.NoError(t, tx.QueryRow(ctx,
			`SELECT cost_price::text, COALESCE(last_quoted_at::text, '') FROM vendor_products WHERE id = $1`,
			*line.VendorProductID).Scan(&cost, &quoted))
		return cost, quoted
	}
	save := func(cost string) {
		po, err := repo.GetByID(ctx, poID)
		require.NoError(t, err)
		res := testutil.DoJSON(t, srv, http.MethodPut, fmt.Sprintf("/purchase-orders/%d/items", poID),
			purchaseorders.UpdateItemsRequest{
				DiscountPct: po.DiscountPct,
				Items: []purchaseorders.UpdateItemsLine{{
					ID: &line.ID, QuotationItemID: line.QuotationItemID, OfferedItemID: line.OfferedItemID,
					ItemName: line.ItemName, Qty: line.Qty, UnitID: line.UnitID,
					SellingPrice: line.SellingPrice, CostPrice: &cost, VendorProductID: line.VendorProductID,
				}},
			}, map[string]string{"If-Match": strconv.Itoa(int(po.RowVersion))})
		res.Body.Close()
		require.Equal(t, http.StatusOK, res.StatusCode)
	}

	// The quotation save dated it.
	_, err = tx.Exec(ctx, `UPDATE vendor_products SET last_quoted_at = NOW() - INTERVAL '1 day' WHERE id = $1`,
		*line.VendorProductID)
	require.NoError(t, err)
	_, before := catalog()
	save("42500")
	cost, quoted := catalog()
	assert.Equal(t, "42500.00", cost)
	assert.NotEqual(t, before, quoted, "the quote is dated")

	_, err = tx.Exec(ctx, `UPDATE vendor_products SET cost_price = 43000 WHERE id = $1`, *line.VendorProductID)
	require.NoError(t, err)
	save("42500")
	cost, _ = catalog()
	assert.Equal(t, "43000.00", cost, "an unchanged PO price leaves a newer catalog price")
}

// An unchanged save dates no price.
func TestUpdateItems_SameProductAtTwoCostsKeepsCatalogPrice(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	po, lines := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
		{Name: "Tali Uji Dua Harga", Qty: "1", Price: "9000", Cost: "1000"},
		{Name: "Tali Uji Dua Harga Lain", Qty: "1", Price: "9000", Cost: "1200"}}, "")
	_, err := tx.Exec(ctx, `UPDATE purchase_order_items b
		SET offered_item_id = a.offered_item_id, vendor_product_id = a.vendor_product_id
		FROM purchase_order_items a WHERE a.id = $1 AND b.id = $2`, lines[0], lines[1])
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE vendor_products SET cost_price = 900, last_quoted_at = '2026-12-01'
		WHERE id = (SELECT vendor_product_id FROM purchase_order_items WHERE id = $1)`, lines[0])
	require.NoError(t, err)

	for _, tc := range []struct{ name, second, want string }{
		{"nothing changed", "1200", "900.00"},
		{"a changed price", "1300", "1300.00"},
	} {
		_, err = tx.Exec(ctx, `SELECT fn_update_po_items($1, 1, 0, NULL, 'Gudang Uji', NULL, 0,
			(SELECT jsonb_agg(jsonb_build_object('id', id, 'offeredItemId', offered_item_id, 'unitId', unit_id,
				'vendorProductId', vendor_product_id, 'itemName', item_name, 'qty', qty, 'sellingPrice', selling_price,
				'costPrice', CASE line_number WHEN 2 THEN $2::numeric ELSE cost_price END) ORDER BY line_number)
			FROM purchase_order_items WHERE po_id = $1 AND item_type = 'product'))`, po, tc.second)
		require.NoError(t, err, tc.name)
		var got string
		require.NoError(t, tx.QueryRow(ctx, `SELECT v.cost_price::text FROM vendor_products v
			JOIN purchase_order_items i ON i.vendor_product_id = v.id WHERE i.po_id = $1 AND i.line_number = 1`, po).Scan(&got))
		assert.Equal(t, tc.want, got, tc.name)
	}
}
