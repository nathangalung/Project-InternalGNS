package purchaseorders

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/sheet"
)

// labelHeaders name the Label columns.
var labelHeaders = []string{"No.", "Nama Item", "Qty", "Satuan", "PO Ref."}

// labelRows numbers lines as the delivery note does.
func labelRows(items []PurchaseOrderItem, poNumber string) [][]string {
	out := make([][]string, 0, len(items))
	for _, it := range items {
		if it.ItemType == "shipping" {
			continue
		}
		name := it.ItemName
		if code := pdfgen.StrDeref(it.ItemCode); code != "" {
			name = code + " - " + name
		}
		out = append(out, []string{
			strconv.Itoa(len(out) + 1), name, pdfgen.FormatQty(it.Qty), pdfgen.StrDeref(it.UnitCode), poNumber,
		})
	}
	return out
}

// ExportLabels handles GET /purchase-orders/{id}/labels.xlsx.
func (h *Handler) ExportLabels(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	po, err := h.repo.GetByID(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, "PO tidak ditemukan. Muat ulang halaman.") {
		return
	}
	items, err := h.repo.ListItems(r.Context(), id)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	number := pdfgen.StrDeref(po.PoNumber)
	workbook, err := sheet.Write("Label", labelHeaders, labelRows(items, number))
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteXLSX(w, pdfgen.SanitizeFilename(strings.TrimSpace("Label "+number)), workbook)
}
