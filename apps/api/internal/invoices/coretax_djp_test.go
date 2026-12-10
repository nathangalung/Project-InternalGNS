package invoices

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"reflect"
	"testing"
	"time"

	"github.com/xuri/excelize/v2"

	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
)

// Rules from DJP's ConverterEfakturCoretax v1.6 samples.

var djpSettings = deps.CoretaxSettings{SellerTIN: "0626381321011000", SellerIDTKU: "0626381321011000000000"}

// djpFixture builds two invoices with three lines.
func djpFixture() ([]Invoice, map[int64][]InvoiceItem, map[int64]clients.Client) {
	line := func(name, impa string) InvoiceItem {
		return InvoiceItem{
			ItemName: name, ItemCode: sptr(impa), Qty: "1", UnitPrice: "100000",
			Dpp: sptr("100000"), DppNilaiLain: sptr("91666.67"),
			PpnRate: sptr("12"), PpnAmount: sptr("11000"), UnitCoretaxCode: sptr("UM.0021"),
		}
	}
	invs := []Invoice{
		{ID: 1, InvoiceNo: "INV-00001/GNS/XI/2026", CompanyClientID: 10, CompanyName: "PT Satu",
			CompanyNpwp: sptr("0123456789012345"), CompanyAddress: sptr("Jakarta"),
			InvoiceDate: time.Date(2026, 11, 2, 0, 0, 0, 0, time.UTC)},
		{ID: 2, InvoiceNo: "INV-00002/GNS/XI/2026", CompanyClientID: 10, CompanyName: "PT Satu",
			CompanyNpwp: sptr("0123456789012345"), CompanyAddress: sptr("Jakarta"),
			InvoiceDate: time.Date(2026, 11, 3, 0, 0, 0, 0, time.UTC)},
	}
	items := map[int64][]InvoiceItem{
		1: {line("Tali Tambat", "210101"), line("Sarung Tangan", "190105")},
		2: {line("Cat Anti Karat", "250201")},
	}
	buyers := map[int64]clients.Client{10: {ID: 10, Name: "PT Satu", CountryCode: "IDN"}}
	return invs, items, buyers
}

func TestCoretaxXML_FollowsDJPSample(t *testing.T) {
	t.Parallel()
	invs, items, buyers := djpFixture()
	h := &CoretaxHandler{settings: djpSettings}
	body, err := xml.Marshal(h.buildBulk(invs[0], items[1], buyers[10]))
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}

	// DJP's TaxInvoice children, in sequence.
	want := []string{
		"TaxInvoiceDate", "TaxInvoiceOpt", "TrxCode", "AddInfo", "CustomDoc",
		"CustomDocMonthYear", "RefDesc", "FacilityStamp", "SellerIDTKU", "BuyerTin",
		"BuyerDocument", "BuyerCountry", "BuyerDocumentNumber", "BuyerName",
		"BuyerAdress", "BuyerEmail", "BuyerIDTKU", "ListOfGoodService",
	}
	if got := childNames(t, body, "TaxInvoice"); !reflect.DeepEqual(got, want) {
		t.Fatalf("TaxInvoice children\n got %v\nwant %v", got, want)
	}

	// Kode Barang Jasa is DJP's, not IMPA.
	var doc struct {
		Codes []string `xml:"ListOfTaxInvoice>TaxInvoice>ListOfGoodService>GoodService>Code"`
	}
	if err := xml.Unmarshal(body, &doc); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if !reflect.DeepEqual(doc.Codes, []string{"000000", "000000"}) {
		t.Fatalf("codes = %v, want 000000 on every line", doc.Codes)
	}
}

// childNames lists one element's children.
func childNames(t *testing.T, body []byte, parent string) []string {
	t.Helper()
	dec := xml.NewDecoder(bytes.NewReader(body))
	depth, inside := 0, -1
	var out []string
	for {
		tok, err := dec.Token()
		if err != nil {
			return out
		}
		switch el := tok.(type) {
		case xml.StartElement:
			depth++
			if inside < 0 && el.Name.Local == parent {
				inside = depth
			} else if inside > 0 && depth == inside+1 {
				out = append(out, el.Name.Local)
			}
		case xml.EndElement:
			if depth == inside {
				return out
			}
			depth--
		}
	}
}

func TestBuildCoretaxWorkbook_FollowsDJPTemplate(t *testing.T) {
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

	cell := func(sheet, ref string) string {
		v, _ := f.GetCellValue(sheet, ref)
		return v
	}

	// Faktur: Baris 1 and 2, then END.
	for row, want := range map[int]string{4: "1", 5: "2", 6: "END"} {
		if got := cell(coretaxSheetFaktur, fmt.Sprintf("A%d", row)); got != want {
			t.Errorf("Faktur A%d = %q, want %q", row, got, want)
		}
	}
	// Optional Faktur fields stay truly empty.
	for _, col := range []string{"E", "F", "G", "I"} {
		if typ, _ := f.GetCellType(coretaxSheetFaktur, col+"4"); typ != excelize.CellTypeUnset {
			t.Errorf("Faktur %s4 is written (%v), want an empty cell", col, typ)
		}
	}

	// DetailFaktur Baris names its parent, then END.
	for row, want := range map[int]string{2: "1", 3: "1", 4: "2", 5: "END"} {
		if got := cell(coretaxSheetDetail, fmt.Sprintf("A%d", row)); got != want {
			t.Errorf("DetailFaktur A%d = %q, want %q", row, got, want)
		}
	}
	for row := 2; row <= 4; row++ {
		if got := cell(coretaxSheetDetail, fmt.Sprintf("C%d", row)); got != "000000" {
			t.Errorf("DetailFaktur C%d = %q, want 000000", row, got)
		}
	}

	// DetailFaktur has DJP's 14 columns, A-N.
	header, err := f.GetRows(coretaxSheetDetail)
	if err != nil || len(header) == 0 {
		t.Fatalf("detail rows: %v", err)
	}
	if len(header[0]) != 14 || header[0][13] != "PPnBM" {
		t.Fatalf("DetailFaktur header = %v, want 14 columns ending in PPnBM", header[0])
	}
}

// DJP imports only Normal, Pengganti included.
func TestCoretax_FilesNormalForPengganti(t *testing.T) {
	t.Parallel()
	invs, items, buyers := djpFixture()
	for i := range invs {
		invs[i].FakturType = sptr("Pengganti")
	}

	h := &CoretaxHandler{settings: djpSettings}
	body, err := xml.Marshal(h.buildBulk(invs[0], items[1], buyers[10]))
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var doc struct {
		Opt []string `xml:"ListOfTaxInvoice>TaxInvoice>TaxInvoiceOpt"`
	}
	if err := xml.Unmarshal(body, &doc); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if !reflect.DeepEqual(doc.Opt, []string{"Normal"}) {
		t.Fatalf("XML TaxInvoiceOpt = %v, want Normal", doc.Opt)
	}

	out, err := buildCoretaxWorkbook(djpSettings, invs, items, buyers)
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	f, err := excelize.OpenReader(bytes.NewReader(out))
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer func() { _ = f.Close() }()
	// Jenis Faktur is column C.
	for _, ref := range []string{"C4", "C5"} {
		if got, _ := f.GetCellValue(coretaxSheetFaktur, ref); got != "Normal" {
			t.Errorf("Faktur %s = %q, want Normal", ref, got)
		}
	}
}

// Untaxed shipping stays off both exports.
func TestCoretax_UntaxedShippingNotFiled(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name  string
		taxed bool
		want  []string
	}{
		{"taxed shipping is filed", true, []string{"Tali Tambat", "SHIPPING"}},
		{"untaxed shipping is left out", false, []string{"Tali Tambat"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			invs, items, buyers := djpFixture()
			inv := invs[0]
			inv.ShippingPPN = tc.taxed
			ship := items[1][0]
			ship.ItemName, ship.ItemCode, ship.LineType = "SHIPPING", nil, "shipping"
			lines := []InvoiceItem{items[1][0], ship}

			h := &CoretaxHandler{settings: djpSettings}
			body, err := xml.Marshal(h.buildBulk(inv, lines, buyers[10]))
			if err != nil {
				t.Fatalf("marshal: %v", err)
			}
			var doc struct {
				Names []string `xml:"ListOfTaxInvoice>TaxInvoice>ListOfGoodService>GoodService>Name"`
			}
			if err := xml.Unmarshal(body, &doc); err != nil {
				t.Fatalf("unmarshal: %v", err)
			}
			if !reflect.DeepEqual(doc.Names, tc.want) {
				t.Fatalf("XML goods = %v, want %v", doc.Names, tc.want)
			}

			out, err := buildCoretaxWorkbook(djpSettings, []Invoice{inv}, map[int64][]InvoiceItem{inv.ID: lines}, buyers)
			if err != nil {
				t.Fatalf("build: %v", err)
			}
			f, err := excelize.OpenReader(bytes.NewReader(out))
			if err != nil {
				t.Fatalf("reopen: %v", err)
			}
			defer func() { _ = f.Close() }()
			rows, err := f.GetRows(coretaxSheetDetail)
			if err != nil {
				t.Fatalf("detail rows: %v", err)
			}
			// Header, one row per good, END.
			if got := len(rows) - 2; got != len(tc.want) {
				t.Fatalf("DetailFaktur rows = %d, want %d", got, len(tc.want))
			}
		})
	}
}
