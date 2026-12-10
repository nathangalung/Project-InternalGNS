package purchaseorders_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

func boolPtr(b bool) *bool { return &b }

// Ubah PO sets the shipping PPN.
func TestRepo_UpdateItems_ShippingPPN(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, poID := acceptedQuotationWithPO(t, tx)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	lines, err := repo.ListItems(ctx, poID)
	require.NoError(t, err)
	line := lines[0]
	edit := func(flag *bool, ifMatch int32) {
		t.Helper()
		_, err := repo.UpdateItems(ctx, poID, purchaseorders.UpdateItemsRequest{
			DiscountPct: "0", ShippingAddress: strPtr("Gudang Uji"), ShippingCost: strPtr("50000"),
			ShippingPPN: flag,
			Items: []purchaseorders.UpdateItemsLine{{
				ID: &line.ID, QuotationItemID: line.QuotationItemID, OfferedItemID: line.OfferedItemID,
				ItemName: line.ItemName, Qty: "2", UnitID: line.UnitID, SellingPrice: "100000",
				CostPrice: line.CostPrice, VendorProductID: line.VendorProductID,
			}},
		}, seedUserID, ifMatch)
		require.NoError(t, err)
	}
	type totals struct {
		flag            bool
		dpp, ppn, grand string
	}
	read := func() (totals, int32) {
		t.Helper()
		po, err := repo.GetByID(ctx, poID)
		require.NoError(t, err)
		return totals{po.ShippingPPN, po.PoDppNilaiLain, po.PoPpnAmount, po.PoGrandTotal}, po.RowVersion
	}
	taxed := totals{true, "229166.66", "27500.00", "277500.00"}
	untaxed := totals{false, "183333.33", "22000.00", "272000.00"}

	_, version := read()
	edit(nil, version)
	got, version := read()
	assert.Equal(t, taxed, got, "shipping is taxed by default")

	edit(boolPtr(false), version)
	got, version = read()
	assert.Equal(t, untaxed, got, "products keep PPN, shipping at face value")

	edit(nil, version)
	got, version = read()
	assert.Equal(t, untaxed, got, "absent keeps the stored choice")

	edit(boolPtr(true), version)
	got, _ = read()
	assert.Equal(t, taxed, got)
}
