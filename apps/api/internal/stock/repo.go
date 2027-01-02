package stock

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
)

// ErrNotFound means no such balance.
var ErrNotFound = errors.New("stock not found")

type Repo struct {
	db    db.Executor
	store queries.Store
}

func NewRepo(exec db.Executor, store queries.Store) *Repo {
	return &Repo{db: exec, store: store}
}

// ListFilter narrows the balances.
type ListFilter struct {
	Q         string
	ShowEmpty bool
	SortBy    string
	SortDir   string
	Limit     int
	Offset    int
}

var sortable = listq.Whitelist{
	Default: "name",
	Columns: map[string]listq.Column{
		"name":      {Expr: "i.name", Dir: listq.Asc},
		"unit":      {Expr: "u.code", Dir: listq.Asc},
		"avgCost":   {Expr: "b.avg_cost", Dir: listq.Desc},
		"lastMoved": {Expr: "b.last_moved_at", Dir: listq.Desc},
		"qty":       {Expr: "b.qty", Dir: listq.Desc},
		"value":     {Expr: "b.value", Dir: listq.Desc},
	},
}

// conditions renders a filter.
func conditions(f ListFilter) *listq.Conditions {
	c := listq.New()
	if f.Q != "" {
		p := c.Arg(listq.Contains(f.Q))
		c.And("(i.name ILIKE " + p + " OR i.impa_code ILIKE " + p + ")")
	}
	if !f.ShowEmpty {
		c.And("b.qty <> 0")
	}
	return c
}

// List pages balances with total.
func (r *Repo) List(ctx context.Context, f ListFilter) ([]Balance, int64, error) {
	c := conditions(f)
	var total int64
	countSQL, countArgs := c.Count(r.store.Get("stock.list_count_base"))
	if err := r.db.QueryRow(ctx, countSQL, countArgs...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count stock: %w", err)
	}
	order := listq.OrderBy(sortable, f.SortBy, f.SortDir, listq.Column{Expr: "b.item_id, b.unit_id", Dir: listq.Asc})
	listSQL, listArgs := c.Select(r.store.Get("stock.list_base"), order, listq.Page(f.Limit, f.Offset))
	rows, err := r.db.Query(ctx, listSQL, listArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("list stock: %w", err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByName[Balance])
	return out, total, err
}

// Summary totals unpaged matches.
func (r *Repo) Summary(ctx context.Context, f ListFilter) (Summary, error) {
	sql, args := conditions(f).Count(r.store.Get("stock.summary_base"))
	rows, err := r.db.Query(ctx, sql, args...)
	if err != nil {
		return Summary{}, fmt.Errorf("sum stock: %w", err)
	}
	return pgx.CollectOneRow(rows, pgx.RowToStructByName[Summary])
}

// Get reads a balance.
func (r *Repo) Get(ctx context.Context, itemID int64, unitID int16) (Balance, error) {
	return db.Single[Balance](ctx, r.db, ErrNotFound, r.store.Get("stock.get"), itemID, unitID)
}

// Movements pages newest first.
func (r *Repo) Movements(ctx context.Context, itemID int64, unitID int16, limit, offset int) ([]Movement, int64, error) {
	var total int64
	if err := r.db.QueryRow(ctx, r.store.Get("stock.movements_count"), itemID, unitID).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count movements: %w", err)
	}
	p := listq.Page(limit, offset)
	out, err := r.movements(ctx, itemID, unitID, nil, p.Limit, p.Offset)
	return out, total, err
}

// Movement reads a row.
func (r *Repo) Movement(ctx context.Context, id int64) (Movement, error) {
	var itemID int64
	var unitID int16
	if err := r.db.QueryRow(ctx, r.store.Get("stock.movement_key"), id).Scan(&itemID, &unitID); err != nil {
		return Movement{}, fmt.Errorf("movement key: %w", err)
	}
	out, err := r.movements(ctx, itemID, unitID, &id, 1, 0)
	if err != nil {
		return Movement{}, err
	}
	return out[0], nil
}

func (r *Repo) movements(ctx context.Context, itemID int64, unitID int16, id *int64, limit, offset int) ([]Movement, error) {
	rows, err := r.db.Query(ctx, r.store.Get("stock.movements"), itemID, unitID, id, limit, offset)
	if err != nil {
		return nil, fmt.Errorf("list movements: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowToStructByName[Movement])
}

// write runs a ledger function.
func (r *Repo) write(ctx context.Context, key string, args ...any) (Movement, error) {
	var id int64
	if err := r.db.QueryRow(ctx, r.store.Get(key), args...).Scan(&id); err != nil {
		return Movement{}, fmt.Errorf("%s: %w", key, err)
	}
	return r.Movement(ctx, id)
}

// Opening records Stok Awal.
func (r *Repo) Opening(ctx context.Context, in OpeningInput, userID int64) (Movement, error) {
	return r.write(ctx, "stock.opening", in.ItemID, in.UnitID, in.Qty, in.UnitCost, in.MovementDate, userID)
}

// Adjust records Sesuaikan.
func (r *Repo) Adjust(ctx context.Context, in AdjustInput, userID int64) (Movement, error) {
	return r.write(ctx, "stock.adjust", in.ItemID, in.UnitID, in.CountedQty, in.ExpectedQty, in.Reason, in.UnitCost, userID)
}

// Take is Ambil dari Stok.
func (r *Repo) Take(ctx context.Context, in TakeInput, userID int64) (Movement, error) {
	return r.write(ctx, "stock.take", in.PoItemID, in.Qty, userID)
}

// Return puts taken goods back.
func (r *Repo) Return(ctx context.Context, in TakeInput, userID int64) (Movement, error) {
	return r.write(ctx, "stock.return", in.PoItemID, in.Qty, userID)
}
