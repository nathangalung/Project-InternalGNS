package invoices_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Long unspaced line names get break points.
func TestExport_LineNamesBreakLongTokens(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	part := "GNS" + strings.Repeat("7X4Q", 14) + "Z"
	require.Len(t, part, 60)
	items := []invoices.InvoiceItem{
		{LineType: "product", ItemName: part, Qty: "1", UnitPrice: "100000"},
		{LineType: "product", ItemName: "Tali_Tambang", Qty: "2", UnitPrice: "5000"},
	}

	got := newExportHandler(t, tx).PDFTotalsForTest(invoices.InvoiceDetail{}, items).LineNames

	assert.Equal(t, []string{pdfgen.LatexBreakable(part), `Tali\_Tambang`}, got)
}

// Long destinations get break points.
func TestExport_LineDescriptionsBreakLongTokens(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	dest := "GUDANG" + strings.Repeat("TANJUNGPRIOK", 4) + "BLOKC7"
	short := "Deck & Hold #2"
	items := []invoices.InvoiceItem{
		{LineType: "product", ItemName: "Tali", Qty: "1", UnitPrice: "100000", ShipDestination: &dest},
		{LineType: "product", ItemName: "Cat", Qty: "2", UnitPrice: "5000", ShipDestination: &short},
		{LineType: "product", ItemName: "Lampu", Qty: "1", UnitPrice: "5000"},
	}

	got := newExportHandler(t, tx).PDFTotalsForTest(invoices.InvoiceDetail{}, items).LineDescriptions

	assert.Equal(t, []string{pdfgen.LatexAddress(dest, pdfgen.CellKeep), `Deck~\&~Hold~\#2`, ""}, got)
}

// Long party tokens get break points.
func TestExport_PartyBreaksLongTokens(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	name := "PT.GlobalMaritimeServicesIndonesia & Co"
	addr := "Komplek Pergudangan Jl.RayaCakung-Cilincing/Km.3-BlokC7 #12, Jakarta Utara"
	poNo := "PO/SHIPYARD-BATAM/PROCUREMENT/2027/01/0123-REV3"
	det := invoices.InvoiceDetail{CompanyName: name, CompanyAddress: &addr, PoNumber: &poNo, ReplacesInvoiceNo: &poNo}

	got := newExportHandler(t, tx).PDFHeaderForTest(det, nil)

	assert.Equal(t, pdfgen.LatexBreakable(name), got.CompanyName)
	assert.Equal(t, pdfgen.LatexBreakable(poNo), got.PONo)
	assert.Equal(t, pdfgen.LatexBreakable(poNo), got.ReplacesInvoiceNo)
	assert.Equal(t, pdfgen.LatexAddress(addr, pdfgen.PartyKeep), got.CompanyAddress)
	assert.Contains(t, got.CompanyAddress, `\allowbreak{}`, "the long token carries break points")
}
