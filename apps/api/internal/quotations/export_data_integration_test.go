package quotations_test

import (
	"fmt"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
)

// cents parses a NUMERIC(15,2) string.
func cents(t *testing.T, s string) int64 {
	t.Helper()
	whole, frac, _ := strings.Cut(s, ".")
	frac = (frac + "00")[:2]
	n, err := strconv.ParseInt(whole+frac, 10, 64)
	require.NoError(t, err, "numeric %q", s)
	return n
}

// Printed column reconciles with storage.
func TestBuildPDFDocument_ReconcilesWithStoredQuotation(t *testing.T) {
	ctx, repo, tx := newRepo(t)

	shipCost, note := "150.37", "Catatan rahasia tim"
	shipAddr := "Tanjung Priok"
	req := quotations.CreateRequest{
		CompanyClientID: seedCompanyID,
		DiscountPct:     "7.5",
		ShippingAddress: &shipAddr,
		ShippingCost:    &shipCost,
		Items: []quotations.CreateItem{
			{
				RequestedName: "PUNCHING TOOL SET DIES & TABLE",
				OfferedItemID: new(seedItemID),
				Qty:           "3", UnitID: seedUnitID, SellingPrice: "1234.56", CostPrice: new("1000"),
				InternalNote: &note,
			},
			{
				// Matched but unpriced: prints as No Offer.
				RequestedName: "FIRE HOSE COUPLING",
				OfferedItemID: new(seedItemID),
				Qty:           "1", UnitID: seedUnitID, SellingPrice: "0",
			},
			{
				// Priced but unmatched: still quoted.
				RequestedName: "KABEL NYM 3x2.5",
				Qty:           "2", UnitID: seedUnitID, SellingPrice: "99.99", CostPrice: new("80"),
			},
		},
	}
	id, err := repo.Create(ctx, req, seedUserID)
	require.NoError(t, err)
	d, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)

	var offeredName string
	require.NoError(t, tx.QueryRow(ctx, "SELECT name FROM items WHERE id = $1", seedItemID).Scan(&offeredName))

	got := quotations.BuildPDFDocument(d, map[int16]string{}, "", "", "Director", time.Now())

	assert.NotContains(t, fmt.Sprintf("%+v", got), note, "Note Internal never prints")

	// Every header figure is the stored figure.
	fields := []struct{ name, got, stored string }{
		{"Total", got.Total, d.Total},
		{"TotalDiscount", got.Discounts[0].Amount, d.TotalDiscount},
		{"Subtotal", got.Subtotal, d.Subtotal},
		{"DPP", got.OtherTaxBase, d.OtherTaxBase},
		{"PPN", got.PPN, d.PpnAmount},
		{"GrandTotal", got.GrandTotal, d.GrandTotal},
	}
	for _, f := range fields {
		assert.Equal(t, pdfgen.FormatIDRCents(f.stored), f.got, f.name)
	}
	// Total minus Diskon Produk is Sub Total.
	assert.Equal(t, cents(t, d.ProductTotal)+15037, cents(t, d.Total), "Total carries the shipping line")
	assert.Equal(t,
		cents(t, d.Subtotal),
		cents(t, d.Total)-cents(t, d.TotalDiscount),
		"the printed column must add up")

	// The quoted lines sum to Total Produk.
	var quoted int64
	for i, it := range d.Items {
		if it.ItemType == "product" && got.Items[i].HasOffer {
			quoted += cents(t, it.TotalSelling)
		}
	}
	assert.Equal(t, cents(t, d.ProductTotal), quoted)

	require.Len(t, got.Items, 4)
	assert.False(t, got.Items[1].HasOffer, "the unpriced line prints as No Offer")
	assert.True(t, got.Items[2].HasOffer, "the priced unmatched line is quoted")
	// The offer prints its frozen code first.
	require.NotNil(t, d.Items[0].OfferedImpa)
	assert.Equal(t, *d.Items[0].OfferedImpa+"~- "+pdfgen.LatexEscape(offeredName), got.Items[0].Offer)
	assert.Equal(t, "KABEL NYM 3x2.5", got.Items[2].Offer)
}

// Shipping days print.
func TestBuildPDFDocument_DeliveryTimeFromStoredShipping(t *testing.T) {
	ctx, repo, _ := newRepo(t)

	req := sampleCreate()
	days := 5
	req.ShippingDays = &days
	id, err := repo.Create(ctx, req, seedUserID)
	require.NoError(t, err)
	d, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)

	got := quotations.BuildPDFDocument(d, map[int16]string{}, "", "", "Director", time.Now())
	assert.Equal(t, "5 days", got.DeliveryTime)
	assert.Equal(t, "Tanjung~Priok", got.DeliveryPlace, "the shipping address wins over the vessel")
}
