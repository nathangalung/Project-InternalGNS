package profit

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/paginate"
)

// msgNotFound says PO is gone.
const msgNotFound = "PO tidak ditemukan. Muat ulang halaman."

type Handler struct {
	repo *Repo
}

// newHandler wires the slice.
func newHandler(d deps.Deps) *Handler { return &Handler{repo: NewRepo(d.Pool, d.Queries)} }

// parseFilter reads report filters.
func parseFilter(r *http.Request) ReportFilter {
	q := r.URL.Query()
	f := ReportFilter{
		DateFrom: httpx.ParseDateParam(q.Get("dateFrom")),
		DateTo:   httpx.ParseDateParam(q.Get("dateTo")),
		Label:    strings.TrimSpace(q.Get("label")),
		SortBy:   q.Get("sortBy"),
		SortDir:  q.Get("sortDir"),
	}
	if id, err := strconv.ParseInt(q.Get("clientId"), 10, 64); err == nil && id > 0 {
		f.ClientID = &id
	}
	return f
}

// PO handles a PO's profit.
func (h *Handler) PO(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "poId", "invalid id")
	if !ok {
		return
	}
	p, err := h.repo.PO(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, msgNotFound) {
		return
	}
	httpx.WriteJSON(w, http.StatusOK, p)
}

// Report handles GET /profit/report.
func (h *Handler) Report(w http.ResponseWriter, r *http.Request) {
	f := parseFilter(r)
	f.Limit, f.Offset = paginate.Parse(r)
	rows, total, err := h.repo.Report(r.Context(), f)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteList(w, total, rows)
}

// Summary totals the report.
func (h *Handler) Summary(w http.ResponseWriter, r *http.Request) {
	s, err := h.repo.Summary(r.Context(), parseFilter(r))
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, s)
}

// Export handles the report XLSX.
func (h *Handler) Export(w http.ResponseWriter, r *http.Request) {
	f := parseFilter(r)
	f.Limit, f.Offset = listq.Unbounded, 0
	rows, total, err := h.repo.Report(r.Context(), f)
	var workbook []byte
	if err == nil {
		httpx.WarnIfTruncated(r.Context(), "profit.export", total, len(rows))
		workbook, err = reportSheet(rows)
	}
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteXLSX(w, "profit-report-export", workbook)
}
