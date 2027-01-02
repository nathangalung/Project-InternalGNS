package dashboard

import (
	"errors"
	"net/http"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
)

// Default lookback for chart range.
const defaultMonths = 12

type Handler struct {
	repo *Repo
	// now clocks the default windows.
	now func() time.Time
}

func NewHandler(repo *Repo) *Handler {
	return &Handler{repo: repo, now: tz.Now}
}

// Summary returns KPIs, optionally per period.
func (h *Handler) Summary(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	from, to, err := parsePeriod(q.Get("from"), q.Get("to"))
	if err != nil {
		httperr.Render(w, httperr.BadRequest(err.Error()))
		return
	}
	s, err := h.repo.Summary(r.Context(), from, to)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	role := deps.CurrentUserRole(r.Context())
	if !canViewFinancial(role) {
		s.StripFinancial()
	}
	if !roles.SeesProfit(role) {
		s.TotalSales, s.TotalSalesProfit = nil, nil
	}
	httpx.WriteJSON(w, http.StatusOK, s)
}

// Timeseries returns monthly metric buckets.
func (h *Handler) Timeseries(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()

	metric := q.Get("metric")
	if metric == "" {
		httperr.Render(w, httperr.BadRequest("metric required"))
		return
	}
	role := deps.CurrentUserRole(r.Context())
	if (isFinancialMetric(metric) && !canViewFinancial(role)) || (metric == "sales" && !roles.SeesProfit(role)) {
		rolegate.Refused(w)
		return
	}

	from, to, err := parseRange(h.now(), q.Get("from"), q.Get("to"))
	if err != nil {
		httperr.Render(w, httperr.BadRequest(err.Error()))
		return
	}

	interval := q.Get("interval")
	if interval != "" && interval != "month" && interval != "day" {
		httperr.Render(w, httperr.BadRequest("interval must be month or day"))
		return
	}

	points, err := h.repo.Timeseries(r.Context(), metric, from, to, interval)
	if errors.Is(err, ErrUnknownMetric) {
		httperr.Render(w, httperr.BadRequest("unknown metric"))
		return
	}
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, points)
}

// parseRange returns [from, to) in WIB months.
func parseRange(now time.Time, rawFrom, rawTo string) (time.Time, time.Time, error) {
	to := firstOfNextMonth(now.In(tz.Jakarta()))
	from := to.AddDate(0, -defaultMonths, 0)

	f, t, err := parsePeriod(rawFrom, rawTo)
	if err != nil {
		return time.Time{}, time.Time{}, err
	}
	if f != nil {
		from = *f
	}
	if t != nil {
		to = *t
	}
	if !to.After(from) {
		return time.Time{}, time.Time{}, errRange
	}
	return from, to, nil
}

var errRange = errors.New("to must be after from")

// parsePeriod reads open bounds as nil.
func parsePeriod(rawFrom, rawTo string) (from, to *time.Time, err error) {
	if rawFrom != "" {
		t, err := time.Parse("2006-01-02", rawFrom)
		if err != nil {
			return nil, nil, errors.New("invalid from date")
		}
		from = &t
	}
	if rawTo != "" {
		t, err := time.Parse("2006-01-02", rawTo)
		if err != nil {
			return nil, nil, errors.New("invalid to date")
		}
		to = &t
	}
	if from != nil && to != nil && !to.After(*from) {
		return nil, nil, errRange
	}
	return from, to, nil
}

// firstOfNextMonth gives the exclusive upper bound.
func firstOfNextMonth(t time.Time) time.Time {
	y, m, _ := t.Date()
	return time.Date(y, m+1, 1, 0, 0, 0, 0, time.UTC)
}

// Roles allowed financial figures.
func canViewFinancial(role string) bool {
	return roles.SeesFinancialDashboard(role)
}

// Finance-only timeseries metrics.
func isFinancialMetric(metric string) bool {
	switch metric {
	case "revenue", "expenses", "profit", "profit_delivered", "ppn", "invoice":
		return true
	default:
		return false
	}
}
