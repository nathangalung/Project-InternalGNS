package dashboard

import (
	"context"
	"net/http"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
)

// FindingRecord is a client or product.
type FindingRecord struct {
	ID   int64  `db:"id"   json:"id"`
	Name string `db:"name" json:"name"`
	// POs or quotations.
	Count int64 `db:"count" json:"count"`
	// All found, beyond those listed.
	Total int64 `db:"total" json:"total"`
}

// Findings are sales to follow up.
type Findings struct {
	ClientsStopped       []FindingRecord `json:"clientsStopped"`
	ProductsNeverOrdered []FindingRecord `json:"productsNeverOrdered"`
}

// Findings reads the past year.
func (r *Repo) Findings(ctx context.Context) (Findings, error) {
	clients, err := db.All[FindingRecord](ctx, r.db, r.store.Get("dashboard.clients_stopped"))
	if err != nil {
		return Findings{}, err
	}
	products, err := db.All[FindingRecord](ctx, r.db, r.store.Get("dashboard.products_never_ordered"))
	return Findings{ClientsStopped: clients, ProductsNeverOrdered: products}, err
}

// Findings handles GET /dashboard/findings.
func (h *Handler) Findings(w http.ResponseWriter, r *http.Request) {
	out, err := h.repo.Findings(r.Context())
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}
