package invoices_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Steps billed, Pengganti too.
func TestDiscountSteps_InvoiceAndPengganti(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	store := testutil.Store(t)
	qrepo := quotations.NewRepo(tx, store)
	addr := "Kapal Uji"
	qid, err := qrepo.Create(ctx, quotations.CreateRequest{
		ValidityDays: testutil.Validity(), CompanyClientID: seedCompanyID,
		DiscountPct: "0", DiscountSteps: []validate.DiscountStep{{Kind: "pct", Value: "10"}, {Kind: "nominal", Value: "100.01"}},
		Items: testutil.OfferLines(t, ctx, tx, []quotations.CreateItem{
			{RequestedName: "TALI TAMBAT", Qty: "1.5", UnitID: seedUnitID, SellingPrice: "3333.33", ShipDestination: &addr},
			{RequestedName: "SEGEL KARET", Qty: "2", UnitID: seedUnitID, SellingPrice: "2500", ShipDestination: &addr},
		}),
	}, seedUserID)
	require.NoError(t, err)
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "sent", nil, seedUserID))
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "accepted", nil, seedUserID))
	porepo := purchaseorders.NewRepo(tx, store)
	po, err := porepo.GetByQuotation(ctx, qid)
	require.NoError(t, err)
	attachPOFile(ctx, t, porepo, po.ID)
	testutil.EnterPONumber(t, ctx, tx, po.ID)
	require.NoError(t, porepo.Transition(ctx, po.ID, purchaseorders.StatusOnProgress, "", seedUserID))
	require.NoError(t, porepo.Transition(ctx, po.ID, purchaseorders.StatusDelivered, "", seedUserID))

	irepo := invoices.NewRepo(tx, store)
	check := func(inv invoices.InvoiceDetail) {
		t.Helper()
		assert.Equal(t, []validate.DiscountStep{
			{Kind: "pct", Value: "10.00", Amount: "1000.00"},
			{Kind: "nominal", Value: "100.01", Amount: "100.01"},
		}, inv.DiscountSteps)
		assert.Nil(t, inv.DiscountPct, "no single percent for steps")
		assert.Equal(t, "1100.01", *inv.TotalDiscount)
		assert.Equal(t, "8899.99", *inv.Dpp)
		assert.Equal(t, "8158.33", *inv.DppNilaiLain)
		assert.Equal(t, "979.00", *inv.PpnAmount)
		assert.Equal(t, "9878.99", *inv.Total)
		items, err := irepo.ListItems(ctx, inv.ID)
		require.NoError(t, err)
		prices := make([]string, 0, len(items))
		dpps := make([]string, 0, len(items))
		for _, it := range items {
			prices = append(prices, it.UnitPrice)
			dpps = append(dpps, *it.Dpp)
		}
		assert.Equal(t, []string{"2966.66", "2225.00"}, prices, "net unit price per line")
		assert.Equal(t, []string{"4449.99", "4450.00"}, dpps)
	}
	inv, err := irepo.GetDetailByQuotation(ctx, qid)
	require.NoError(t, err)
	check(inv)

	// One row per step.
	items, err := irepo.ListItems(ctx, inv.ID)
	require.NoError(t, err)
	h := invoices.NewExportHandler(irepo, pdfgen.NewRenderer(t.TempDir()), deps.PdfSettings{})
	totals := h.PDFTotalsForTest(inv, items)
	assert.Equal(t, []pdfgen.DiscountRow{{Pct: "10", Amount: "Rp1.000"}, {Amount: "Rp100,01"}}, totals.Discounts)

	// Coretax files gross less share.
	rec := exportCoretaxXML(t, tx, inv.ID)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	body := rec.Body.String()
	assert.True(t, strings.Contains(body, "<TotalDiscount>550.01</TotalDiscount>") ||
		strings.Contains(body, "<TotalDiscount>550.00</TotalDiscount>"), body)

	note := "Salah alamat"
	require.NoError(t, irepo.ChangeStatus(ctx, inv.ID, invoices.ChangeStatusRequest{
		Status: invoices.StatusCancelled, Note: &note,
	}, seedUserID))
	next, err := irepo.Replace(ctx, inv.ID, seedUserID)
	require.NoError(t, err)
	check(next)
}
