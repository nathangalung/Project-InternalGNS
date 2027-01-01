package invoices_test

import (
	"context"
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
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Untaxed shipping flows from quotation to Pengganti.
func TestShippingPPN_FollowsQuotationToInvoice(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	store := testutil.Store(t)
	qrepo := quotations.NewRepo(tx, store)
	off := false
	cost := "50000"
	addr := "Gudang Uji"
	qid, err := qrepo.Create(ctx, quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: seedCompanyID,
		DiscountPct:     "10",
		ShippingAddress: &addr,
		ShippingCost:    &cost,
		ShippingPPN:     &off,
		Items: testutil.OfferLines(t, ctx, tx, []quotations.CreateItem{{
			RequestedName: "Ongkir Tanpa PPN", Qty: "2", UnitID: seedUnitID, SellingPrice: "100000",
		}}),
	}, seedUserID)
	require.NoError(t, err)
	// Delivery only, so shipping bills.
	testutil.MarkItemsAsDelivery(t, ctx, tx, qid)

	// Products 180.000 net, shipping 50.000 untaxed.
	d, err := qrepo.GetDetail(ctx, qid)
	require.NoError(t, err)
	assert.True(t, d.PPNEnabled)
	assert.False(t, d.ShippingPPN)
	assert.Equal(t, "165000.00", d.OtherTaxBase)
	assert.Equal(t, "19800.00", d.PpnAmount)
	assert.Equal(t, "249800.00", d.GrandTotal)

	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "sent", nil, seedUserID))
	revID, err := qrepo.Revise(ctx, qid, nil, seedUserID)
	require.NoError(t, err)
	rev, err := qrepo.GetDetail(ctx, revID)
	require.NoError(t, err)
	assert.False(t, rev.ShippingPPN, "the revision keeps the choice")
	assert.Equal(t, "249800.00", rev.GrandTotal)

	require.NoError(t, qrepo.ChangeStatus(ctx, revID, "sent", nil, seedUserID))
	require.NoError(t, qrepo.ChangeStatus(ctx, revID, "accepted", nil, seedUserID))
	porepo := purchaseorders.NewRepo(tx, store)
	po, err := porepo.GetByQuotation(ctx, revID)
	require.NoError(t, err)
	assert.False(t, po.ShippingPPN)
	assert.Equal(t, "165000.00", po.PoOtherTaxBase)
	assert.Equal(t, "19800.00", po.PoPpnAmount)
	assert.Equal(t, "249800.00", po.PoGrandTotal)

	attachPOFile(ctx, t, porepo, po.ID)
	testutil.EnterPONumber(t, ctx, tx, po.ID)
	require.NoError(t, porepo.Transition(ctx, po.ID, purchaseorders.StatusOnProgress, "", seedUserID))
	require.NoError(t, porepo.Transition(ctx, po.ID, purchaseorders.StatusDelivered, "", seedUserID))

	irepo := invoices.NewRepo(tx, store)
	check := func(inv invoices.InvoiceDetail) {
		t.Helper()
		assert.False(t, inv.ShippingPPN)
		assert.Equal(t, "230000.00", *inv.Dpp, "the sub total keeps shipping")
		assert.Equal(t, "165000.00", *inv.OtherTaxBase)
		assert.Equal(t, "19800.00", *inv.PpnAmount)
		assert.Equal(t, "249800.00", *inv.Total)
		items, err := irepo.ListItems(ctx, inv.ID)
		require.NoError(t, err)
		for _, it := range items {
			taxed := it.LineType == "product"
			assert.Equal(t, taxed, *it.PpnRate != "0.00", "%s rate", it.LineType)
			assert.Equal(t, taxed, *it.PpnAmount != "0.00", "%s PPN", it.LineType)
		}
	}
	inv, err := irepo.GetDetailByQuotation(ctx, revID)
	require.NoError(t, err)
	check(inv)

	// The PDF names the untaxed shipping row.
	items, err := irepo.ListItems(ctx, inv.ID)
	require.NoError(t, err)
	h := invoices.NewExportHandler(irepo, pdfgen.NewRenderer(t.TempDir()), deps.PdfSettings{})
	totals := h.PDFTotalsForTest(inv, items)
	assert.Equal(t, "Rp165.000", totals.OtherTaxBase)
	assert.Equal(t, "Rp249.800", totals.GrandTotal)
	assert.Equal(t, "SHIPPING - Gudang Uji"+pdfgen.UntaxedShipping, totals.LineNames[len(totals.LineNames)-1])

	rec := exportCoretaxXML(t, tx, inv.ID)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	body := rec.Body.String()
	assert.Equal(t, 1, strings.Count(body, "<GoodService>"), "only the product is filed")
	assert.NotContains(t, body, "SHIPPING")

	note := "Salah alamat"
	require.NoError(t, irepo.ChangeStatus(ctx, inv.ID, invoices.ChangeStatusRequest{
		Status: invoices.StatusCancelled, Note: &note,
	}, seedUserID))
	next, err := irepo.Replace(ctx, inv.ID, seedUserID)
	require.NoError(t, err)
	check(next)
}

// The header switches shipping PPN on and off.
func TestShippingPPN_HeaderToggles(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	qrepo := quotations.NewRepo(tx, testutil.Store(t))
	cost := "50000"
	qid, err := qrepo.Create(ctx, quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: seedCompanyID,
		DiscountPct:     "0",
		ShippingCost:    &cost,
		Items: testutil.OfferLines(t, ctx, tx, []quotations.CreateItem{{
			RequestedName: "Ongkir Kena PPN", Qty: "1", UnitID: seedUnitID, SellingPrice: "120000",
		}}),
	}, seedUserID)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `INSERT INTO quotation_edit_locks (quotation_id, part, user_id, expires_at)
		VALUES ($1, 'header', $2, NOW() + INTERVAL '2 minutes')`, qid, seedUserID)
	require.NoError(t, err)
	totals := func() []string {
		d, err := qrepo.GetDetail(context.Background(), qid)
		require.NoError(t, err)
		on := "taxed"
		if !d.ShippingPPN {
			on = "untaxed"
		}
		return []string{on, d.OtherTaxBase, d.PpnAmount, d.GrandTotal}
	}
	header := func(ppn, ship *bool) {
		t.Helper()
		require.NoError(t, qrepo.UpdateHeader(ctx, qid, quotations.HeaderRequest{
			DiscountPct: "0", ShippingCost: &cost, PPNEnabled: ppn, ShippingPPN: ship,
		}, seedUserID))
	}
	yes, no := true, false

	// 110.000 + 45.833,33 base, per line rounding.
	assert.Equal(t, []string{"taxed", "155833.33", "18700.00", "188700.00"}, totals())
	header(nil, &no)
	assert.Equal(t, []string{"untaxed", "110000.00", "13200.00", "183200.00"}, totals())
	header(nil, nil)
	assert.Equal(t, []string{"untaxed", "110000.00", "13200.00", "183200.00"}, totals(), "absent keeps it")
	header(&no, nil)
	assert.Equal(t, []string{"untaxed", "0.00", "0.00", "170000.00"}, totals(), "no PPN taxes nothing")
	header(&yes, &yes)
	assert.Equal(t, []string{"taxed", "155833.33", "18700.00", "188700.00"}, totals())
}

// The insert fallback leaves untaxed shipping out.
func TestShippingPPN_InsertTaxDefault(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	for _, tc := range []struct {
		ppn, ship       bool
		dpp, tax, grand string
	}{
		{true, true, "155833.33", "18700.00", "188700.00"},
		{true, false, "110000.00", "13200.00", "183200.00"},
		{false, true, "0.00", "0.00", "170000.00"},
	} {
		var dpp, tax, grand string
		err := tx.QueryRow(ctx, `
			INSERT INTO quotations (quotation_no, version, company_client_id, company_client_name,
				status, discount_pct, product_total, total, total_discount,
				ppn_enabled, shipping_ppn, created_by, updated_by)
			VALUES ('Q-UJI-' || gen_random_uuid(), 1, $1, 'Uji', 'draft', 0, 120000, 170000, 0, $2, $3, $4, $4)
			RETURNING other_tax_base::text, ppn_amount::text, grand_total::text`,
			seedCompanyID, tc.ppn, tc.ship, seedUserID).Scan(&dpp, &tax, &grand)
		require.NoError(t, err)
		assert.Equal(t, []string{tc.dpp, tc.tax, tc.grand}, []string{dpp, tax, grand}, "ppn %v ship %v", tc.ppn, tc.ship)
	}
}
