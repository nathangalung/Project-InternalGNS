package stock

import (
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/paginate"
)

// msgNotFound: balance is gone.
const msgNotFound = "Stok produk ini tidak ditemukan. Muat ulang halaman."

type Handler struct {
	repo *Repo
}

// newHandler wires the slice.
func newHandler(d deps.Deps) *Handler { return &Handler{repo: NewRepo(d.Pool, d.Queries)} }

// parseFilter reads list filters.
func parseFilter(r *http.Request) ListFilter {
	q := r.URL.Query()
	f := ListFilter{
		Q:         strings.TrimSpace(q.Get("q")),
		ShowEmpty: q.Get("empty") == "1",
		SortBy:    q.Get("sortBy"),
		SortDir:   q.Get("sortDir"),
	}
	f.Limit, f.Offset = paginate.Parse(r)
	return f
}

// List handles GET /stock.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	rows, total, err := h.repo.List(r.Context(), parseFilter(r))
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteList(w, total, rows)
}

// Summary handles GET /stock/summary.
func (h *Handler) Summary(w http.ResponseWriter, r *http.Request) {
	s, err := h.repo.Summary(r.Context(), parseFilter(r))
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, s)
}

// balanceKey reads the path key.
func balanceKey(w http.ResponseWriter, r *http.Request) (int64, int16, bool) {
	item, ok := httpx.PathID(w, r, "itemId", "invalid item id")
	if !ok {
		return 0, 0, false
	}
	unit, ok := httpx.PathID(w, r, "unitId", "invalid unit id")
	if !ok {
		return 0, 0, false
	}
	if int64(int16(unit)) != unit {
		httperr.Render(w, httperr.BadRequest("invalid unit id"))
		return 0, 0, false
	}
	return item, int16(unit), true
}

// Get handles one balance.
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	item, unit, ok := balanceKey(w, r)
	if !ok {
		return
	}
	b, err := h.repo.Get(r.Context(), item, unit)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, msgNotFound) {
		return
	}
	httpx.WriteJSON(w, http.StatusOK, b)
}

// Movements handles one balance's ledger.
func (h *Handler) Movements(w http.ResponseWriter, r *http.Request) {
	item, unit, ok := balanceKey(w, r)
	if !ok {
		return
	}
	_, err := h.repo.Get(r.Context(), item, unit)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, msgNotFound) {
		return
	}
	limit, offset := paginate.Parse(r)
	rows, total, err := h.repo.Movements(r.Context(), item, unit, limit, offset)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteList(w, total, rows)
}

// Opening handles Stok Awal.
func (h *Handler) Opening(w http.ResponseWriter, r *http.Request) {
	var in OpeningInput
	if !decode(w, r, &in, func() map[string]string { return openingErrors(&in) }) {
		return
	}
	m, err := h.repo.Opening(r.Context(), in, deps.CurrentUserID(r.Context()))
	created(w, r, m, err)
}

// Adjust handles Sesuaikan.
func (h *Handler) Adjust(w http.ResponseWriter, r *http.Request) {
	var in AdjustInput
	if !decode(w, r, &in, func() map[string]string { return adjustErrors(&in) }) {
		return
	}
	m, err := h.repo.Adjust(r.Context(), in, deps.CurrentUserID(r.Context()))
	created(w, r, m, err)
}

// Take handles Ambil dari Stok.
func (h *Handler) Take(w http.ResponseWriter, r *http.Request) {
	var in TakeInput
	if !decode(w, r, &in, func() map[string]string { return takeErrors(&in) }) {
		return
	}
	m, err := h.repo.Take(r.Context(), in, deps.CurrentUserID(r.Context()))
	created(w, r, m, err)
}

// Return puts a take back.
func (h *Handler) Return(w http.ResponseWriter, r *http.Request) {
	var in TakeInput
	if !decode(w, r, &in, func() map[string]string { return takeErrors(&in) }) {
		return
	}
	m, err := h.repo.Return(r.Context(), in, deps.CurrentUserID(r.Context()))
	created(w, r, m, err)
}

// decode reads, checks body.
func decode(w http.ResponseWriter, r *http.Request, dst any, check func() map[string]string) bool {
	if !httpx.DecodeJSON(w, r, dst) {
		return false
	}
	if fields := check(); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return false
	}
	return true
}

// created answers a ledger write.
func created(w http.ResponseWriter, r *http.Request, m Movement, err error) {
	var pg *pgconn.PgError
	switch {
	// Stale count reloads page.
	case errors.As(err, &pg) && pg.Code == db.SQLStateVersionMismatch:
		httperr.Render(w, httperr.VersionConflict())
	case err != nil:
		httperr.RenderDBErrCtx(r.Context(), w, err)
	default:
		httpx.WriteJSON(w, http.StatusCreated, m)
	}
}
