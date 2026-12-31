package invoices

import (
	"log/slog"
	"net/http"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
)

// ExportHandler renders PDFs, never with blank parties.
type ExportHandler struct {
	repo     *Repo
	renderer *pdfgen.Renderer
	settings deps.PdfSettings
}

func NewExportHandler(repo *Repo, r *pdfgen.Renderer, s deps.PdfSettings) *ExportHandler {
	return &ExportHandler{repo: repo, renderer: r, settings: s}
}

type exportItem struct {
	No          int
	Qty         string
	Unit        string
	Name        string
	Description string
	UnitPrice   string
	Amount      string
}

type exportData struct {
	InvoiceNo         string
	ReplacesInvoiceNo string
	PONo              string
	PODate            string
	CompanyName       string
	CompanyNPWP       string
	CompanyAddress    string
	VesselName        string
	InvoiceDate       string
	DueDate           string
	Items             []exportItem
	Total             string
	Discounts         []pdfgen.DiscountRow
	Subtotal          string
	WithPPN           bool
	DPPNilaiLain      string
	PPN               string
	// Empty without a correction.
	Rounding        string
	GrandTotal      string
	PaymentTerms    string
	BankName        string
	BankAccountNo   string
	BankAccountName string
	DateLine        string
	SignerName      string
}

func (h *ExportHandler) ExportPDF(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	det, err := h.repo.documentHeader(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, "invoice not found") {
		return
	}

	items, err := h.repo.ListItems(r.Context(), id)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}

	pdf, err := h.renderer.Render(r.Context(), "invoice/Invoice.tex.tmpl", h.buildData(det, items))
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}

	if werr := pdfgen.WritePDFResponse(w, det.InvoiceNo, pdf); werr != nil {
		slog.WarnContext(r.Context(), "pdf write failed", "doc", "invoice", "id", id, "err", werr)
	}
}

// buildData maps one invoice, marks included.
func (h *ExportHandler) buildData(det InvoiceDetail, items []InvoiceItem) exportData {
	// Discount comes from the snapshot, not quotation.
	discount := pdfgen.StrDeref(det.TotalDiscount)

	poDate := ""
	if det.PoDate != nil {
		poDate = det.PoDate.Format("2 January 2006")
	}

	expItems := make([]exportItem, 0, len(items))
	totalStr := "0"
	for i, it := range items {
		unit := ""
		if it.UnitCode != nil {
			unit = *it.UnitCode
		}
		// Print gross, legacy rows print net.
		gross := it.UnitPrice
		if it.GrossUnitPrice != nil {
			gross = *it.GrossUnitPrice
		}
		amt := pdfgen.BigMul(it.Qty, gross)
		// Total covers shipping, so Total - Diskon = DPP.
		totalStr = pdfgen.BigAdd(totalStr, amt)
		name := pdfgen.ProductLabel(it.ItemName, it.ItemCode)
		if it.LineType == "shipping" && det.PPNEnabled && !det.ShippingPPN {
			name += pdfgen.UntaxedShipping
		}
		expItems = append(expItems, exportItem{
			No:          i + 1,
			Qty:         pdfgen.FormatQty(it.Qty),
			Unit:        pdfgen.LatexEscape(unit),
			Name:        name,
			Description: pdfgen.LatexAddress(lineDescription(it), pdfgen.CellKeep),
			UnitPrice:   pdfgen.FormatIDRCents(gross),
			Amount:      pdfgen.FormatIDRCents(amt),
		})
	}

	dueDate := ""
	if det.DueDate != nil {
		dueDate = det.DueDate.Format("2 January 2006")
	}

	// Pre-snapshot invoices print the configured terms.
	terms := h.settings.PaymentTerms
	if det.PaymentTerms != nil {
		terms = *det.PaymentTerms
	}

	return exportData{
		InvoiceNo:         pdfgen.LatexEscape(det.InvoiceNo),
		ReplacesInvoiceNo: pdfgen.LatexEscape(pdfgen.StrDeref(det.ReplacesInvoiceNo)),
		PONo:              pdfgen.LatexEscape(pdfgen.StrDeref(det.PoNumber)),
		PODate:            poDate,
		CompanyName:       pdfgen.LatexBreakable(det.CompanyName),
		CompanyNPWP:       pdfgen.LatexEscape(pdfgen.StrDeref(det.CompanyNpwp)),
		CompanyAddress:    pdfgen.LatexAddress(pdfgen.StrDeref(det.CompanyAddress), pdfgen.PartyKeep),
		VesselName:        pdfgen.LatexEscape(pdfgen.StrDeref(det.VesselName)),
		InvoiceDate:       det.InvoiceDate.Format("2 January 2006"),
		DueDate:           dueDate,
		Items:             expItems,
		Total:             pdfgen.FormatIDRCents(totalStr),
		Discounts:         pdfgen.DiscountRows(det.DiscountSteps, pdfgen.StrDeref(det.DiscountPct), discount),
		Subtotal:          pdfgen.FormatIDRCents(pdfgen.StrDeref(det.Dpp)),
		WithPPN:           det.PPNEnabled,
		DPPNilaiLain:      pdfgen.FormatIDRCents(pdfgen.StrDeref(det.DppNilaiLain)),
		PPN:               pdfgen.FormatIDRCents(pdfgen.StrDeref(det.PpnAmount)),
		Rounding:          roundingRow(det.Rounding),
		GrandTotal:        pdfgen.FormatIDRCents(pdfgen.StrDeref(det.Total)),
		PaymentTerms:      pdfgen.LatexEscape(terms),
		BankName:          pdfgen.LatexEscape(h.settings.BankName),
		BankAccountNo:     pdfgen.LatexEscape(h.settings.BankAccountNo),
		BankAccountName:   pdfgen.LatexEscape(h.settings.BankAccountNm),
		DateLine:          pdfgen.JakartaDateLine(det.InvoiceDate.In(tz.Jakarta())),
		SignerName:        pdfgen.LatexEscape(h.settings.SignerName),
	}
}

// roundingRow leaves out a zero correction.
func roundingRow(s string) string {
	if pdfgen.IsZero(s) {
		return ""
	}
	return pdfgen.FormatIDRCents(s)
}

// lineDescription prints saved text, else the destination.
func lineDescription(it InvoiceItem) string {
	if it.Description != nil {
		return *it.Description
	}
	dest := pdfgen.StrDeref(it.ShipDestination)
	// The shipping name already prints it.
	if strings.Contains(it.ItemName, dest) {
		return ""
	}
	return dest
}
