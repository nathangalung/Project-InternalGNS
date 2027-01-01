package invoices

import "github.com/nathangalung/internalgns/apps/api/internal/pdfgen"

// PDFTotalsForTest exposes pdfDocument to invoices_test.
type PDFTotalsForTest struct {
	Total          string
	HasDiscount    bool
	DiscountPct    string
	DiscountAmount string
	// Every printed discount row.
	Discounts        []pdfgen.DiscountRow
	Subtotal         string
	OtherTaxBase     string
	PPN              string
	GrandTotal       string
	LineNames        []string
	LineDescriptions []string
	LineUnitPrices   []string
	LineAmounts      []string
}

// Totals block as printed.
func (h *ExportHandler) PDFTotalsForTest(det InvoiceDetail, items []InvoiceItem) PDFTotalsForTest {
	d := h.buildDocument(det, items)
	out := PDFTotalsForTest{
		Total: d.Total, HasDiscount: len(d.Discounts) > 0, Discounts: d.Discounts, Subtotal: d.Subtotal,
		OtherTaxBase: d.OtherTaxBase, PPN: d.PPN, GrandTotal: d.GrandTotal,
	}
	if len(d.Discounts) == 1 {
		out.DiscountPct, out.DiscountAmount = d.Discounts[0].Pct, d.Discounts[0].Amount
	}
	for _, it := range d.Items {
		out.LineNames = append(out.LineNames, it.Name)
		out.LineDescriptions = append(out.LineDescriptions, it.Description)
		out.LineUnitPrices = append(out.LineUnitPrices, it.UnitPrice)
		out.LineAmounts = append(out.LineAmounts, it.Amount)
	}
	return out
}

// PDFHeaderForTest is the header.
type PDFHeaderForTest struct {
	PONo, PODate, CompanyNPWP, InvoiceDate, DueDate              string
	CompanyName, CompanyAddress, ReplacesInvoiceNo, PaymentTerms string
}

// Header block as printed.
func (h *ExportHandler) PDFHeaderForTest(det InvoiceDetail, items []InvoiceItem) PDFHeaderForTest {
	d := h.buildDocument(det, items)
	return PDFHeaderForTest{
		PONo: d.PONo, PODate: d.PODate,
		CompanyNPWP: d.CompanyNPWP, InvoiceDate: d.InvoiceDate, DueDate: d.DueDate,
		CompanyName: d.CompanyName, CompanyAddress: d.CompanyAddress,
		ReplacesInvoiceNo: d.ReplacesInvoiceNo,
		PaymentTerms:      d.PaymentTerms,
	}
}
