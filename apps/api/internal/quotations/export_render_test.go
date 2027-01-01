package quotations

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"text/template"
)

// renderQuotation returns text, pages, log.
func renderQuotation(t *testing.T, data pdfDocument) (text string, pages int, latexLog string) {
	t.Helper()
	for _, bin := range []string{"lualatex", "pdftotext", "pdfinfo"} {
		if _, err := exec.LookPath(bin); err != nil {
			t.Skipf("%s unavailable", bin)
		}
	}
	root, err := filepath.Abs("../../templates/documents")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(root, "quotation/Quotation.tex.tmpl")
	tmpl, err := template.New("Quotation.tex.tmpl").Delims("[[", "]]").ParseFiles(path)
	if err != nil {
		t.Fatalf("parse template: %v", err)
	}
	var buf bytes.Buffer
	if err := tmpl.ExecuteTemplate(&buf, "Quotation.tex.tmpl", data); err != nil {
		t.Fatalf("execute template: %v", err)
	}

	dir := t.TempDir()
	assets, err := os.ReadDir("../../templates/assets")
	if err != nil {
		t.Fatalf("assets: %v", err)
	}
	for _, e := range assets {
		if e.IsDir() {
			continue
		}
		b, rerr := os.ReadFile(filepath.Join("../../templates/assets", e.Name()))
		if rerr != nil {
			t.Fatal(rerr)
		}
		if werr := os.WriteFile(filepath.Join(dir, e.Name()), b, 0o644); werr != nil {
			t.Fatal(werr)
		}
	}
	tex := filepath.Join(dir, "doc.tex")
	if err := os.WriteFile(tex, buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	for i := range 2 {
		cmd := exec.Command("lualatex", "-interaction=nonstopmode", "-halt-on-error",
			"-output-directory="+dir, tex)
		cmd.Dir = dir
		var out bytes.Buffer
		cmd.Stdout = &out
		cmd.Stderr = &out
		if err := cmd.Run(); err != nil {
			t.Fatalf("lualatex pass %d: %v\n%s", i+1, err, out.String())
		}
	}
	pdf := filepath.Join(dir, "doc.pdf")

	txt, err := exec.Command("pdftotext", "-layout", pdf, "-").Output()
	if err != nil {
		t.Fatalf("pdftotext: %v", err)
	}
	info, err := exec.Command("pdfinfo", pdf).Output()
	if err != nil {
		t.Fatalf("pdfinfo: %v", err)
	}
	m := regexp.MustCompile(`Pages:\s+(\d+)`).FindStringSubmatch(string(info))
	if m != nil {
		pages, _ = strconv.Atoi(m[1])
	}
	logBytes, err := os.ReadFile(filepath.Join(dir, "doc.log"))
	if err != nil {
		t.Fatalf("read log: %v", err)
	}
	return string(txt), pages, string(logBytes)
}

// sampleExport builds a discounted quotation with shipping.
func sampleExport(productLines int) pdfDocument {
	items := make([]QuotationItem, 0, productLines+1)
	for i := range productLines {
		it := productLine(int16(i+1), "PUNCHING TOOL SET DIES & TABLE", "2.00", "1000.50", "2001.00")
		it.RequestedImpa = new("613801")
		it.OfferedName = new("TEKIRO PUNCHING TOOL SET 6-38MM")
		it.OfferedImpa = new("613802")
		items = append(items, it)
	}
	items = append(items, shippingLine(int16(productLines+1), "150.25"))

	// Subtotal is 2.001,00 - 200,10 + 150,25.
	d := QuotationDetail{
		Quotation: header("2001.00", "2151.25", "200.10", "1951.15", "1788.55", "214.63", "2165.78"),
		Items:     items,
	}
	d.VesselName = new("MV GLOBAL STAR")
	d.PaymentTerms = new("30 days")
	validity := 14
	d.ValidityDays = &validity
	d.ContactName = new("Bapak Riza Chair")
	return buildPDFDocument(d, qUnits, "riza@example.com", "0811-000-000", "Director", exportNow)
}

// badBoxes lists overfull, underfull and warning lines.
func badBoxes(log string) []string {
	var out []string
	for ln := range strings.SplitSeq(log, "\n") {
		if strings.HasPrefix(ln, "Overfull \\") || strings.HasPrefix(ln, "Underfull \\") ||
			strings.Contains(ln, "Warning") {
			out = append(out, ln)
		}
	}
	return out
}

// Both lengths print the stored totals.
func TestQuotationPDF_PrintsStoredTotals(t *testing.T) {
	cases := []struct {
		name       string
		lines      int
		singlePage bool
	}{
		{"sheet of 1 line", 1, true},
		{"sheet of 8 lines", 8, false},
	}
	wants := []struct{ label, amount string }{
		{"Total", "Rp2.151,25"},
		{"Product Discount 10%", "-Rp200,10"},
		{"Subtotal", "Rp1.951,15"},
		{"DPP Nilai Lain", "Rp1.788,55"},
		{"PPN 12%", "Rp214,63"},
		{"Grand Total", "Rp2.165,78"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			data := sampleExport(tc.lines)
			text, pages, log := renderQuotation(t, data)

			flat := strings.Join(strings.Fields(text), " ")
			for _, w := range wants {
				if !strings.Contains(flat, w.label+" "+w.amount) {
					t.Errorf("printed PDF misses %q followed by %q", w.label, w.amount)
				}
			}
			for _, never := range []string{"Total Produk", "Pengiriman"} {
				if strings.Contains(flat, never) {
					t.Errorf("printed PDF has a %q row", never)
				}
			}
			if !strings.Contains(flat, "613802 - TEKIRO PUNCHING TOOL SET") {
				t.Error("the offer column must name the catalog item that is supplied")
			}
			if !strings.Contains(flat, "613801 PUNCHING TOOL SET") {
				t.Error("the request code must print in its own column before the request")
			}
			if tc.singlePage && pages != 1 {
				t.Errorf("pages = %d, want 1", pages)
			}
			for _, ln := range badBoxes(log) {
				t.Errorf("latex: %s", ln)
			}
		})
	}
}

// Without PPN prints no tax rows.
func TestQuotationPDF_WithoutPPN(t *testing.T) {
	data := sampleExport(1)
	data.WithPPN = false
	data.GrandTotal = data.Subtotal
	text, _, log := renderQuotation(t, data)
	flat := strings.Join(strings.Fields(text), " ")
	for _, gone := range []string{"DPP Nilai Lain", "PPN"} {
		if strings.Contains(flat, gone) {
			t.Errorf("a quotation without PPN prints %q", gone)
		}
	}
	if !strings.Contains(flat, "Grand Total Rp1.951,15") {
		t.Error("Grand Total must equal Subtotal")
	}
	for _, ln := range badBoxes(log) {
		t.Errorf("latex: %s", ln)
	}
}

// All 5 lines fit an A4 sheet.
func TestQuotationPDF_SheetFits5Lines(t *testing.T) {
	const longRequest = "MARINE RADIO HANDHELD VHF INTRINSICALLY SAFE WITH SPARE BATTERY AND CHARGER"
	const longOffer = "370021~- ENTEL HT844 VHF PORTABLE RADIO, ATEX CERTIFIED, LI-ION 2500MAH BATTERY"
	cases := []struct {
		name  string
		lines int
		long  bool
	}{
		{"sheet of 1 line", 1, false},
		{"sheet of 3 lines", 3, false},
		{"sheet of 5 lines", 5, false},
		{"sheet of 5 wrapped lines", 5, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			data := sampleExport(tc.lines)
			if tc.long {
				for i := 0; i < tc.lines; i++ {
					data.Items[i].Request = longRequest
					data.Items[i].Offer = longOffer
				}
			}
			text, pages, log := renderQuotation(t, data)
			if pages != 1 {
				t.Errorf("pages = %d, want 1", pages)
			}
			if !strings.Contains(text, "1 of 1") {
				t.Error("the page number must print on the sheet")
			}
			if !strings.Contains(text, "Director") {
				t.Error("the signature block must print on the sheet")
			}
			for _, ln := range badBoxes(log) {
				t.Errorf("latex: %s", ln)
			}
		})
	}
}

// Long part numbers wrap.
func TestQuotationPDF_LongPartNumberWraps(t *testing.T) {
	const part = "HYDRAULICPUMPSEALKITVICKERSV201P13P1C11OEMGENUINE"
	cases := []struct {
		name  string
		lines int
	}{{"sheet of 1 line", 1}, {"sheet of 8 lines", 8}}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			items := make([]QuotationItem, 0, tc.lines)
			for i := 0; i < tc.lines; i++ {
				it := productLine(int16(i+1), part, "1.00", "1000.00", "1000.00")
				it.RequestedImpa = new("IMPA" + part)
				it.OfferedName = new(part)
				items = append(items, it)
			}
			d := QuotationDetail{
				Quotation: header("1000.00", "1000.00", "0.00", "1000.00", "916.67", "110.00", "1110.00"),
				Items:     items,
			}
			data := buildPDFDocument(d, qUnits, "", "", "Director", exportNow)
			if !strings.Contains(data.Items[0].Request, `\allowbreak{}`) {
				t.Fatalf("Request %q has no break points", data.Items[0].Request)
			}

			// No overfull box means nothing overflowed.
			_, _, log := renderQuotation(t, data)
			for _, ln := range badBoxes(log) {
				t.Errorf("latex: %s", ln)
			}
		})
	}
}
