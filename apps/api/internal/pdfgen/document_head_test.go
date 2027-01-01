package pdfgen

import (
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// pdfText reads every page's text.
func pdfText(t *testing.T, pdf string) string {
	t.Helper()
	bin, err := exec.LookPath("pdftotext")
	if err != nil {
		t.Skip("pdftotext unavailable")
	}
	out, err := exec.Command(bin, "-layout", pdf, "-").Output()
	if err != nil {
		t.Fatalf("pdftotext: %v", err)
	}
	return string(out)
}

// a4Page matches A4 portrait.
var a4Page = regexp.MustCompile(`size:\s+595\.2\d* x 841\.89\d* pts \(A4\)`)

// requireA4 checks every page and counts them.
func requireA4(t *testing.T, pdf string) int {
	t.Helper()
	bin, err := exec.LookPath("pdfinfo")
	if err != nil {
		t.Skip("pdfinfo unavailable")
	}
	out, err := exec.Command(bin, "-f", "1", "-l", "9999", pdf).Output()
	if err != nil {
		t.Fatalf("pdfinfo: %v", err)
	}
	pages := 0
	for ln := range strings.SplitSeq(string(out), "\n") {
		if !strings.HasPrefix(ln, "Page ") || !strings.Contains(ln, " size:") {
			continue
		}
		pages++
		if !a4Page.MatchString(ln) {
			t.Errorf("paper: %s, want A4 portrait", ln)
		}
	}
	if pages == 0 {
		t.Fatal("pdfinfo printed no page size")
	}
	return pages
}

// Document heads print alike.
func TestLatexExports_DocumentHead(t *testing.T) {
	docs := []struct {
		name, tmpl, title, number string
		data                      map[string]any
		want, never               []string
	}{
		{"quotation", "quotation/Quotation.tex.tmpl", "QUOTATION", "Q-26400393/GNS/IV/2026",
			quotationFixture(sampleItems(2)),
			[]string{"To", "Attn", "Your Ref No.", "PAYMENT TERMS"},
			[]string{"We are pleased", "quote as follow"}},
		{"quotation long", "quotation/Quotation.tex.tmpl", "QUOTATION", "Q-26400393/GNS/IV/2026",
			quotationFixture(sampleItems(9)), nil, nil},
		{"delivery note", "delivery_note/DeliveryNote.tex.tmpl", "DELIVERY", "DN-26778001/GNS/IV/2026",
			deliveryNoteFixture(sampleItems(2)),
			[]string{"To", "Address", "PO No."},
			[]string{"Vessel", "Attn", "Mohon diterima", "barang-barang berikut"}},
		{"invoice", "invoice/Invoice.tex.tmpl", "INVOICE", "INV-26400393/GNS/IV/2026",
			invoiceFixture(sampleItems(2)),
			[]string{"Client", "NPWP", "Address", "PO No."},
			[]string{"Vessel", "MV Global Star", "To :"}},
		{"invoice long", "invoice/Invoice.tex.tmpl", "INVOICE", "INV-26400393/GNS/IV/2026",
			invoiceFixture(sampleItems(9)), nil, nil},
	}
	for _, d := range docs {
		t.Run(d.name, func(t *testing.T) {
			log, dir := compileDir(t, d.tmpl, d.data)
			if !producedOutput(log) {
				t.Skip("lualatex produced no output")
			}
			if over, under, warn := badBoxes(log); over != 0 || under != 0 || warn != 0 {
				t.Errorf("overfull=%d underfull=%d warnings=%d, want all 0", over, under, warn)
				for ln := range strings.SplitSeq(log, "\n") {
					if strings.Contains(ln, "full \\") {
						t.Log(ln)
					}
				}
			}
			pdf := filepath.Join(dir, "doc.pdf")
			requireA4(t, pdf)
			text := pdfText(t, pdf)
			for _, w := range d.want {
				if !strings.Contains(text, w) {
					t.Errorf("missing %q", w)
				}
			}
			for _, w := range d.never {
				if strings.Contains(text, w) {
					t.Errorf("prints %q", w)
				}
			}
			// A minus sign means swapped hyphen.
			for _, mark := range []string{"–", "—", "−", ";"} {
				if strings.Contains(text, mark) {
					t.Errorf("prints %q", mark)
				}
			}

			words := firstPageWords(t, pdf)
			title, ok := topmost(words, d.title)
			if !ok {
				t.Fatalf("title %q not on page 1", d.title)
			}
			number, ok := topmost(words, d.number)
			if !ok {
				t.Fatalf("number %q not a single word on page 1", d.number)
			}
			if number.yMin <= title.yMin {
				t.Errorf("number at y=%.1f is not under the title at y=%.1f", number.yMin, title.yMin)
			}
			// Centred within a few points.
			mid := (number.xMin + number.xMax) / 2
			page := pageWidth(words)
			if diff := mid - page/2; diff > 6 || diff < -6 {
				t.Errorf("number centre x=%.1f, page centre %.1f", mid, page/2)
			}
			// Wider than at party block size.
			if w := number.xMax - number.xMin; w < float64(len(d.number))*6 {
				t.Errorf("number is %.1f pt wide, too small to stand out", w)
			}
		})
	}
}

// pageWidth spans the letterhead.
func pageWidth(words []pdfWord) float64 {
	lo, hi := words[0].xMin, words[0].xMax
	for _, w := range words {
		lo = min(lo, w.xMin)
		hi = max(hi, w.xMax)
	}
	return lo + hi
}

// Missing channels print a dash.
func TestLatexExports_EmptyContactPrintsDash(t *testing.T) {
	data := quotationFixture(sampleItems(1))
	data["AttnEmail"], data["AttnPhone"] = "", ""
	log, dir := compileDir(t, "quotation/Quotation.tex.tmpl", data)
	if !producedOutput(log) {
		t.Skip("lualatex produced no output")
	}
	text := pdfText(t, filepath.Join(dir, "doc.pdf"))
	for _, row := range []string{`Email\s*:\s*-`, `Contact No\.\s*:\s*-`} {
		if !regexp.MustCompile(row).MatchString(text) {
			t.Errorf("no %q in:\n%s", row, text)
		}
	}
}
