package quotations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
)

// The header save sets shipping PPN.
func TestUpdateHeader_ShippingPPN(t *testing.T) {
	ctx, repo, _ := newRepo(t)
	id := createWith(t, ctx, repo, quotations.CreateItem{
		RequestedName: "BOLT M8", Qty: "1", UnitID: seedUnitID, SellingPrice: "120000",
	})
	cost := "50000"
	save := func(flag *bool) {
		t.Helper()
		require.NoError(t, saveHeader(t, ctx, repo, id, quotations.HeaderRequest{
			DiscountPct: "0", ShippingCost: &cost, ShippingPPN: flag,
		}))
	}
	read := func() []string {
		t.Helper()
		d, err := repo.GetDetail(ctx, id)
		require.NoError(t, err)
		on := "taxed"
		if !d.ShippingPPN {
			on = "untaxed"
		}
		return []string{on, d.DppNilaiLain, d.PpnAmount, d.GrandTotal}
	}

	save(new(false))
	assert.Equal(t, []string{"untaxed", "110000.00", "13200.00", "183200.00"}, read())
	save(nil)
	assert.Equal(t, []string{"untaxed", "110000.00", "13200.00", "183200.00"}, read(), "absent keeps it")
	save(new(true))
	assert.Equal(t, []string{"taxed", "155833.33", "18700.00", "188700.00"}, read())
}
