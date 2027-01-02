package profit

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
)

// ErrNotFound means no such PO.
var ErrNotFound = errors.New("purchase order not found")

// ReportFilter narrows the report.
type ReportFilter struct {
	DateFrom, DateTo *time.Time
	ClientID         *int64
	// actual, estimate, else all
	Label           string
	SortBy, SortDir string
	Limit, Offset   int
}

type Repo struct {
	db    db.Executor
	store queries.Store
}

func NewRepo(exec db.Executor, store queries.Store) *Repo {
	return &Repo{db: exec, store: store}
}

// sortable keys of the report.
var sortable = listq.Whitelist{
	Default: "date",
	Columns: map[string]listq.Column{
		"date":      {Expr: "po.po_date", Dir: listq.Desc},
		"no":        {Expr: "po.po_number", Dir: listq.Asc},
		"client":    {Expr: "cc.name", Dir: listq.Asc},
		"sales":     {Expr: "v.sales_value", Dir: listq.Desc},
		"cost":      {Expr: "v.cost", Dir: listq.Desc},
		"estimated": {Expr: "v.estimated_profit", Dir: listq.Desc},
		"status":    {Expr: "(NOT v.is_actual)", Dir: listq.Asc},
		"profit":    {Expr: "v.profit", Dir: listq.Desc},
		"margin":    {Expr: "COALESCE(v.margin_pct, 0)", Dir: listq.Desc},
	},
}

var tiebreak = listq.Column{Expr: "po.id", Dir: listq.Desc}

// conditions renders the filter.
func conditions(f ReportFilter) *listq.Conditions {
	c := listq.New()
	if f.DateFrom != nil {
		c.And("po.po_date >= " + c.Arg(*f.DateFrom) + "::date")
	}
	if f.DateTo != nil {
		c.And("po.po_date <= " + c.Arg(*f.DateTo) + "::date")
	}
	if f.ClientID != nil {
		c.And("po.company_client_id = " + c.Arg(*f.ClientID))
	}
	switch f.Label {
	case "actual":
		c.And("v.is_actual")
	case "estimate":
		c.And("NOT v.is_actual")
	}
	return c
}

// PO reads a PO's profit.
func (r *Repo) PO(ctx context.Context, poID int64) (POProfit, error) {
	return db.Single[POProfit](ctx, r.db, ErrNotFound, r.store.Get("profit.po"), poID)
}

// Report pages rows with total.
func (r *Repo) Report(ctx context.Context, f ReportFilter) ([]ReportRow, int64, error) {
	c := conditions(f)
	var total int64
	countSQL, countArgs := c.Count(r.store.Get("profit.report_count_base"))
	if err := r.db.QueryRow(ctx, countSQL, countArgs...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count profit report: %w", err)
	}
	listSQL, listArgs := c.Select(r.store.Get("profit.report_base"),
		listq.OrderBy(sortable, f.SortBy, f.SortDir, tiebreak), listq.Page(f.Limit, f.Offset))
	rows, err := r.db.Query(ctx, listSQL, listArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("profit report: %w", err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByName[ReportRow])
	if err != nil {
		return nil, 0, fmt.Errorf("profit report: %w", err)
	}
	return out, total, nil
}

// Summary totals every matching row.
func (r *Repo) Summary(ctx context.Context, f ReportFilter) (ReportSummary, error) {
	sql, args := conditions(f).Count(r.store.Get("profit.report_summary_base"))
	rows, err := r.db.Query(ctx, sql, args...)
	if err != nil {
		return ReportSummary{}, fmt.Errorf("profit summary: %w", err)
	}
	s, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[ReportSummary])
	if err != nil {
		return ReportSummary{}, fmt.Errorf("profit summary: %w", err)
	}
	return s, nil
}
