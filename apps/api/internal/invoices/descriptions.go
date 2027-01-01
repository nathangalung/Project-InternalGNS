package invoices

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// maxDescription matches invoice_items.description.
const maxDescription = 500

// UpdateDescriptions saves line texts, If-Match required.
func (h *Handler) UpdateDescriptions(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	var req UpdateDescriptionsRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	ifMatch, ok := httpx.RequireIfMatch(w, r)
	if !ok {
		return
	}
	if fields := validateDescriptions(req.Lines); len(fields) > 0 {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	v, err := h.repo.UpdateDescriptions(r.Context(), id, req.Lines, deps.CurrentUserID(r.Context()), &ifMatch)
	if err != nil {
		switch {
		case errors.Is(err, ErrNotFound):
			httperr.Render(w, httperr.NotFound("Invoice tidak ditemukan. Muat ulang halaman."))
		case errors.Is(err, ErrVersionMismatch):
			httperr.Render(w, httperr.VersionConflict())
		default:
			httperr.RenderDBErr(r.Context(), w, err)
		}
		return
	}
	httpx.WriteJSON(w, http.StatusOK, DescriptionsUpdatedResponse{RowVersion: v})
}

// validateDescriptions checks and trims, empty clears.
func validateDescriptions(lines []LineDescription) map[string]string {
	if len(lines) == 0 {
		return map[string]string{"lines": "Isi deskripsi untuk minimal 1 baris."}
	}
	f := validate.Fields{}
	seen := make(map[int64]bool, len(lines))
	for i := range lines {
		key := "lines[" + strconv.Itoa(i) + "]."
		l := &lines[i]
		l.Description = strings.TrimSpace(l.Description)
		switch {
		case l.LineID <= 0:
			f.Add(key+"lineId", "Baris invoice tidak dikenal. Muat ulang halaman.")
		case seen[l.LineID]:
			f.Add(key+"lineId", "Baris ini terkirim 2 kali.")
		}
		seen[l.LineID] = true
		if utf8.RuneCountInString(l.Description) > maxDescription {
			f.Add(key+"description", fmt.Sprintf("Deskripsi paling banyak %d karakter.", maxDescription))
		}
	}
	return f.Result()
}
