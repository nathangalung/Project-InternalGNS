package dashboard

import (
	"context"
	"net/http"
	"slices"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
)

// RankingRow is a ranked record.
type RankingRow struct {
	ID   int64  `db:"id"   json:"id"`
	Name string `db:"name" json:"name"`
	// Products only.
	Unit *string `db:"unit" json:"unit,omitempty"`
	// Sales before PPN, vendors harga beli.
	Value          *string  `db:"value"           json:"value,omitempty"`
	SharePct       *float64 `db:"share_pct"       json:"sharePct,omitempty"`
	Profit         *string  `db:"profit"          json:"profit,omitempty"`
	PoCount        int64    `db:"po_count"        json:"poCount"`
	QuotationCount int64    `db:"quotation_count" json:"quotationCount"`
	// The sorted figure, a span earlier.
	Previous *string `db:"previous" json:"previous,omitempty"`
}

var (
	rankingSubjects = []string{"goods", "service", "client", "vendor"}
	rankingSorts    = []string{"value", "profit", "po", "quotation"}
)

// Vendors rank by harga beli.
func seesRankingValue(role, subject string) bool {
	if subject == "vendor" {
		return roles.SeesCost(role)
	}
	return roles.SeesSelling(role)
}

func seesRankingProfit(role, subject string) bool {
	return subject != "vendor" && roles.SeesProfit(role)
}

// Rankings lists the top 5.
func (r *Repo) Rankings(ctx context.Context, from, to, prevFrom, prevTo *time.Time, subject, sort string) ([]RankingRow, error) {
	return db.All[RankingRow](ctx, r.db, r.store.Get("dashboard.rankings"), from, to, subject, sort, prevFrom, prevTo)
}

// Rankings handles GET /dashboard/rankings.
func (h *Handler) Rankings(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	from, to, err := parsePeriod(q.Get("from"), q.Get("to"))
	if err != nil {
		httperr.Render(w, httperr.BadRequest(err.Error()))
		return
	}
	prevFrom, prevTo, err := parsePeriod(q.Get("prevFrom"), q.Get("prevTo"))
	if err != nil || (prevFrom == nil) != (prevTo == nil) || (prevTo != nil && (from == nil || prevTo.After(*from))) {
		httperr.Render(w, httperr.BadRequest("prevFrom and prevTo must be a span before from"))
		return
	}
	subject, sort := q.Get("subject"), q.Get("sort")
	if !slices.Contains(rankingSubjects, subject) || !slices.Contains(rankingSorts, sort) {
		httperr.Render(w, httperr.BadRequest("unknown subject or sort"))
		return
	}
	role := deps.CurrentUserRole(r.Context())
	value, profit := seesRankingValue(role, subject), seesRankingProfit(role, subject)
	if (sort == "value" && !value) || (sort == "profit" && !profit) {
		rolegate.Refused(w)
		return
	}
	rows, err := h.repo.Rankings(r.Context(), from, to, prevFrom, prevTo, subject, sort)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	for i := range rows {
		if !value {
			rows[i].Value, rows[i].SharePct = nil, nil
		}
		if !profit {
			rows[i].Profit = nil
		}
	}
	httpx.WriteJSON(w, http.StatusOK, rows)
}
