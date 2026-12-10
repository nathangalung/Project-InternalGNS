package invoices

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
)

// msgOneRecipient refuses a contact and the company.
const msgOneRecipient = "Pilih narahubung atau email perusahaan, tidak keduanya."

// UpdateRecipient picks who the invoice is sent to.
func (h *Handler) UpdateRecipient(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	var req UpdateRecipientRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	ifMatch, err := httpx.ParseIfMatch(r.Header.Get("If-Match"))
	if err != nil {
		httperr.Render(w, httperr.BadRequest("invalid If-Match header"))
		return
	}
	if ifMatch == nil {
		httperr.Render(w, httperr.BadRequest("If-Match header required"))
		return
	}
	if req.BillToCompany && req.ContactID != nil {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"contactId": msgOneRecipient}))
		return
	}
	v, err := h.repo.UpdateRecipient(r.Context(), id, req, deps.CurrentUserID(r.Context()), ifMatch)
	if err != nil {
		switch {
		case errors.Is(err, ErrNotFound):
			httperr.Render(w, httperr.NotFound("invoice not found"))
		case errors.Is(err, ErrVersionMismatch):
			httperr.Render(w, httperr.VersionConflict())
		default:
			httperr.RenderDBErrCtx(r.Context(), w, err)
		}
		return
	}
	httpx.WriteJSON(w, http.StatusOK, RecipientUpdatedResponse{RowVersion: v})
}

// UpdateRecipient stores the choice, returning row_version.
func (r *Repo) UpdateRecipient(
	ctx context.Context, id int64, req UpdateRecipientRequest, actorID int64, ifMatch *int32,
) (int32, error) {
	var v int32
	err := r.db.QueryRow(ctx, r.store.Get("invoices.update_recipient"),
		id, ifMatch, req.ContactID, req.BillToCompany, actorID).Scan(&v)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == db.SQLStateVersionMismatch {
		return 0, ErrVersionMismatch
	}
	if err != nil {
		return 0, classifyPgErr(err)
	}
	return v, nil
}
