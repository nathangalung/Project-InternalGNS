package purchaseorders

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
)

// DeliveryNoteHandler renders delivery note PDFs.
type DeliveryNoteHandler struct {
	repo     *Repo
	clients  *clients.Repo
	renderer *pdfgen.Renderer
}

func NewDeliveryNoteHandler(
	repo *Repo,
	c *clients.Repo,
	r *pdfgen.Renderer,
) *DeliveryNoteHandler {
	return &DeliveryNoteHandler{repo: repo, clients: c, renderer: r}
}

type deliveryNoteLine struct {
	No   int
	Qty  string
	Unit string
	Name string
	Note string
}

type deliveryNoteDocument struct {
	DeliveryNoteNo string
	PONo           string
	PODate         string
	CompanyName    string
	CompanyAddress string
	DateLine       string
	Items          []deliveryNoteLine
}

func (h *DeliveryNoteHandler) ExportPDF(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	po, err := h.repo.GetByID(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, "PO tidak ditemukan. Muat ulang halaman.") {
		return
	}

	// The first download issues the number.
	if workStarted(po) && (po.DeliveryNoteNumber == nil || *po.DeliveryNoteNumber == "") {
		if _, err := h.repo.IssueDeliveryNote(r.Context(), id, deps.CurrentUserID(r.Context())); err != nil &&
			!errors.Is(err, ErrLocked) {
			httperr.RenderDBErr(r.Context(), w, err)
			return
		}
		if po, err = h.repo.GetByID(r.Context(), id); err != nil {
			httperr.RenderDBErr(r.Context(), w, err)
			return
		}
	}

	dnNo, ok := issuedDeliveryNote(po)
	if !ok {
		httperr.Render(w, httperr.Conflict(
			"Surat jalan tersedia setelah status PO Dalam Progres."))
		return
	}

	items, err := h.repo.ListItems(r.Context(), id)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}

	document, err := h.buildDocument(r.Context(), po, dnNo, items)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}

	pdf, err := h.renderer.Render(r.Context(), "delivery_note/DeliveryNote.tex.tmpl", document)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}

	if werr := pdfgen.WritePDFResponse(w, dnNo, pdf); werr != nil {
		slog.WarnContext(r.Context(), "pdf write failed", "doc", "delivery_note", "po_id", id, "err", werr)
	}
}

// workStarted is Dalam Progres or Dikirim.
func workStarted(po PurchaseOrder) bool {
	return po.Status == StatusOnProgress || po.Status == StatusDelivered
}

// A PO reverted below ON_PROGRESS cannot print.
func issuedDeliveryNote(po PurchaseOrder) (string, bool) {
	if !workStarted(po) {
		return "", false
	}
	if po.DeliveryNoteNumber == nil || *po.DeliveryNoteNumber == "" {
		return "", false
	}
	return *po.DeliveryNoteNumber, true
}

// A failed client read errors, never blanks.
func (h *DeliveryNoteHandler) buildDocument(ctx context.Context, po PurchaseOrder, dnNo string, items []PurchaseOrderItem) (deliveryNoteDocument, error) {
	client, err := h.clients.GetByID(ctx, po.CompanyClientID)
	if err != nil && !errors.Is(err, clients.ErrNotFound) {
		return deliveryNoteDocument{}, fmt.Errorf("delivery note client: %w", err)
	}
	address := deliveryNoteAddress(items, pdfgen.StrDeref(client.Address))

	return deliveryNoteDocument{
		DeliveryNoteNo: pdfgen.LatexEscape(dnNo),
		PONo:           pdfgen.LatexBreakable(pdfgen.StrDeref(po.PoNumber)),
		PODate:         po.PoDate.In(tz.Jakarta()).Format("2 January 2006"),
		CompanyName:    pdfgen.LatexBreakable(po.CompanyName),
		CompanyAddress: pdfgen.LatexAddress(address, pdfgen.PartyKeep),
		DateLine:       pdfgen.JakartaDateLine(deliveryNoteDate(po).In(tz.Jakarta())),
		Items:          deliveryNoteItems(items, address),
	}, nil
}

// Dated at issue, legacy uses PO date.
func deliveryNoteDate(po PurchaseOrder) time.Time {
	if po.DeliveryNoteDate != nil {
		return *po.DeliveryNoteDate
	}
	return po.PoDate
}

// The shipping charge is billed, not delivered.
func deliveryNoteItems(items []PurchaseOrderItem, address string) []deliveryNoteLine {
	out := make([]deliveryNoteLine, 0, len(items))
	for _, it := range items {
		if it.ItemType == "shipping" {
			continue
		}
		note := defaultNote(it, address)
		if it.DnNote != nil {
			note = *it.DnNote
		}
		out = append(out, deliveryNoteLine{
			No:   len(out) + 1,
			Qty:  pdfgen.FormatQty(it.Qty),
			Unit: pdfgen.LatexEscape(pdfgen.StrDeref(it.UnitCode)),
			Name: pdfgen.ProductLabel(it.ItemName, it.ItemCode),
			Note: pdfgen.LatexAddress(note, pdfgen.CellKeep),
		})
	}
	return out
}

// Shipping line, shared line place, else client.
func deliveryNoteAddress(items []PurchaseOrderItem, clientAddress string) string {
	if addr, ok := linesAddress(items); ok {
		return addr
	}
	return clientAddress
}

// linesAddress is false for none or several.
func linesAddress(items []PurchaseOrderItem) (string, bool) {
	for _, it := range items {
		if it.ItemType == "shipping" && filled(it.ShipDestination) {
			return *it.ShipDestination, true
		}
	}
	shared := ""
	for _, it := range items {
		if it.ItemType != "product" || !filled(it.ShipDestination) {
			continue
		}
		if shared == "" {
			shared = *it.ShipDestination
		} else if !sameAddress(shared, *it.ShipDestination) {
			return "", false
		}
	}
	return shared, shared != ""
}

// Lines going elsewhere say where they go.
func defaultNote(it PurchaseOrderItem, address string) string {
	if it.ItemType != "product" || !filled(it.ShipDestination) || sameAddress(*it.ShipDestination, address) {
		return ""
	}
	return "Deliver to: " + pdfgen.NormalizeAddress(*it.ShipDestination)
}

// withNoteDefaults fills each starting note.
func withNoteDefaults(items []PurchaseOrderItem, address string) {
	for i := range items {
		items[i].DnNoteDefault = defaultNote(items[i], address)
	}
}

// sameAddress ignores spacing and case.
func sameAddress(a, b string) bool {
	return strings.EqualFold(pdfgen.NormalizeAddress(a), pdfgen.NormalizeAddress(b))
}
