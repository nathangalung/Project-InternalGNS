package invoices

import (
	"bytes"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/xuri/excelize/v2"

	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
)

func TestBuildCoretaxWorkbook_Fills(t *testing.T) {
	settings := deps.CoretaxSettings{SellerTIN: "0626381321011000", SellerIDTKU: "0626381321011000000000"}

	invs := []Invoice{
		{
			ID: 1, InvoiceNo: "INV-A/GNS/V/2026", CompanyClientID: 10,
			CompanyName: "PT. Test Buyer", CompanyNpwp: new("0000000000000000"), CompanyAddress: new("Jakarta"),
			InvoiceDate: time.Date(2026, 5, 1, 0, 0, 0, 0, time.UTC),
		},
		{
			ID: 2, InvoiceNo: "INV-B/GNS/V/2026", CompanyClientID: 10,
			// Issued before the client was renamed.
			CompanyName: "PT. Nama Lama", CompanyNpwp: new("0000000000000000"), CompanyAddress: new("Bekasi"),
			InvoiceDate: time.Date(2026, 5, 2, 0, 0, 0, 0, time.UTC),
		},
	}
	itemsByID := map[int64][]InvoiceItem{
		1: {
			{ItemName: "Life jacket", Qty: "4", UnitPrice: "1450000",
				Dpp: new("5510000"), OtherTaxBase: new("5050833.33"),
				PpnRate: new("12"), PpnAmount: new("606100"),
				UnitCoretaxCode: new("UM.0021")},
			{ItemName: "Beacon", Qty: "1", UnitPrice: "2000000",
				Dpp: new("2000000"), OtherTaxBase: new("1833333.33"),
				PpnRate: new("12"), PpnAmount: new("220000"),
				UnitCoretaxCode: new("UM.0021")},
		},
		2: {
			{ItemName: "Manual", Qty: "1", UnitPrice: "16400000",
				Dpp: new("15580000"), OtherTaxBase: new("14281666.67"),
				PpnRate: new("12"), PpnAmount: new("1713800"),
				UnitCoretaxCode: new("UM.0021")},
		},
	}
	clientsByID := map[int64]clients.Client{
		10: {Name: "PT. Test Buyer", NPWP: new("0000000000000000"),
			Address: new("Jakarta"), CountryCode: "IDN"},
	}

	out, err := buildCoretaxWorkbook(settings, invs, itemsByID, clientsByID)
	if err != nil {
		t.Fatalf("build: %v", err)
	}

	f, err := excelize.OpenReader(bytes.NewReader(out))
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer func() { _ = f.Close() }()

	// Only the 2 sheets the converter reads.
	if got, want := f.GetSheetList(), []string{coretaxSheetTaxInvoice, coretaxSheetDetail}; !slices.Equal(got, want) {
		t.Fatalf("sheets = %v, want %v", got, want)
	}

	taxInvoiceRows, _ := f.GetRows(coretaxSheetTaxInvoice)
	// Rows: NPWP, blank, header, then invoices.
	wantTaxInvoiceRows := 0
	for i, row := range taxInvoiceRows {
		if i < 3 || len(row) == 0 || row[0] == "" || row[0] == coretaxEndMarker {
			continue
		}
		wantTaxInvoiceRows++
	}
	if wantTaxInvoiceRows != len(invs) {
		t.Fatalf("Faktur data rows = %d, want %d", wantTaxInvoiceRows, len(invs))
	}

	detailRows, _ := f.GetRows(coretaxSheetDetail)
	totalLines := 0
	for _, items := range itemsByID {
		totalLines += len(items)
	}
	wantDetailRows := len(detailRows) - 2 // minus header and END
	if wantDetailRows != totalLines {
		t.Fatalf("DetailFaktur data rows = %d, want %d", wantDetailRows, totalLines)
	}

	// Each row files its invoiced buyer.
	for row, want := range map[int][2]string{4: {"PT. Test Buyer", "Jakarta"}, 5: {"PT. Nama Lama", "Bekasi"}} {
		name, _ := f.GetCellValue(coretaxSheetTaxInvoice, fmt.Sprintf("O%d", row))
		addr, _ := f.GetCellValue(coretaxSheetTaxInvoice, fmt.Sprintf("P%d", row))
		if name != want[0] || addr != want[1] {
			t.Fatalf("row %d buyer = %q, %q; want %q, %q", row, name, addr, want[0], want[1])
		}
	}

	// NPWP header populated.
	if v, _ := f.GetCellValue(coretaxSheetTaxInvoice, "C1"); v != settings.SellerTIN {
		t.Fatalf("NPWP header = %q, want %q", v, settings.SellerTIN)
	}

	// The last line is the second faktur's.
	if last := detailRows[len(detailRows)-2][0]; last != "2" {
		t.Fatalf("last detail Baris = %q, want 2", last)
	}

	// Check DPP (col I), PPN (col L).
	first := detailRows[1]
	if first[8] != "5510000" {
		t.Fatalf("first line DPP = %q, want 5510000", first[8])
	}
	if first[11] != "606100" {
		t.Fatalf("first line PPN = %q, want 606100", first[11])
	}
	// DPP Nilai Lain keeps full decimal precision.
	if first[9] != "5050833.33" {
		t.Fatalf("first line DPP Nilai Lain = %q, want 5050833.33", first[9])
	}
}

func TestBuildCoretaxWorkbook_EmptySellerTIN(t *testing.T) {
	out, err := buildCoretaxWorkbook(deps.CoretaxSettings{}, nil, nil, nil)
	if err != nil {
		t.Fatalf("build with empty TIN: %v", err)
	}
	f, _ := excelize.OpenReader(bytes.NewReader(out))
	defer func() { _ = f.Close() }()
	if v, _ := f.GetCellValue(coretaxSheetTaxInvoice, "C1"); v != "" {
		t.Fatalf("NPWP header = %q, want empty", v)
	}
	rows, _ := f.GetRows(coretaxSheetTaxInvoice)
	for i, row := range rows {
		if i >= 3 && len(row) > 0 && row[0] != "" && row[0] != coretaxEndMarker {
			t.Fatalf("expected no data rows, found %v", row)
		}
	}
}

// Columns fit their widest cell, avoiding ###.
func TestBuildCoretaxWorkbook_ColumnsFitCells(t *testing.T) {
	t.Parallel()
	invs, items, buyers := djpFixture()
	out, err := buildCoretaxWorkbook(djpSettings, invs, items, buyers)
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	f, err := excelize.OpenReader(bytes.NewReader(out))
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer func() { _ = f.Close() }()
	for _, sheet := range []string{coretaxSheetTaxInvoice, coretaxSheetDetail} {
		rows, err := f.GetRows(sheet)
		if err != nil {
			t.Fatalf("%s rows: %v", sheet, err)
		}
		for r, row := range rows {
			for c, v := range row {
				if v == "" {
					continue
				}
				col, _ := excelize.ColumnNumberToName(c + 1)
				width, _ := f.GetColWidth(sheet, col)
				if float64(len([]rune(v))) > width {
					t.Errorf("%s %s%d %q is %d characters, column is %.0f wide", sheet, col, r+1, v, len([]rune(v)), width)
				}
			}
		}
	}
}
