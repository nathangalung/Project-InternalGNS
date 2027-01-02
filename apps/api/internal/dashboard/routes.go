package dashboard

import (
	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
)

// Dashboard chi router.
func Routes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	h := NewHandler(NewRepo(d.Pool, d.Queries))

	r.Get("/summary", h.Summary)
	r.Get("/tasks", h.Tasks)
	r.Get("/timeseries", h.Timeseries)
	r.With(rolegate.Deny(roles.FinanceInput)).Get("/rankings", h.Rankings)
	r.With(rolegate.Deny(roles.OperationalInput, roles.Finance, roles.FinanceInput)).Get("/findings", h.Findings)
	r.With(rolegate.Deny(roles.Operational, roles.OperationalInput)).Get("/bills", h.Bills)
	r.Get("/export.xlsx", h.Export)

	return r
}
