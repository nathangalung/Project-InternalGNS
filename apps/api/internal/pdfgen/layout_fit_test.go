package pdfgen

import (
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// Void, Pengganti and status marks fit.
func TestLatexExports_InvoiceMarks(t *testing.T) {
	withShipping := sampleItems(5)
	withShipping = append(withShipping, map[string]any{
		"No": 6, "Qty": "1", "Unit": "", "Name": "Pengiriman", "Description": "Pelabuhan Tanjung Priok",
		"UnitPrice": "Rp50.000", "Amount": "Rp50.000",
	})
	marked := func(items []map[string]any) map[string]any {
		d := invoiceData(items)
		d["Cancelled"] = true
		d["ReplacesInvoiceNo"] = "INV-26400393 1/GNS/IV/2026"
		return d
	}
	quotation := func(mark string, items []map[string]any) map[string]any {
		d := quotationData(items)
		d["Mark"] = mark
		return d
	}
	const invoice, quote = "invoice/Invoice.tex.tmpl", "quotation/Quotation.tex.tmpl"
	pengganti := []string{"Pengganti dari", "INV-26400393 1/GNS/IV/2026"}
	cases := []struct {
		name      string
		tmpl      string
		data      map[string]any
		title     string
		also      []string
		wantPages int
	}{
		{"five products and shipping", invoice, marked(withShipping), "INVOICE DIBATALKAN", pengganti, 1},
		{"seven products", invoice, marked(sampleItems(7)), "INVOICE DIBATALKAN", pengganti, 1},
		{"multi-page", invoice, marked(sampleItems(60)), "INVOICE DIBATALKAN", pengganti, 0},
		{"quotation draft", quote, quotation("DRAF", sampleItems(2)), "QUOTATION DRAF", nil, 1},
		{"quotation cancelled", quote, quotation("DIBATALKAN", sampleItems(5)), "QUOTATION DIBATALKAN", nil, 0},
		{"quotation rejected multi-page", quote, quotation("DITOLAK", sampleItems(60)), "QUOTATION DITOLAK", nil, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			log, dir := compileDir(t, c.tmpl, c.data)
			if !producedOutput(log) {
				t.Skip("lualatex produced no output")
			}
			if over, under, warn := badBoxes(log); over != 0 || under != 0 || warn != 0 {
				t.Errorf("overfull=%d underfull=%d warnings=%d, want all 0", over, under, warn)
			}
			pages := pageCount(log)
			if c.wantPages != 0 && pages != c.wantPages {
				t.Errorf("pages = %d, want %d", pages, c.wantPages)
			}
			bin, err := exec.LookPath("pdftotext")
			if err != nil {
				t.Skip("pdftotext unavailable; the marks are not read back")
			}
			out, err := exec.Command(bin, filepath.Join(dir, "doc.pdf"), "-").Output()
			if err != nil {
				t.Fatalf("pdftotext: %v", err)
			}
			// pdftotext may split the title line.
			text := strings.Join(strings.Fields(string(out)), " ")
			// The rotated watermark is not counted.
			if got := strings.Count(text, c.title); got < pages {
				t.Errorf("%s printed %d times over %d page(s), want one per page", c.title, got, pages)
			}
			for _, want := range c.also {
				if !strings.Contains(text, want) {
					t.Errorf("%q missing:\n%s", want, text)
				}
			}
		})
	}
}

// A short invoice fits one sheet.
func TestLatexExports_InvoiceOnePage(t *testing.T) {
	withShipping := sampleItems(5)
	withShipping = append(withShipping, map[string]any{
		"No": 6, "Qty": "1", "Unit": "", "Name": "Pengiriman", "Description": "Pelabuhan Tanjung Priok",
		"UnitPrice": "Rp50.000", "Amount": "Rp50.000",
	})
	cases := []struct {
		name  string
		items []map[string]any
	}{
		{"two items", sampleItems(2)},
		{"five products and shipping", withShipping},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			log := compileLog(t, "invoice/Invoice.tex.tmpl", invoiceData(c.items))
			if !producedOutput(log) {
				t.Skip("lualatex produced no output")
			}
			if pages := pageCount(log); pages != 1 {
				t.Errorf("pages = %d, want 1", pages)
			}
			if over, under, warn := badBoxes(log); over != 0 || under != 0 || warn != 0 {
				t.Errorf("overfull=%d underfull=%d warnings=%d, want all 0", over, under, warn)
			}
		})
	}
}

// Part numbers wrap in cells.
func TestLatexExports_LongPartNumberWraps(t *testing.T) {
	part := "GNS" + strings.Repeat("7X4Q", 14) + "Z"
	if len(part) != 60 {
		t.Fatalf("part number has %d characters, want 60", len(part))
	}
	docs := []struct {
		name, tmpl string
		data       func(items []map[string]any) map[string]any
	}{
		{"invoice A5", "invoice/Invoice.tex.tmpl", invoiceData},
		{"invoice A4", "invoice/Invoice.tex.tmpl", func(items []map[string]any) map[string]any {
			d := invoiceData(items)
			d["UseA4"] = true
			return d
		}},
		{"delivery note", "delivery_note/DeliveryNote.tex.tmpl", deliveryNoteData},
	}
	for _, d := range docs {
		t.Run(d.name, func(t *testing.T) {
			items := sampleItems(2)
			items[0]["Name"] = LatexBreakable(part)
			log := compileLog(t, d.tmpl, d.data(items))
			if !producedOutput(log) {
				t.Skip("lualatex produced no output")
			}
			if over, under, warn := badBoxes(log); over != 0 || under != 0 || warn != 0 {
				t.Errorf("breakable: overfull=%d underfull=%d warnings=%d, want all 0", over, under, warn)
			}

			items[0]["Name"] = LatexEscape(part)
			if over, _, _ := badBoxes(compileLog(t, d.tmpl, d.data(items))); over == 0 {
				t.Error("escaped control: no overfull box, so the check cannot catch an overflow")
			}
		})
	}
}

// Destinations wrap in cells.
func TestLatexExports_LongDestinationWraps(t *testing.T) {
	dest := "GUDANG" + strings.Repeat("TANJUNGPRIOK", 4) + "BLOKC7"
	docs := []struct {
		name, tmpl, field string
		data              func(items []map[string]any) map[string]any
	}{
		{"invoice A5", "invoice/Invoice.tex.tmpl", "Description", invoiceData},
		{"invoice A4", "invoice/Invoice.tex.tmpl", "Description", func(items []map[string]any) map[string]any {
			d := invoiceData(items)
			d["UseA4"] = true
			return d
		}},
		{"delivery note", "delivery_note/DeliveryNote.tex.tmpl", "Note", deliveryNoteData},
	}
	for _, d := range docs {
		t.Run(d.name, func(t *testing.T) {
			items := sampleItems(2)
			items[0][d.field] = LatexBreakable(dest)
			log := compileLog(t, d.tmpl, d.data(items))
			if !producedOutput(log) {
				t.Skip("lualatex produced no output")
			}
			if over, under, warn := badBoxes(log); over != 0 || under != 0 || warn != 0 {
				t.Errorf("breakable: overfull=%d underfull=%d warnings=%d, want all 0", over, under, warn)
			}

			items[0][d.field] = LatexEscape(dest)
			if over, _, _ := badBoxes(compileLog(t, d.tmpl, d.data(items))); over == 0 {
				t.Error("escaped control: no overfull box, so the check cannot catch an overflow")
			}
		})
	}
}

// Long payment terms wrap.
func TestLatexExports_LongPaymentTermsWraps(t *testing.T) {
	widest := "Payment in Advance (Before Delivery) by bank transfer to the account below, balance within 30 days"
	if len(widest) > 100 {
		t.Fatalf("terms have %d characters, more than the column holds", len(widest))
	}
	cases := []struct {
		name, terms string
	}{
		{"advance payment", "Payment in Advance (Before Delivery)"},
		{"the widest terms", widest},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			d := invoiceData(sampleItems(2))
			d["PaymentTerms"] = LatexEscape(c.terms)
			log, dir := compileDir(t, "invoice/Invoice.tex.tmpl", d)
			if !producedOutput(log) {
				t.Skip("lualatex produced no output")
			}
			if over, under, warn := badBoxes(log); over != 0 || under != 0 || warn != 0 {
				t.Errorf("overfull=%d underfull=%d warnings=%d, want all 0", over, under, warn)
			}
			words := firstPageWords(t, filepath.Join(dir, "doc.pdf"))
			sign, ok := lowest(words, "Jakarta,")
			if !ok {
				t.Fatal("signature date line not found on page 1")
			}
			for _, tw := range strings.Fields(c.terms) {
				w, ok := lowest(words, tw)
				if !ok {
					t.Errorf("terms word %q not found whole", tw)
					continue
				}
				if w.xMax >= sign.xMin {
					t.Errorf("terms word %q ends at x=%.1f, past the signature at x=%.1f", tw, w.xMax, sign.xMin)
				}
			}
		})
	}
}

// lowest finds the last match.
func lowest(words []pdfWord, text string) (pdfWord, bool) {
	var best pdfWord
	found := false
	for _, w := range words {
		if w.text == text && (!found || w.yMin > best.yMin) {
			best, found = w, true
		}
	}
	return best, found
}
