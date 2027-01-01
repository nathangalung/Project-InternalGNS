package pdfgen

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// printedDocs pairs templates with builders.
var printedDocs = []struct {
	name, tmpl string
	data       func(items []map[string]any) map[string]any
}{
	{"quotation", "quotation/Quotation.tex.tmpl", quotationFixture},
	{"invoice", "invoice/Invoice.tex.tmpl", invoiceFixture},
	{"delivery note", "delivery_note/DeliveryNote.tex.tmpl", deliveryNoteFixture},
	{"purchase list", "purchase_list/PurchaseList.tex.tmpl", purchaseListFixture},
}

// Symbols and punctuation print as stored.
func TestLatexExports_TextPrintsAsStored(t *testing.T) {
	stored := "Bearing 6205\vZZ pipa ⌀25 0-120℃ （φ6） 47μF AB--12 ,,x'' 1/2\" x 3' `` <<a>>"
	printed := strings.NewReplacer("（", "(", "）", ")").Replace(stored)
	for _, d := range printedDocs {
		t.Run(d.name, func(t *testing.T) {
			items := sampleItems(1)
			items[0]["Request"], items[0]["Name"] = LatexBreakable(stored), LatexBreakable(stored)
			log, dir := compileDir(t, d.tmpl, d.data(items))
			if !producedOutput(log) {
				t.Skip("lualatex produced no output")
			}
			if strings.Contains(log, "Missing character") {
				t.Error("a character has no glyph in any font")
			}
			words := firstPageWords(t, filepath.Join(dir, "doc.pdf"))
			for want := range strings.FieldsSeq(printed) {
				if _, ok := topmost(words, want); !ok {
					t.Errorf("%q not printed as stored", want)
				}
			}
		})
	}
}

// Long references wrap inside the margin.
func TestLatexExports_LongReferenceWraps(t *testing.T) {
	poNo := "PO/SHIPYARD-BATAM/PROCUREMENT/2027/01/0123-REV3"
	refNo := strings.Repeat("REQ/SHIPYARD-BATAM/", 5) + "001"
	docs := []struct {
		name, tmpl, field, value, label string
		data                            func(items []map[string]any) map[string]any
	}{
		{"quotation", "quotation/Quotation.tex.tmpl", "ClientRefNo", refNo, "Your", quotationFixture},
		{"quotation unbroken", "quotation/Quotation.tex.tmpl", "ClientRefNo", strings.Repeat("7X4Q", 25), "Your", quotationFixture},
		{"delivery note", "delivery_note/DeliveryNote.tex.tmpl", "PONo", poNo, "PO", deliveryNoteFixture},
		{"invoice", "invoice/Invoice.tex.tmpl", "PONo", poNo, "PO", invoiceFixture},
		{"replacement", "invoice/Invoice.tex.tmpl", "ReplacesInvoiceNo", poNo, "Replaces", invoiceFixture},
	}
	for _, d := range docs {
		t.Run(d.name, func(t *testing.T) {
			data := d.data(sampleItems(2))
			data[d.field] = LatexBreakable(d.value)
			log, dir := compileDir(t, d.tmpl, data)
			if !producedOutput(log) {
				t.Skip("lualatex produced no output")
			}
			if over, under, warn := badBoxes(log); over != 0 || under != 0 || warn != 0 {
				t.Errorf("overfull=%d underfull=%d warnings=%d, want all 0", over, under, warn)
			}
			words := firstPageWords(t, filepath.Join(dir, "doc.pdf"))
			label, ok := topmost(words, d.label)
			if !ok {
				t.Fatalf("label %q not found on page 1", d.label)
			}
			var right strings.Builder
			for _, w := range partyBand(t, words, d.label) {
				if w.xMax > paperW-margin+1 {
					t.Errorf("%q ends at x=%.1f, past the margin", w.text, w.xMax)
				}
				if w.xMin >= label.xMin {
					right.WriteString(w.text)
				}
			}
			if !strings.Contains(right.String(), d.value) {
				t.Errorf("%q not printed whole in %q", d.value, right.String())
			}
		})
	}
}

// Later pages name the document only.
func TestLatexExports_RunningHeaderNamesDocument(t *testing.T) {
	docs := []struct {
		name, tmpl, number, reference string
		data                          func(items []map[string]any) map[string]any
	}{
		{"quotation", "quotation/Quotation.tex.tmpl", "QuotationNo", "ClientRefNo", quotationFixture},
		{"invoice", "invoice/Invoice.tex.tmpl", "InvoiceNo", "PONo", invoiceFixture},
		{"delivery note", "delivery_note/DeliveryNote.tex.tmpl", "DeliveryNoteNo", "PONo", deliveryNoteFixture},
	}
	for _, d := range docs {
		t.Run(d.name, func(t *testing.T) {
			data := d.data(sampleItems(60))
			log, dir := compileDir(t, d.tmpl, data)
			if !producedOutput(log) {
				t.Skip("lualatex produced no output")
			}
			words := pageWords(t, filepath.Join(dir, "doc.pdf"), 2)
			if _, ok := topmost(words, data[d.number].(string)); !ok {
				t.Errorf("page 2 lacks %v", data[d.number])
			}
			if _, ok := topmost(words, data[d.reference].(string)); ok {
				t.Errorf("page 2 repeats %v", data[d.reference])
			}
		})
	}
}

// Wide quantities stay beside the unit.
func TestLatexExports_WideQuantityFitsCell(t *testing.T) {
	for _, d := range printedDocs {
		t.Run(d.name, func(t *testing.T) {
			items := sampleItems(1)
			items[0]["Qty"], items[0]["Unit"] = "12500.25", "DOZ"
			log, dir := compileDir(t, d.tmpl, d.data(items))
			if !producedOutput(log) {
				t.Skip("lualatex produced no output")
			}
			if over, under, warn := badBoxes(log); over != 0 || under != 0 || warn != 0 {
				t.Errorf("overfull=%d underfull=%d warnings=%d, want all 0", over, under, warn)
			}
			words := firstPageWords(t, filepath.Join(dir, "doc.pdf"))
			qty, okQty := topmost(words, "12500.25")
			unit, okUnit := topmost(words, "DOZ")
			if !okQty || !okUnit {
				t.Fatal("quantity or unit not a single word on page 1")
			}
			if qty.xMax >= unit.xMin {
				t.Errorf("quantity ends at x=%.1f, over the unit at x=%.1f", qty.xMax, unit.xMin)
			}
		})
	}
}

// Official tax terms stay, other labels translate.
func TestTemplates_LabelsInEnglish(t *testing.T) {
	indonesian := regexp.MustCompile(`(?i)\b(diskon|pembulatan|pengganti|tanpa|daftar|pembelian|klien|tanggal|dicetak|nama|barang|satuan|jumlah|harga|telp|alamat|kirim)\b`)
	for _, d := range printedDocs {
		raw, err := os.ReadFile(filepath.Join(repoTemplatesRoot, d.tmpl))
		if err != nil {
			t.Fatal(err)
		}
		if hit := indonesian.FindString(string(raw)); hit != "" {
			t.Errorf("%s prints %q", d.name, hit)
		}
	}
}
