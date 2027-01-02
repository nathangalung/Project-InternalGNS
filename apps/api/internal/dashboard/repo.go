package dashboard

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
)

// Metric to query key.
var metricQuery = map[string]string{
	"quotation": "dashboard.timeseries_quotation",
	"sales":     "dashboard.timeseries_sales",
	"invoice":   "dashboard.timeseries_invoice",
	"revenue":   "dashboard.timeseries_revenue",
	"profit":    "dashboard.timeseries_profit",
	// Paid plus delivered unpaid.
	"profit_delivered": "dashboard.timeseries_profit_delivered",
	"expenses":         "dashboard.timeseries_expenses",
	"ppn":              "dashboard.timeseries_ppn",
}

// ErrUnknownMetric flags bad metric param.
var ErrUnknownMetric = errors.New("unknown metric")

type Repo struct {
	db    db.Executor
	store queries.Store
}

func NewRepo(exec db.Executor, store queries.Store) *Repo {
	return &Repo{db: exec, store: store}
}

// Summary covers [from, to), nil is all-time.
func (r *Repo) Summary(ctx context.Context, from, to *time.Time) (Summary, error) {
	s, err := r.Totals(ctx, from, to)
	if err != nil {
		return Summary{}, err
	}
	counts, err := r.statusCounts(ctx, from, to)
	if err != nil {
		return Summary{}, err
	}
	s.QuotationStatuses = fold(quotationTiles(), counts["quotation"])
	s.PoStatuses = fold(poTiles(), counts["purchase_order"])
	s.InvoiceStatuses = fold(invoiceTiles(), counts["invoice"])
	return s, nil
}

// Totals sums [from, to), nil bounds open.
func (r *Repo) Totals(ctx context.Context, from, to *time.Time) (Summary, error) {
	rows, err := r.db.Query(ctx, r.store.Get("dashboard.summary"), from, to)
	if err != nil {
		return Summary{}, fmt.Errorf("dashboard summary: %w", err)
	}
	s, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[Summary])
	if err != nil {
		return Summary{}, fmt.Errorf("dashboard summary: %w", err)
	}
	return s, nil
}

// statusCounts groups counts by entity.
func (r *Repo) statusCounts(ctx context.Context, from, to *time.Time) (map[string]map[string]int64, error) {
	rows, err := r.db.Query(ctx, r.store.Get("dashboard.status_counts"), from, to)
	if err != nil {
		return nil, fmt.Errorf("dashboard status counts: %w", err)
	}
	defer rows.Close()
	out := map[string]map[string]int64{}
	for rows.Next() {
		var entity, status string
		var n int64
		if err := rows.Scan(&entity, &status, &n); err != nil {
			return nil, fmt.Errorf("dashboard status counts: %w", err)
		}
		if out[entity] == nil {
			out[entity] = map[string]int64{}
		}
		out[entity][status] += n
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("dashboard status counts: %w", err)
	}
	return out, nil
}

// Timeseries buckets a metric by interval.
func (r *Repo) Timeseries(ctx context.Context, metric string, from, to time.Time, interval string) ([]TimeseriesPoint, error) {
	key, ok := metricQuery[metric]
	if !ok {
		return nil, ErrUnknownMetric
	}
	if interval != "day" {
		interval = "month"
	}
	return db.All[TimeseriesPoint](ctx, r.db, r.store.Get(key), from, to, interval)
}
