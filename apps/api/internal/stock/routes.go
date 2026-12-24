package stock

import (
	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
)

// Routes mounts the stock API.
func Routes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	h := newHandler(d)

	r.Get("/", h.List)
	r.Get("/summary", h.Summary)
	r.Post("/opening", h.Opening)
	r.Post("/adjustments", h.Adjust)
	r.Post("/takes", h.Take)
	r.Post("/returns", h.Return)
	r.Get("/{itemId}/{unitId}", h.Get)
	r.Get("/{itemId}/{unitId}/movements", h.Movements)
	return r
}
