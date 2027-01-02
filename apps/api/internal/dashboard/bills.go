package dashboard

import (
	"context"
	"net/http"

	"github.com/jackc/pgx/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
)

// BillRow is a client's or vendor's open bills.
type BillRow struct {
	ID         int64   `db:"id"          json:"id"`
	Name       string  `db:"name"        json:"name"`
	Count      int64   `db:"count"       json:"count"`
	Amount     string  `db:"amount"      json:"amount"`
	LateAmount string  `db:"late_amount" json:"lateAmount"`
	DaysLate   int64   `db:"days_late"   json:"daysLate"`
	SharePct   float64 `db:"share_pct"   json:"sharePct"`
}

// CashOutlook is the next 30 days.
type CashOutlook struct {
	Balance    string `db:"balance"    json:"balance"`
	Receivable string `db:"receivable" json:"receivable"`
	Payable    string `db:"payable"    json:"payable"`
}

// Bills are the largest open bills.
type Bills struct {
	Receivables []BillRow    `json:"receivables"`
	Payables    []BillRow    `json:"payables,omitempty"`
	Outlook     *CashOutlook `json:"outlook,omitempty"`
}

// Bills adds payables for finance heads.
func (r *Repo) Bills(ctx context.Context, head bool) (Bills, error) {
	receivables, err := db.All[BillRow](ctx, r.db, r.store.Get("dashboard.top_receivables"))
	if err != nil || !head {
		return Bills{Receivables: receivables}, err
	}
	payables, err := db.All[BillRow](ctx, r.db, r.store.Get("dashboard.top_payables"))
	if err != nil {
		return Bills{}, err
	}
	outlook, err := db.Single[CashOutlook](ctx, r.db, pgx.ErrNoRows, r.store.Get("dashboard.cash_outlook"))
	return Bills{Receivables: receivables, Payables: payables, Outlook: &outlook}, err
}

// Bills handles GET /dashboard/bills.
func (h *Handler) Bills(w http.ResponseWriter, r *http.Request) {
	out, err := h.repo.Bills(r.Context(), canViewFinancial(deps.CurrentUserRole(r.Context())))
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}
