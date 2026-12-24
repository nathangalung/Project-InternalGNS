package purchases

import (
	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
)

// Routes mounts the Pembelian API.
func Routes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	h := newHandler(d)

	r.Get("/", h.List)
	r.Post("/", h.Create)
	r.Get("/needs", h.Needs)
	r.Get("/by-po/{poId}", h.ByPO)
	r.Get("/{id}", h.Get)
	r.Put("/{id}", h.Update)
	r.Patch("/{id}/status", h.ChangeStatus)
	r.Post("/{id}/lines/{lineId}/to-stock", h.MoveToStock)
	r.Get("/{id}/history", h.History)
	return r
}
