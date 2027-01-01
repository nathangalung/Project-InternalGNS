package quotations

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	dbpkg "github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// A pre-quotation request line.
type ItemRequestRow struct {
	ID            int64      `db:"id"               json:"id"`
	QuotationID   int64      `db:"quotation_id"     json:"quotationId"`
	LineNo        int32      `db:"line_no"          json:"lineNo"`
	RequestText   string     `db:"request_text"     json:"requestText"`
	RequestImpa   *string    `db:"request_impa"     json:"requestImpa,omitempty"`
	RequestedQty  *string    `db:"requested_qty"    json:"requestedQty,omitempty"`
	RequestedUom  *string    `db:"requested_uom"    json:"requestedUom,omitempty"`
	MatchedItemID *int64     `db:"matched_item_id"  json:"matchedItemId,omitempty"`
	MatchStatus   string     `db:"match_status"     json:"matchStatus"`
	SourceType    string     `db:"source_type"      json:"sourceType"`
	SourceRef     *string    `db:"source_ref"       json:"sourceRef,omitempty"`
	Notes         *string    `db:"notes"            json:"notes,omitempty"`
	ReviewedBy    *int64     `db:"reviewed_by"      json:"reviewedBy,omitempty"`
	ReviewedAt    *time.Time `db:"reviewed_at"      json:"reviewedAt,omitempty"`
	RowVersion    int32      `db:"row_version"      json:"rowVersion"`
	CreatedBy     int64      `db:"created_by"       json:"createdBy"`
	UpdatedBy     *int64     `db:"updated_by"       json:"updatedBy,omitempty"`
	CreatedAt     time.Time  `db:"created_at"       json:"createdAt"`
	UpdatedAt     time.Time  `db:"updated_at"       json:"updatedAt"`
}

// Create request body.
type ItemRequestCreate struct {
	LineNo        int32   `json:"lineNo"`
	RequestText   string  `json:"requestText"`
	RequestImpa   *string `json:"requestImpa,omitempty"`
	RequestedQty  *string `json:"requestedQty,omitempty"`
	RequestedUom  *string `json:"requestedUom,omitempty"`
	MatchedItemID *int64  `json:"matchedItemId,omitempty"`
	MatchStatus   *string `json:"matchStatus,omitempty"`
	SourceType    *string `json:"sourceType,omitempty"`
	SourceRef     *string `json:"sourceRef,omitempty"`
	Notes         *string `json:"notes,omitempty"`
}

// Update request body (full replace).
type ItemRequestUpdate struct {
	LineNo        int32   `json:"lineNo"`
	RequestText   string  `json:"requestText"`
	RequestImpa   *string `json:"requestImpa,omitempty"`
	RequestedQty  *string `json:"requestedQty,omitempty"`
	RequestedUom  *string `json:"requestedUom,omitempty"`
	MatchedItemID *int64  `json:"matchedItemId,omitempty"`
	MatchStatus   string  `json:"matchStatus"`
	SourceType    string  `json:"sourceType"`
	SourceRef     *string `json:"sourceRef,omitempty"`
	Notes         *string `json:"notes,omitempty"`
}

// ListItemRequests returns rows for quotation.
func (r *Repo) ListItemRequests(ctx context.Context, quotationID int64) ([]ItemRequestRow, error) {
	rows, err := r.db.Query(ctx, r.store.Get("quotations.item_request_list"), quotationID)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByName[ItemRequestRow])
	if out == nil {
		out = []ItemRequestRow{}
	}
	return out, err
}

// CreateItemRequest inserts new row.
func (r *Repo) CreateItemRequest(ctx context.Context, quotationID int64, req ItemRequestCreate, userID int64) (ItemRequestRow, error) {
	var row ItemRequestRow
	rows, err := r.db.Query(ctx, r.store.Get("quotations.item_request_create"),
		quotationID, req.LineNo, req.RequestText, req.RequestImpa,
		req.RequestedQty, req.RequestedUom,
		req.MatchedItemID, req.MatchStatus, req.SourceType,
		req.SourceRef, req.Notes, userID,
	)
	if err != nil {
		return row, err
	}
	return pgx.CollectOneRow(rows, pgx.RowToStructByName[ItemRequestRow])
}

// UpdateItemRequest replaces a request, checking ifMatch.
func (r *Repo) UpdateItemRequest(
	ctx context.Context, quotationID, id int64, ifMatch int32, req ItemRequestUpdate, userID int64,
) (ItemRequestRow, error) {
	var row ItemRequestRow
	rows, err := r.db.Query(ctx, r.store.Get("quotations.item_request_update"),
		quotationID, id, ifMatch, req.LineNo, req.RequestText, req.RequestImpa,
		req.RequestedQty, req.RequestedUom,
		req.MatchedItemID, req.MatchStatus, req.SourceType,
		req.SourceRef, req.Notes, userID,
	)
	if err != nil {
		return row, err
	}
	row, err = pgx.CollectOneRow(rows, pgx.RowToStructByName[ItemRequestRow])
	return row, requestErr(err)
}

// DeleteItemRequest removes a request, respecting line claims.
func (r *Repo) DeleteItemRequest(ctx context.Context, quotationID, id, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("quotations.item_request_delete"), quotationID, id, userID)
	return requestErr(err)
}

// requestErr maps request refusals.
func requestErr(err error) error {
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok {
		switch pgErr.Code {
		case dbpkg.SQLStateVersionMismatch:
			return ErrVersionMismatch
		case dbpkg.SQLStateNotFound:
			return ErrNotFound
		}
	}
	return err
}

func (h *Handler) ListItemRequests(w http.ResponseWriter, r *http.Request) {
	qid, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	out, err := h.repo.ListItemRequests(r.Context(), qid)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func (h *Handler) CreateItemRequest(w http.ResponseWriter, r *http.Request) {
	qid, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	var req ItemRequestCreate
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if errs := validateCreateItemRequest(&req); len(errs) > 0 {
		httperr.Render(w, httperr.Unprocessable(errs))
		return
	}
	userID := deps.CurrentUserID(r.Context())
	out, err := h.repo.CreateItemRequest(r.Context(), qid, req, userID)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, out)
}

func (h *Handler) UpdateItemRequest(w http.ResponseWriter, r *http.Request) {
	qid, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	rid, ok := httpx.PathID(w, r, "rid", "invalid rid")
	if !ok {
		return
	}
	ifMatch, ok := httpx.RequireIfMatch(w, r)
	if !ok {
		return
	}
	var req ItemRequestUpdate
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if errs := validateUpdateItemRequest(&req); len(errs) > 0 {
		httperr.Render(w, httperr.Unprocessable(errs))
		return
	}
	userID := deps.CurrentUserID(r.Context())
	out, err := h.repo.UpdateItemRequest(r.Context(), qid, rid, ifMatch, req, userID)
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("Permintaan tidak ditemukan. Muat ulang halaman."))
		return
	}
	if errors.Is(err, ErrVersionMismatch) {
		httperr.Render(w, httperr.VersionConflict())
		return
	}
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func (h *Handler) DeleteItemRequest(w http.ResponseWriter, r *http.Request) {
	qid, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	rid, ok := httpx.PathID(w, r, "rid", "invalid rid")
	if !ok {
		return
	}
	err := h.repo.DeleteItemRequest(r.Context(), qid, rid, deps.CurrentUserID(r.Context()))
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, "Permintaan tidak ditemukan. Muat ulang halaman.") {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Messages for a client request row.
const (
	msgLineNoPositive      = "Nomor baris harus lebih dari 0."
	msgRequestTextRequired = "Deskripsi permintaan wajib diisi."
)

// validateCreateItemRequest checks a new request.
func validateCreateItemRequest(req *ItemRequestCreate) map[string]string {
	errs := map[string]string{}
	if msg := validate.OptionalIMPA(&req.RequestImpa); msg != "" {
		errs["requestImpa"] = msg
	}
	if req.LineNo <= 0 {
		errs["lineNo"] = msgLineNoPositive
	}
	if req.RequestText == "" {
		errs["requestText"] = msgRequestTextRequired
	}
	return errs
}

// validateUpdateItemRequest checks a request edit.
func validateUpdateItemRequest(req *ItemRequestUpdate) map[string]string {
	errs := map[string]string{}
	if msg := validate.OptionalIMPA(&req.RequestImpa); msg != "" {
		errs["requestImpa"] = msg
	}
	if req.LineNo <= 0 {
		errs["lineNo"] = msgLineNoPositive
	}
	if req.RequestText == "" {
		errs["requestText"] = msgRequestTextRequired
	}
	if req.MatchStatus == "" {
		errs["matchStatus"] = "Pilih status kecocokan."
	}
	if req.SourceType == "" {
		errs["sourceType"] = "Pilih sumber permintaan."
	}
	return errs
}
