package purchaseorders_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Ubah PO separates units too.
func TestRepo_UpdateItems_UnitVariant(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	poID := acceptedQuotationWithVendor(t, tx, seedCompanyID)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	var item int64
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO items (name, default_unit_id, created_by)
		VALUES ('Pulpen PO Satuan', $1, 1) RETURNING id`, testutil.UnitID(t, ctx, tx, "BOX")).Scan(&item))
	link := linkVendorItem(t, tx, insertVendor(t, tx, "CV Satuan", "Batam", true), item, "120000")
	save := func(l purchaseorders.UpdateItemsLine) purchaseorders.PurchaseOrderItem {
		t.Helper()
		_, err := repo.UpdateItems(ctx, poID, itemsWith(l), seedUserID, poVersion(t, ctx, repo, poID))
		require.NoError(t, err)
		got, err := repo.ListItems(ctx, poID)
		require.NoError(t, err)
		require.NotEmpty(t, got)
		return got[0]
	}
	line := purchaseorders.UpdateItemsLine{
		OfferedItemID: &item, VendorProductID: &link, UnitID: new(testutil.UnitID(t, ctx, tx, "PCS")), CostPrice: new("12000"),
	}

	made := save(line)
	require.NotNil(t, made.OfferedItemID)
	assert.NotEqual(t, item, *made.OfferedItemID)
	require.NotNil(t, made.VendorProductID)
	var cost, source string
	require.NoError(t, tx.QueryRow(ctx, `SELECT v.cost_price::text, s.cost_price::text
		FROM vendor_products v, vendor_products s WHERE v.id = $1 AND s.id = $2`,
		*made.VendorProductID, link).Scan(&cost, &source))
	assert.Equal(t, []string{"12000.00", "120000.00"}, []string{cost, source})

	// An older mismatched line stays.
	_, err := tx.Exec(ctx, `UPDATE purchase_order_items SET offered_item_id = $2, vendor_product_id = $3 WHERE id = $1`,
		made.ID, item, link)
	require.NoError(t, err)
	line.ID = &made.ID
	line.Qty = "3"
	assert.Equal(t, item, *save(line).OfferedItemID)
	require.NoError(t, tx.QueryRow(ctx, `SELECT cost_price::text FROM vendor_products WHERE id = $1`, link).Scan(&source))
	assert.Equal(t, "120000.00", source, "a piece price never lands")
}
