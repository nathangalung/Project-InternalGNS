package purchaseorders_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Per-line rounding matches the invoice.
func TestRepo_PoTotals_MatchCreatedInvoice(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	qID, poID := acceptedQuotationWithPO(t, tx)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))

	addr := "Tanjung Priok"
	shipCost := "125000.55"
	_, err := repo.UpdateItems(ctx, poID, purchaseorders.UpdateItemsRequest{
		DiscountPct:     "7",
		ShippingAddress: &addr,
		ShippingCost:    &shipCost,
		Items: []purchaseorders.UpdateItemsLine{
			sourced(purchaseorders.UpdateItemsLine{
				ItemName: "Drift A", Qty: "3", UnitID: new(seedUnitID), SellingPrice: "333333.33",
			}, "200000"),
			sourced(purchaseorders.UpdateItemsLine{
				ItemName: "Drift B", Qty: "7", UnitID: new(seedUnitID), SellingPrice: "99999.99",
			}, "50000.05"),
		},
	}, seedUserID, poVersion(t, ctx, repo, poID))
	require.NoError(t, err)
	// Delivery only, so shipping bills.
	_, err = tx.Exec(ctx, `UPDATE items SET kind = 'delivery' WHERE id = 1`)
	require.NoError(t, err)

	po, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	assert.Equal(t, "7.00", po.DiscountPct)

	require.NoError(t, repo.UpdateFile(ctx, poID, testPOFile, seedUserID))
	require.NoError(t, repo.Transition(ctx, poID, purchaseorders.StatusOnProgress, "", seedUserID))
	require.NoError(t, repo.Transition(ctx, poID, purchaseorders.StatusDelivered, "", seedUserID))

	var dpp, dnl, ppn, total, discount string
	require.NoError(t, tx.QueryRow(ctx, `
		SELECT dpp::text, other_tax_base::text, ppn_amount::text,
		       total::text, total_discount::text
		FROM invoices WHERE quotation_id = $1`, qID).
		Scan(&dpp, &dnl, &ppn, &total, &discount))

	assert.Equal(t, dpp, po.PoSubtotal, "po subtotal is the invoice DPP")
	assert.Equal(t, dnl, po.PoOtherTaxBase)
	assert.Equal(t, ppn, po.PoPpnAmount)
	assert.Equal(t, total, po.PoGrandTotal)
	assert.Equal(t, discount, po.PoTotalDiscount)
}

// Profit is net of discount.
func TestRepo_PoTotalProfit_IsNetOfDiscount(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, poID := acceptedQuotationWithPO(t, tx)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))

	_, err := repo.UpdateItems(ctx, poID, purchaseorders.UpdateItemsRequest{
		DiscountPct: "10",
		Items: []purchaseorders.UpdateItemsLine{{
			ItemName: "Discounted", Qty: "2", UnitID: new(seedUnitID),
			SellingPrice: "100000", CostPrice: new("60000"),
		}},
	}, seedUserID, poVersion(t, ctx, repo, poID))
	require.NoError(t, err)

	po, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	// Sold 180000 minus 120000 cost.
	assert.Equal(t, "60000.00", po.PoTotalProfit)
	assert.Equal(t, "200000.00", po.PoProductTotal)
}
