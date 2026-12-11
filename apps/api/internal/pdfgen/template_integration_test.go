package pdfgen

import (
	"bytes"
	"path/filepath"
	"strings"
	"testing"
	"text/template"
)

// Shipped templates execute with missingkey=error.

const repoTemplatesRoot = "../../templates/documents"

func execTemplate(t *testing.T, relPath string, data any) string {
	t.Helper()
	path := filepath.Join(repoTemplatesRoot, relPath)
	tmpl, err := template.New(filepath.Base(path)).
		Delims("[[", "]]").
		Option("missingkey=error").
		Funcs(funcMap()).
		ParseFiles(path)
	if err != nil {
		t.Fatalf("parse %s: %v", relPath, err)
	}
	var buf bytes.Buffer
	if err := tmpl.ExecuteTemplate(&buf, filepath.Base(path), data); err != nil {
		t.Fatalf("execute %s: %v", relPath, err)
	}
	return buf.String()
}

func TestRealTemplate_Invoice(t *testing.T) {
	type item struct {
		No                           int
		Qty, Unit, Name, Description string
		UnitPrice, Amount            string
	}
	data := struct {
		InvoiceNo, PONo, PODate, CompanyName, CompanyNPWP, CompanyAddress, VesselName string
		InvoiceDate, DueDate                                                          string
		Items                                                                         []item
		Total                                                                         string
		Discounts                                                                     []DiscountRow
		Subtotal, DPPNilaiLain, PPN, GrandTotal                                       string
		WithPPN                                                                       bool
		PaymentTerms, BankName, BankAccountNo, BankAccountName                        string
		DateLine, SignerName                                                          string
		UseA4                                                                         bool
		ReplacesInvoiceNo                                                             string
	}{
		InvoiceNo:         "INV-2026-0001",
		PONo:              "PO-2026-0001",
		PODate:            "1 January 2026",
		CompanyName:       "PT Sample",
		CompanyNPWP:       "01.234.567.8-901.000",
		CompanyAddress:    "Jl. Test",
		VesselName:        "MV Test",
		InvoiceDate:       "1 January 2026",
		DueDate:           "31 January 2026",
		Items:             []item{{No: 1, Qty: "1", Unit: "PCS", Name: "X", Description: "Y", UnitPrice: "Rp100", Amount: "Rp100"}},
		Total:             "Rp100",
		Subtotal:          "Rp100",
		WithPPN:           true,
		DPPNilaiLain:      "Rp91",
		PPN:               "Rp12",
		GrandTotal:        "Rp112",
		PaymentTerms:      "NET 30",
		BankName:          "BCA",
		BankAccountNo:     "1234567890",
		BankAccountName:   "PT GNS",
		DateLine:          "Jakarta, 1 January 2026",
		SignerName:        "Direktur",
		UseA4:             true,
		ReplacesInvoiceNo: "INV-2026-0000",
	}
	out := execTemplate(t, "invoice/Invoice.tex.tmpl", data)
	if !strings.Contains(out, "Pengganti dari & : & INV-2026-0000") {
		t.Error("invoice output missing the Pengganti line")
	}
	assertNoStatusMark(t, out)
	if !strings.Contains(out, `\documentclass`) {
		t.Error("invoice output missing \\documentclass preamble")
	}
	if !strings.Contains(out, "INV-2026-0001") {
		t.Error("invoice output missing InvoiceNo")
	}
}

func TestRealTemplate_Quotation(t *testing.T) {
	type item struct {
		No                     int
		Qty, Unit, RequestCode string
		Request, Offer         string
		HasOffer               bool
		UnitPrice, Amount      string
	}
	data := struct {
		QuotationNo, ClientRefNo, CompanyName                      string
		AttnName, AttnEmail, AttnPhone, DateLine                   string
		Items                                                      []item
		Total, Subtotal                                            string
		Discounts                                                  []DiscountRow
		DPP, PPN, GrandTotal                                       string
		WithPPN                                                    bool
		DeliveryPlace, DeliveryTime, Payment, Validity, SignerName string
		UseA4                                                      bool
	}{
		QuotationNo:   "Q-2026-0001",
		ClientRefNo:   "REF-1",
		CompanyName:   "PT Sample",
		AttnName:      "Budi",
		AttnEmail:     "budi@test",
		AttnPhone:     "0811",
		DateLine:      "Jakarta, 1 January 2026",
		Items:         []item{{No: 1, Qty: "1", Unit: "PCS", RequestCode: "190105", Request: "Foo", Offer: "Bar", HasOffer: true, UnitPrice: "Rp100", Amount: "Rp100"}},
		Total:         "Rp100",
		Subtotal:      "Rp100",
		WithPPN:       true,
		DPP:           "Rp91",
		PPN:           "Rp12",
		GrandTotal:    "Rp112",
		DeliveryPlace: "Jakarta",
		DeliveryTime:  "Immediate",
		Payment:       "NET 30",
		Validity:      "30 days",
		SignerName:    "Direktur",
		UseA4:         true,
	}
	out := execTemplate(t, "quotation/Quotation.tex.tmpl", data)
	assertNoStatusMark(t, out)
	if !strings.Contains(out, `\documentclass`) {
		t.Error("quotation output missing \\documentclass preamble")
	}
	if !strings.Contains(out, "Q-2026-0001") {
		t.Error("quotation output missing QuotationNo")
	}

	// Only percent steps print percent.
	data.Discounts = []DiscountRow{{Pct: "2,5", Amount: "Rp2"}, {Amount: "Rp1"}}
	out = execTemplate(t, "quotation/Quotation.tex.tmpl", data)
	if !strings.Contains(out, `Diskon Produk 2,5\%} &`) || !strings.Contains(out, `Diskon Produk} &`) {
		t.Error("discount rows should print a percent step and a nominal step")
	}
}

func TestRealTemplate_DeliveryNote(t *testing.T) {
	type item struct {
		No                    int
		Qty, Unit, Name, Note string
	}
	data := struct {
		DeliveryNoteNo, PONo, PODate, CompanyName, CompanyAddress, AttnName, VesselName string
		DateLine                                                                        string
		Items                                                                           []item
	}{
		DeliveryNoteNo: "DN-PO-001",
		PONo:           "PO-001",
		PODate:         "28 December 2025",
		CompanyName:    "PT Sample",
		CompanyAddress: "Jl. Test",
		AttnName:       "Budi",
		VesselName:     "MV Test",
		DateLine:       "Jakarta, 1 January 2026",
		Items:          []item{{No: 1, Qty: "1", Unit: "PCS", Name: "Spare", Note: "Tg. Priok"}},
	}
	out := execTemplate(t, "delivery_note/DeliveryNote.tex.tmpl", data)
	if !strings.Contains(out, `\documentclass`) {
		t.Error("delivery note output missing \\documentclass preamble")
	}
	if !strings.Contains(out, "DN-PO-001") {
		t.Error("delivery note output missing DeliveryNoteNo")
	}
}

// A PDF carries no status watermark.
func assertNoStatusMark(t *testing.T, out string) {
	t.Helper()
	for _, mark := range []string{"DRAF", "DIBATALKAN", "DITOLAK", "shipout/background", "rotatebox"} {
		if strings.Contains(out, mark) {
			t.Errorf("template output still holds %q", mark)
		}
	}
}
