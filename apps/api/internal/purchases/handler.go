package purchases

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/paginate"
)

const (
	msgNotFound   = "Pembelian tidak ditemukan. Muat ulang halaman."
	msgPONotFound = "PO tidak ditemukan. Muat ulang halaman."
	msgBadID      = "invalid id"
)

type Handler struct {
	repo     *Repo
	renderer *pdfgen.Renderer
}

// newHandler wires the slice.
func newHandler(d deps.Deps) *Handler { return &Handler{repo: NewRepo(d.Pool, d.Queries)} }

// optionalID reads a positive id.
func optionalID(v string) *int64 {
	id, err := strconv.ParseInt(v, 10, 64)
	if err != nil || id <= 0 {
		return nil
	}
	return &id
}

// List handles GET /purchases.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := ListFilter{
		Q:         strings.TrimSpace(q.Get("q")),
		Statuses:  httpx.ListParam(q, "status"),
		VendorID:  optionalID(q.Get("vendorId")),
		NoReceipt: q.Get("noReceipt") == "1",
		DateFrom:  httpx.ParseDateParam(q.Get("dateFrom")),
		DateTo:    httpx.ParseDateParam(q.Get("dateTo")),
		SortBy:    q.Get("sortBy"),
		SortDir:   q.Get("sortDir"),
	}
	f.Limit, f.Offset = paginate.Parse(r)
	rows, total, err := h.repo.List(r.Context(), f)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteList(w, total, rows)
}

// Needs handles GET /purchases/needs.
func (h *Handler) Needs(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := NeedFilter{
		Q:        strings.TrimSpace(q.Get("q")),
		ClientID: optionalID(q.Get("clientId")),
		PoID:     optionalID(q.Get("poId")),
		ItemID:   optionalID(q.Get("itemId")),
		UnitID:   optionalID(q.Get("unitId")),
		Linkable: q.Get("linkable") == "1",
	}
	for _, s := range httpx.ListParam(q, "ids") {
		if id := optionalID(s); id != nil {
			f.IDs = append(f.IDs, *id)
		}
	}
	f.Limit, f.Offset = paginate.Parse(r)
	rows, total, err := h.repo.Needs(r.Context(), f)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteList(w, total, rows)
}

// ListByPO handles GET /purchases/by-po.
func (h *Handler) ListByPO(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := PoProgressFilter{
		Q:       strings.TrimSpace(q.Get("q")),
		States:  httpx.ListParam(q, "state"),
		Late:    q.Get("late") == "1",
		SortBy:  q.Get("sortBy"),
		SortDir: q.Get("sortDir"),
	}
	f.Limit, f.Offset = paginate.Parse(r)
	rows, total, err := h.repo.ListByPO(r.Context(), f)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteList(w, total, rows)
}

// ByPO handles GET /purchases/by-po/{poId}.
func (h *Handler) ByPO(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "poId", msgBadID)
	if !ok {
		return
	}
	out, err := h.repo.ByPO(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, msgPONotFound) {
		return
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

// Get handles GET /purchases/{id}.
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", msgBadID)
	if !ok {
		return
	}
	h.write(w, r, id, http.StatusOK)
}

// History handles GET /purchases/{id}/history.
func (h *Handler) History(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", msgBadID)
	if !ok {
		return
	}
	out, err := h.repo.History(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, msgNotFound) {
		return
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

// decodeInput reads a valid nota.
func decodeInput(w http.ResponseWriter, r *http.Request) (Input, bool) {
	var in Input
	if !httpx.DecodeJSON(w, r, &in) {
		return in, false
	}
	normalize(&in)
	if fields := fieldErrors(in); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return in, false
	}
	return in, true
}

// Create handles POST /purchases.
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	in, ok := decodeInput(w, r)
	if !ok {
		return
	}
	id, err := h.repo.Save(r.Context(), 0, 0, in, deps.CurrentUserID(r.Context()))
	if failed(w, r, err) {
		return
	}
	h.write(w, r, id, http.StatusCreated)
}

// Update handles PUT /purchases/{id}.
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", msgBadID)
	if !ok {
		return
	}
	ifMatch, ok := httpx.RequireIfMatch(w, r)
	if !ok {
		return
	}
	in, ok := decodeInput(w, r)
	if !ok {
		return
	}
	_, err := h.repo.Save(r.Context(), id, ifMatch, in, deps.CurrentUserID(r.Context()))
	if failed(w, r, err) {
		return
	}
	h.write(w, r, id, http.StatusOK)
}

// ChangeStatus handles PATCH /purchases/{id}/status.
func (h *Handler) ChangeStatus(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", msgBadID)
	if !ok {
		return
	}
	ifMatch, ok := httpx.RequireIfMatch(w, r)
	if !ok {
		return
	}
	var in StatusInput
	if !httpx.DecodeJSON(w, r, &in) {
		return
	}
	if fields := statusErrors(&in); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	err := h.repo.ChangeStatus(r.Context(), id, ifMatch, in, deps.CurrentUserID(r.Context()))
	if failed(w, r, err) {
		return
	}
	h.write(w, r, id, http.StatusOK)
}

// MoveToStock handles Pindahkan ke Stok.
func (h *Handler) MoveToStock(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", msgBadID)
	if !ok {
		return
	}
	lineID, ok := httpx.PathID(w, r, "lineId", msgBadID)
	if !ok {
		return
	}
	ifMatch, ok := httpx.RequireIfMatch(w, r)
	if !ok {
		return
	}
	var in MoveToStockInput
	if !httpx.DecodeJSON(w, r, &in) {
		return
	}
	in.Qty = strings.TrimSpace(in.Qty)
	if msg := qtyMsg(in.Qty); msg != "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"qty": msg}))
		return
	}
	err := h.repo.MoveToStock(r.Context(), id, lineID, ifMatch, in.Qty, deps.CurrentUserID(r.Context()))
	if failed(w, r, err) {
		return
	}
	h.write(w, r, id, http.StatusOK)
}

// failed renders a write error.
func failed(w http.ResponseWriter, r *http.Request, err error) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, ErrVersionMismatch):
		httperr.Render(w, httperr.VersionConflict())
	default:
		httperr.RenderDBErr(r.Context(), w, err)
	}
	return true
}

// write answers with a nota.
func (h *Handler) write(w http.ResponseWriter, r *http.Request, id int64, status int) {
	p, err := h.repo.Get(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, msgNotFound) {
		return
	}
	httpx.WriteJSON(w, status, p)
}
