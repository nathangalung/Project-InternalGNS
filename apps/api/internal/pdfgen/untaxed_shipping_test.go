package pdfgen

import (
	"path/filepath"
	"testing"
)

// Tanpa PPN sits whole on its own line.
func TestLatexExports_UntaxedShippingOwnLine(t *testing.T) {
	// Long enough to fill the cell's lines.
	ship := ProductLabel("SHIPPING", nil) + " " + LatexAddress("Gudang Pelabuhan Tanjung Priok, Jl. Pelabuhan Raya No. 12, Jakarta Utara", CellKeep) + UntaxedShipping
	docs := []struct {
		name, tmpl, field, first string
		data                     func(items []map[string]any) map[string]any
	}{
		{"quotation", "quotation/Quotation.tex.tmpl", "Offer", "SHIPPING", quotationData},
		{"invoice", "invoice/Invoice.tex.tmpl", "Name", "SHIPPING", invoiceData},
	}
	for _, d := range docs {
		t.Run(d.name, func(t *testing.T) {
			items := sampleItems(2)
			items[1]["HasOffer"] = true
			items[1][d.field] = ship
			log, dir := compileDir(t, d.tmpl, d.data(items))
			if !producedOutput(log) {
				t.Skip("lualatex produced no output")
			}
			if over, under, warn := badBoxes(log); over != 0 || under != 0 || warn != 0 {
				t.Errorf("overfull=%d underfull=%d warnings=%d, want all 0", over, under, warn)
			}
			words := firstPageWords(t, filepath.Join(dir, "doc.pdf"))
			first, ok1 := lowest(words, d.first)
			tanpa, ok2 := lowest(words, "(Tanpa")
			ppn, ok3 := lowest(words, "PPN)")
			last, ok4 := lowest(words, "Utara")
			if !ok1 || !ok2 || !ok3 || !ok4 {
				t.Fatal("shipping row words not found on page 1")
			}
			if tanpa.yMin != ppn.yMin {
				t.Errorf("marker split: (Tanpa at y=%.1f, PPN) at y=%.1f", tanpa.yMin, ppn.yMin)
			}
			if tanpa.yMin < last.yMax {
				t.Errorf("marker at y=%.1f shares the address line ending y=%.1f", tanpa.yMin, last.yMax)
			}
			if d := tanpa.xMin - first.xMin; d < -0.5 || d > 0.5 {
				t.Errorf("marker starts at x=%.1f, cell text at x=%.1f", tanpa.xMin, first.xMin)
			}
		})
	}
}
