package profit

import (
	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
)

// Routes mounts the profit API.
func Routes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	h := newHandler(d)

	r.Get("/purchase-orders/{poId}", h.PO)
	r.Get("/report", h.Report)
	r.Get("/report/summary", h.Summary)
	r.Get("/report/export.xlsx", h.Export)
	return r
}
