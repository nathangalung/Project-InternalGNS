package invoices

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
)

// totalText fits NUMERIC(15,2).
var totalText = regexp.MustCompile(`^[0-9]{1,13}(\.[0-9]{1,2})?$`)

// UpdateRounding handles PATCH /invoices/{id}/rounding.
func (h *Handler) UpdateRounding(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	ifMatch, ok := httpx.RequireIfMatch(w, r)
	if !ok {
		return
	}
	var req RoundingRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	req.Total = strings.TrimSpace(req.Total)
	if !totalText.MatchString(req.Total) {
		httperr.Render(w, httperr.Unprocessable(map[string]string{
			"total": "Total harus angka dengan paling banyak 2 desimal.",
		}))
		return
	}
	err := h.repo.Round(r.Context(), id, ifMatch, req.Total, deps.CurrentUserID(r.Context()))
	if errors.Is(err, ErrVersionMismatch) {
		httperr.Render(w, httperr.VersionConflict())
		return
	}
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, "Invoice tidak ditemukan. Muat ulang halaman.") {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Round corrects the total, number unchanged.
func (r *Repo) Round(ctx context.Context, id int64, ifMatch int32, total string, actorID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("invoices.round"), id, ifMatch, total, actorID)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == db.SQLStateVersionMismatch {
		return ErrVersionMismatch
	}
	return classifyPgErr(err)
}
