package purchases

import (
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
)

const noPoNumber = "Belum ada No. PO"

type pdfItem struct {
	No, Name, Qty, Unit, Vendor, Status string
}

type pdfData struct {
	PONo, PODate, ClientName, PrintDate string
	Items                               []pdfItem
}

// buildPDF carries no price.
func buildPDF(c PoCoverage, now time.Time) pdfData {
	d := pdfData{
		PONo:       pdfgen.LatexEscape(poName(c)),
		PODate:     idDate(c.PoDate),
		ClientName: pdfgen.LatexBreakable(c.ClientName),
		PrintDate:  now.In(tz.Jakarta()).Format("02/01/2006"),
	}
	for _, r := range c.Rows {
		vendor := pdfgen.StrDeref(r.VendorName)
		if vendor == "" {
			vendor = "-"
		}
		d.Items = append(d.Items, pdfItem{
			No:     strconv.Itoa(int(r.LineNumber)),
			Name:   pdfgen.ProductLabel(r.ItemName, r.ItemCode),
			Qty:    pdfgen.FormatQty(r.Qty),
			Unit:   pdfgen.LatexEscape(pdfgen.StrDeref(r.UnitCode)),
			Vendor: pdfgen.LatexBreakable(vendor),
			Status: pdfgen.LatexEscape(r.StatusLabel),
		})
	}
	return d
}

func poName(c PoCoverage) string {
	if c.PoNumber == nil {
		return noPoNumber
	}
	return *c.PoNumber
}

// idDate turns ISO into day first.
func idDate(iso string) string {
	d, err := time.Parse(time.DateOnly, iso)
	if err != nil {
		return iso
	}
	return d.Format("02/01/2006")
}

// ExportPDF handles GET /purchases/by-po/{poId}/pdf.
func (h *Handler) ExportPDF(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "poId", msgBadID)
	if !ok {
		return
	}
	cov, err := h.repo.ByPO(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, msgPONotFound) {
		return
	}
	pdf, err := h.renderer.Render(r.Context(), "purchase_list/PurchaseList.tex.tmpl", buildPDF(cov, time.Now()))
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	if werr := pdfgen.WritePDFResponse(w, "Daftar Pembelian "+poName(cov), pdf); werr != nil {
		slog.WarnContext(r.Context(), "pdf write failed", "doc", "purchase_list", "po_id", id, "err", werr)
	}
}
