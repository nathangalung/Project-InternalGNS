package invoices_test

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

type kindLine struct {
	name, kind, qty, price string
}

// invoiceFor delivers lines, reads the invoice.
func invoiceFor(t *testing.T, tx pgx.Tx, lines []kindLine, shipping, pct string, steps []validate.DiscountStep) (invoices.InvoiceDetail, []invoices.InvoiceItem) {
	t.Helper()
	ctx := context.Background()
	store := testutil.Store(t)
	items := make([]quotations.CreateItem, len(lines))
	for i, l := range lines {
		var id int64
		require.NoError(t, tx.QueryRow(ctx, `
			INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
			VALUES ($1, $2, $3, 1, 1) RETURNING id`, l.name, seedUnitID, l.kind).Scan(&id))
		items[i] = quotations.CreateItem{
			RequestedName: l.name, Qty: qtyOnQuote(l.qty), UnitID: seedUnitID, SellingPrice: l.price, OfferedItemID: &id,
		}
	}
	addr := "Gudang Uji"
	req := quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: seedCompanyID,
		DiscountPct:     pct,
		DiscountSteps:   steps,
		ShippingAddress: &addr,
		Items:           testutil.OfferLines(t, ctx, tx, items),
	}
	if shipping != "" {
		req.ShippingCost = &shipping
	}
	qrepo := quotations.NewRepo(tx, store)
	qid, err := qrepo.Create(ctx, req, seedUserID)
	require.NoError(t, err)
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "sent", nil, seedUserID))
	require.NoError(t, qrepo.ChangeStatus(ctx, qid, "accepted", nil, seedUserID))

	porepo := purchaseorders.NewRepo(tx, store)
	po, err := porepo.GetByQuotation(ctx, qid)
	require.NoError(t, err)
	// Ubah PO may set a line to 0.
	for _, l := range lines {
		if l.qty == "0" {
			_, err := tx.Exec(ctx, `UPDATE purchase_order_items SET qty = 0 WHERE po_id = $1 AND item_name = $2`, po.ID, l.name)
			require.NoError(t, err)
		}
	}
	attachPOFile(ctx, t, porepo, po.ID)
	testutil.EnterPONumber(t, ctx, tx, po.ID)
	require.NoError(t, porepo.Transition(ctx, po.ID, purchaseorders.StatusOnProgress, "", seedUserID))
	require.NoError(t, porepo.Transition(ctx, po.ID, purchaseorders.StatusDelivered, "", seedUserID))

	irepo := invoices.NewRepo(tx, store)
	inv, err := irepo.GetDetailByQuotation(ctx, qid)
	require.NoError(t, err)
	got, err := irepo.ListItems(ctx, inv.ID)
	require.NoError(t, err)
	return inv, got
}

// billed names each line with its kind.
func billed(items []invoices.InvoiceItem) map[string]string {
	out := map[string]string{}
	for _, it := range items {
		out[it.ItemName] = *it.GoodsOrService
	}
	return out
}

// Delivery bills only on its own.
func TestCreateInvoice_BillsDeliveryOnlyAlone(t *testing.T) {
	tests := []struct {
		name     string
		lines    []kindLine
		shipping string
		want     map[string]string
		dpp      string
	}{
		{
			name: "goods leave delivery and shipping out, service stays",
			lines: []kindLine{
				{"Barang Uji", "goods", "2", "100000"},
				{"Ongkir Uji", "delivery", "1", "50000"},
				{"Kalibrasi Uji", "service", "1", "30000"},
			},
			shipping: "20000",
			want:     map[string]string{"Barang Uji": "B", "Kalibrasi Uji": "J"},
			dpp:      "230000.00",
		},
		{
			name:     "service alone leaves shipping out",
			lines:    []kindLine{{"Jasa Pasang Uji", "service", "1", "40000"}},
			shipping: "20000",
			want:     map[string]string{"Jasa Pasang Uji": "J"},
			dpp:      "40000.00",
		},
		{
			name:     "delivery alone bills with shipping",
			lines:    []kindLine{{"Ongkir Saja", "delivery", "1", "50000"}},
			shipping: "20000",
			want:     map[string]string{"Ongkir Saja": "J", "SHIPPING - Gudang Uji": "J"},
			dpp:      "70000.00",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, tx := testutil.BeginTx(t)
			inv, items := invoiceFor(t, tx, tt.lines, tt.shipping, "0", nil)
			assert.Equal(t, tt.want, billed(items))
			assert.Equal(t, tt.dpp, *inv.Dpp)
		})
	}
}

// Discounts follow only the billed lines.
func TestCreateInvoice_DiscountOnBilledLines(t *testing.T) {
	lines := []kindLine{
		{"Barang Diskon", "goods", "1", "100000"},
		{"Ongkir Diskon", "delivery", "1", "100000"},
	}

	t.Run("percent keeps its rate", func(t *testing.T) {
		_, tx := testutil.BeginTx(t)
		inv, _ := invoiceFor(t, tx, lines, "", "10", nil)
		assert.Equal(t, "90000.00", *inv.Dpp)
		assert.Equal(t, "10000.00", *inv.TotalDiscount)
		assert.Empty(t, inv.DiscountSteps)
	})

	t.Run("steps print the billed total", func(t *testing.T) {
		_, tx := testutil.BeginTx(t)
		steps := []validate.DiscountStep{
			{Kind: validate.DiscountPct, Value: "10"},
			{Kind: validate.DiscountNominal, Value: "20000"},
		}
		inv, _ := invoiceFor(t, tx, lines, "", "0", steps)
		// From 200.000 less 20.000 twice, halved.
		assert.Equal(t, "80000.00", *inv.Dpp)
		assert.Equal(t, "20000.00", *inv.TotalDiscount)
		require.Len(t, inv.DiscountSteps, 1)
		assert.Equal(t, validate.DiscountNominal, inv.DiscountSteps[0].Kind)
		assert.Equal(t, "20000.00", inv.DiscountSteps[0].Amount)
	})
}

// qtyOnQuote quotes a 0 line as 1.
func qtyOnQuote(qty string) string {
	if qty == "0" {
		return "1"
	}
	return qty
}

// Regression: INV-00134 and INV-00139, Persen on goods.
func TestCoretaxExport_PercentUnitOnGoodsFilesOther(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	inv, _ := invoiceFor(t, tx, []kindLine{{"SAND FINE UJI", "goods", "4", "60000"}}, "", "0", nil)
	_, err := tx.Exec(ctx, `UPDATE invoice_items SET unit_id = u.id, unit_code = u.code
		FROM units u WHERE u.code = 'PCT' AND invoice_id = $1 AND line_type = 'product'`, inv.ID)
	require.NoError(t, err)

	rec := exportCoretaxXML(t, tx, inv.ID)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	body := rec.Body.String()
	assert.NotContains(t, body, "<Unit>UM.0029</Unit>")
	assert.Contains(t, body, "<Opt>A</Opt>")
	assert.Contains(t, body, "<Unit>UM.0033</Unit>")
}

// Regression: INV-00130, delivery filed as goods.
func TestCoretaxExport_DeliveryOnlyFilesAsService(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	inv, _ := invoiceFor(t, tx, []kindLine{{"Delivery to Pelabuhan Uji", "delivery", "1", "750000"}}, "", "0", nil)

	rec := exportCoretaxXML(t, tx, inv.ID)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	body := rec.Body.String()
	assert.Contains(t, body, "<Name>Delivery to Pelabuhan Uji</Name>")
	assert.NotContains(t, body, "<Opt>A</Opt>", "no goods line")
	assert.Equal(t, strings.Count(body, "<GoodService>"), strings.Count(body, "<Opt>B</Opt>"))
}

// A corrected kind reaches only the replacement.
func TestReplace_BillsCorrectedKind(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	inv, before := invoiceFor(t, tx, []kindLine{{"Kalibrasi Salah Jenis", "goods", "1", "30000"}}, "", "0", nil)
	require.Equal(t, map[string]string{"Kalibrasi Salah Jenis": "B"}, billed(before))
	_, err := tx.Exec(ctx, `UPDATE items SET kind = 'service' WHERE name = 'Kalibrasi Salah Jenis'`)
	require.NoError(t, err)

	repo := invoices.NewRepo(tx, testutil.Store(t))
	require.NoError(t, repo.ChangeStatus(ctx, inv.ID, move(invoices.StatusCancelled), seedUserID))
	replacement, err := repo.Replace(ctx, inv.ID, seedUserID)
	require.NoError(t, err)
	got, err := repo.ListItems(ctx, replacement.ID)
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"Kalibrasi Salah Jenis": "J"}, billed(got))
	kept, err := repo.ListItems(ctx, inv.ID)
	require.NoError(t, err)
	assert.Equal(t, before, kept, "the filed invoice stays as it was")
}
