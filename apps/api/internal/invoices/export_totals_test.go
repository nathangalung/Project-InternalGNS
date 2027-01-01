package invoices_test

import (
	"context"
	"strconv"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Discounted line plus shipping line.
func discountedPOWithInvoice(t *testing.T, tx pgx.Tx) int64 {
	t.Helper()
	ctx := context.Background()
	store := testutil.Store(t)

	addr := "Pelabuhan Tanjung Priok"
	cost := "50000"
	qrepo := quotations.NewRepo(tx, store)
	qid, err := qrepo.Create(ctx, quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: seedCompanyID,
		DiscountPct:     "10",
		ShippingAddress: &addr,
		ShippingCost:    &cost,
		Items: testutil.OfferLines(t, ctx, tx, []quotations.CreateItem{{
			RequestedName: "Discounted Product",
			Qty:           "3",
			UnitID:        seedUnitID,
			SellingPrice:  "100000",
		}}),
	}, seedUserID)
	require.NoError(t, err)
	// Delivery only, so shipping bills.
	testutil.MarkItemsAsDelivery(t, ctx, tx, qid)
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "sent", nil, seedUserID))
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "accepted", nil, seedUserID))

	porepo := purchaseorders.NewRepo(tx, store)
	po, err := porepo.GetByQuotation(ctx, qid)
	require.NoError(t, err)
	attachPOFile(ctx, t, porepo, po.ID)
	require.NoError(t, porepo.Transition(ctx, po.ID, purchaseorders.StatusOnProgress, "", seedUserID))
	require.NoError(t, porepo.Transition(ctx, po.ID, purchaseorders.StatusDelivered, "", seedUserID))

	inv, err := invoices.NewRepo(tx, store).GetDetailByQuotation(ctx, qid)
	require.NoError(t, err)
	return inv.ID
}

func mustF(t *testing.T, s string) float64 {
	t.Helper()
	v, err := strconv.ParseFloat(s, 64)
	require.NoError(t, err)
	return v
}

// Total - Product Discount equals Subtotal.
func TestExport_TotalsBlockBalances(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	invID := discountedPOWithInvoice(t, tx)

	store := testutil.Store(t)
	repo := invoices.NewRepo(tx, store)
	inv, err := repo.GetByID(ctx, invID)
	require.NoError(t, err)
	items, err := repo.ListItems(ctx, invID)
	require.NoError(t, err)
	require.Len(t, items, 2, "want 1 product line and 1 shipping line")

	require.NotNil(t, inv.Dpp)
	require.NotNil(t, inv.TotalDiscount)

	// Gross is per line, discount on header.
	var product, shipping invoices.InvoiceItem
	for _, it := range items {
		if it.LineType == "product" {
			product = it
		} else {
			shipping = it
		}
	}
	require.NotNil(t, product.GrossUnitPrice)
	require.NotNil(t, shipping.GrossUnitPrice)
	assert.Equal(t, 100000.0, mustF(t, *product.GrossUnitPrice))
	assert.Equal(t, 90000.0, mustF(t, product.UnitPrice), "net unit price carries the 10 percent discount")
	// Shipping is never discounted.
	assert.Equal(t, mustF(t, shipping.UnitPrice), mustF(t, *shipping.GrossUnitPrice))

	// Line amounts use gross, shipping included.
	sum := "0"
	for _, it := range items {
		gross := it.UnitPrice
		if it.GrossUnitPrice != nil {
			gross = *it.GrossUnitPrice
		}
		sum = pdfgen.BigAdd(sum, pdfgen.BigMul(it.Qty, gross))
	}
	assert.Equal(t, 350000.0, mustF(t, sum), "3 x 100000 gross plus 50000 shipping")
	assert.Equal(t, 30000.0, mustF(t, *inv.TotalDiscount), "discount of 10 percent of 300000")
	assert.Equal(t, 320000.0, mustF(t, *inv.Dpp), "net 270000 plus 50000 shipping")

	// The tax identity, on raw numerics.
	assert.InDelta(t,
		mustF(t, *inv.Dpp),
		mustF(t, sum)-mustF(t, *inv.TotalDiscount),
		0.001,
		"Total less the discount must equal DPP",
	)

	// Same figures as wired into the template.
	h := invoices.NewExportHandler(
		repo,
		pdfgen.NewRenderer(t.TempDir()),
		deps.PdfSettings{},
	)
	// Percent comes from the snapshot, never quotation.
	det, err := repo.GetDetail(ctx, invID)
	require.NoError(t, err)
	require.NotNil(t, det.DiscountPct)
	assert.Equal(t, "10.00", *det.DiscountPct)
	totals := h.PDFTotalsForTest(det, items)
	assert.Equal(t, pdfgen.FormatIDRCents(sum), totals.Total)
	assert.Equal(t, pdfgen.FormatIDRCents(*inv.TotalDiscount), totals.DiscountAmount)
	assert.Equal(t, pdfgen.FormatIDRCents(*inv.Dpp), totals.Subtotal)
	assert.True(t, totals.HasDiscount, "a real discount must print a Product Discount row")
	assert.Equal(t, "10", totals.DiscountPct)

	// Lines print gross, not net.
	assert.Contains(t, totals.LineUnitPrices, pdfgen.FormatIDRCents("100000"))
	assert.NotContains(t, totals.LineUnitPrices, pdfgen.FormatIDRCents("90000"))
}

// Historical rows have no gross, use net.
func TestExport_TotalsBlock_NoDiscountHidesRow(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, _, invID := deliveredPOWithInvoice(t, tx)

	store := testutil.Store(t)
	repo := invoices.NewRepo(tx, store)
	inv, err := repo.GetByID(ctx, invID)
	require.NoError(t, err)
	items, err := repo.ListItems(ctx, invID)
	require.NoError(t, err)

	require.NotNil(t, inv.TotalDiscount)
	assert.Equal(t, 0.0, mustF(t, *inv.TotalDiscount))

	h := invoices.NewExportHandler(
		repo,
		pdfgen.NewRenderer(t.TempDir()),
		deps.PdfSettings{},
	)
	det, err := repo.GetDetail(ctx, invID)
	require.NoError(t, err)
	assert.Nil(t, det.DiscountPct, "no discount, no percent")
	totals := h.PDFTotalsForTest(det, items)
	assert.False(t, totals.HasDiscount, "a 0 discount must not print a Product Discount row")
	assert.Equal(t, pdfgen.FormatIDRCents(*inv.Dpp), totals.Subtotal)
	assert.Equal(t, totals.Subtotal, totals.Total, "no discount means both agree")
}

// The PDF prints sen, matching Coretax VAT.
func TestExport_PrintsSen(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	s := func(v string) *string { return &v }
	inv := invoices.Invoice{
		Dpp:           s("5000.95"),
		OtherTaxBase:  s("4584.20"),
		PpnAmount:     s("550.10"),
		Total:         s("5551.05"),
		TotalDiscount: s("0.00"),
	}
	items := []invoices.InvoiceItem{
		{LineType: "product", ItemName: "Tali", Qty: "1", UnitPrice: "5000.95"},
	}

	got := newExportHandler(t, tx).PDFTotalsForTest(invoices.InvoiceDetail{Invoice: inv}, items)
	assert.Equal(t, "Rp5.000,95", got.Total)
	assert.Equal(t, "Rp5.000,95", got.Subtotal)
	assert.Equal(t, "Rp4.584,20", got.OtherTaxBase)
	assert.Equal(t, "Rp550,10", got.PPN)
	assert.Equal(t, "Rp5.551,05", got.GrandTotal)
	assert.Equal(t, []string{"Rp5.000,95"}, got.LineUnitPrices)
	assert.Equal(t, []string{"Rp5.000,95"}, got.LineAmounts)
}

// Fractional qty rounds half away like Postgres.
func TestExport_FractionalQtyMatchesDPP(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	store := testutil.Store(t)

	qrepo := quotations.NewRepo(tx, store)
	qid, err := qrepo.Create(ctx, quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: seedCompanyID,
		DiscountPct:     "0",
		Items: testutil.OfferLines(t, ctx, tx, []quotations.CreateItem{{
			RequestedName: "Tali Tambang",
			Qty:           "2.5",
			UnitID:        seedUnitID,
			SellingPrice:  "1234.57",
		}}),
	}, seedUserID)
	require.NoError(t, err)
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "sent", nil, seedUserID))
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "accepted", nil, seedUserID))

	porepo := purchaseorders.NewRepo(tx, store)
	po, err := porepo.GetByQuotation(ctx, qid)
	require.NoError(t, err)
	attachPOFile(ctx, t, porepo, po.ID)
	require.NoError(t, porepo.Transition(ctx, po.ID, purchaseorders.StatusOnProgress, "", seedUserID))
	require.NoError(t, porepo.Transition(ctx, po.ID, purchaseorders.StatusDelivered, "", seedUserID))

	repo := invoices.NewRepo(tx, store)
	inv, err := repo.GetDetailByQuotation(ctx, qid)
	require.NoError(t, err)
	items, err := repo.ListItems(ctx, inv.ID)
	require.NoError(t, err)
	require.NotNil(t, inv.Dpp)
	assert.Equal(t, 3086.43, mustF(t, *inv.Dpp), "Postgres rounds half away from 0")

	got := newExportHandler(t, tx).PDFTotalsForTest(invoices.InvoiceDetail{Invoice: inv.Invoice}, items)
	assert.False(t, got.HasDiscount, "no discount, no Product Discount row")
	assert.Equal(t, []string{"Rp3.086,43"}, got.LineAmounts)
	assert.Equal(t, "Rp3.086,43", got.Total)
	assert.Equal(t, got.Subtotal, got.Total, "Total less the discount must equal Subtotal")
}
