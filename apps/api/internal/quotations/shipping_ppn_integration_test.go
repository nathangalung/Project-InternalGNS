package quotations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
)

// The full save sets the shipping PPN.
func TestRepo_Update_ShippingPPN(t *testing.T) {
	ctx, repo, _ := newRepo(t)
	id, err := repo.Create(ctx, sampleCreate(), seedUserID)
	require.NoError(t, err)
	cost := "50000"
	save := func(flag *bool, ifMatch int32) {
		t.Helper()
		_, err := repo.Update(ctx, id, quotations.UpdateRequest{
			DiscountPct: "0", ShippingCost: &cost, ShippingPPN: flag,
			Items: []quotations.CreateItem{{
				RequestedName: "BOLT M8", Qty: "1", UnitID: seedUnitID, SellingPrice: "120000",
			}},
		}, seedUserID, ifMatch)
		require.NoError(t, err)
	}
	read := func() ([]string, int32) {
		t.Helper()
		d, err := repo.GetDetail(ctx, id)
		require.NoError(t, err)
		on := "taxed"
		if !d.ShippingPPN {
			on = "untaxed"
		}
		return []string{on, d.DppNilaiLain, d.PpnAmount, d.GrandTotal}, d.RowVersion
	}

	_, version := read()
	save(boolPtr(false), version)
	got, version := read()
	assert.Equal(t, []string{"untaxed", "110000.00", "13200.00", "183200.00"}, got)
	save(nil, version)
	got, version = read()
	assert.Equal(t, []string{"untaxed", "110000.00", "13200.00", "183200.00"}, got, "absent keeps it")
	save(boolPtr(true), version)
	got, _ = read()
	assert.Equal(t, []string{"taxed", "155833.33", "18700.00", "188700.00"}, got)
}
