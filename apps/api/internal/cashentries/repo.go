package cashentries

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
)

var (
	ErrNotFound        = errors.New("cash entry not found")
	ErrVersionMismatch = errors.New("cash entry version mismatch")
	ErrLinked          = errors.New("cash entry pays a document")
)

type Repo struct {
	db    db.Executor
	store queries.Store
}

func NewRepo(exec db.Executor, store queries.Store) *Repo {
	return &Repo{db: exec, store: store}
}

// sortable lists the newest day first.
var sortable = listq.Whitelist{
	Default: "date",
	Columns: map[string]listq.Column{
		"date":      {Expr: "c.entry_date", Dir: listq.Desc},
		"direction": {Expr: listq.Rank("c.direction", "in", "out"), Dir: listq.Asc},
		"account":   {Expr: "a.name", Dir: listq.Asc},
		"category":  {Expr: "c.category", Dir: listq.Asc},
		"amount":    {Expr: "c.amount", Dir: listq.Desc},
	},
}

// conditions renders a filter.
func conditions(f ListFilter) *listq.Conditions {
	c := listq.New()
	if f.Q != "" {
		p := c.Arg(listq.Contains(f.Q))
		// Typed notes omit the document.
		c.And("(c.description ILIKE " + p + " OR c.category ILIKE " + p +
			" OR EXISTS (SELECT 1 FROM invoices qi WHERE qi.id = c.invoice_id" +
			" AND (qi.invoice_no ILIKE " + p + " OR qi.legacy_no ILIKE " + p + " OR qi.buyer_name ILIKE " + p + "))" +
			" OR EXISTS (SELECT 1 FROM purchases qp JOIN vendors qv ON qv.id = qp.vendor_id WHERE qp.id = c.purchase_id" +
			" AND (qp.purchase_no ILIKE " + p + " OR qp.receipt_no ILIKE " + p + " OR qv.name ILIKE " + p + ")))")
	}
	if f.Direction != "" {
		c.And("c.direction = " + c.Arg(string(f.Direction)))
	}
	if f.Category != "" {
		c.And("lower(c.category) = lower(" + c.Arg(f.Category) + ")")
	}
	if f.AccountID != nil {
		c.And("c.account_id = " + c.Arg(*f.AccountID))
	}
	if f.HidePurchases {
		c.And("c.purchase_id IS NULL")
	}
	if f.DateFrom != nil {
		c.And("c.entry_date >= " + c.Arg(*f.DateFrom) + "::date")
	}
	if f.DateTo != nil {
		c.And("c.entry_date <= " + c.Arg(*f.DateTo) + "::date")
	}
	return c
}

// List pages entries with total.
func (r *Repo) List(ctx context.Context, f ListFilter) (ListResult, error) {
	c := conditions(f)
	var out ListResult
	countSQL, countArgs := c.Count(r.store.Get("cash_entries.list_count_base"))
	if err := r.db.QueryRow(ctx, countSQL, countArgs...).Scan(&out.Total); err != nil {
		return out, fmt.Errorf("count cash entries: %w", err)
	}
	order := listq.OrderBy(sortable, f.SortBy, f.SortDir, listq.Column{Expr: "c.id", Dir: listq.Desc})
	listSQL, listArgs := c.Select(r.store.Get("cash_entries.list_base"), order, listq.Page(f.Limit, f.Offset))
	rows, err := r.db.Query(ctx, listSQL, listArgs...)
	if err != nil {
		return out, fmt.Errorf("list cash entries: %w", err)
	}
	out.Rows, err = pgx.CollectRows(rows, pgx.RowToStructByName[Entry])
	return out, err
}

// Summary totals every matching entry, ignoring paging.
func (r *Repo) Summary(ctx context.Context, f ListFilter) (Summary, error) {
	sql, args := conditions(f).Count(r.store.Get("cash_entries.summary_base"))
	rows, err := r.db.Query(ctx, sql, args...)
	if err != nil {
		return Summary{}, fmt.Errorf("sum cash entries: %w", err)
	}
	return pgx.CollectOneRow(rows, pgx.RowToStructByName[Summary])
}

// Get reads an entry.
func (r *Repo) Get(ctx context.Context, id int64) (Entry, error) {
	rows, err := r.db.Query(ctx, r.store.Get("cash_entries.get"), id)
	if err != nil {
		return Entry{}, fmt.Errorf("get cash entry: %w", err)
	}
	e, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[Entry])
	if errors.Is(err, pgx.ErrNoRows) {
		return Entry{}, ErrNotFound
	}
	return e, err
}

// Create stores a new entry.
func (r *Repo) Create(ctx context.Context, in EntryInput, userID int64) (int64, error) {
	var id int64
	err := r.db.QueryRow(ctx, r.store.Get("cash_entries.create"),
		in.EntryDate, string(in.Direction), in.Category, in.Amount, in.Description, userID, in.AccountID,
	).Scan(&id)
	if err != nil {
		return 0, fmt.Errorf("create cash entry: %w", err)
	}
	return id, nil
}

// Update replaces the version read.
func (r *Repo) Update(ctx context.Context, id int64, in EntryInput, userID int64, version int32) error {
	var got int64
	err := r.db.QueryRow(ctx, r.store.Get("cash_entries.update"),
		id, in.EntryDate, string(in.Direction), in.Category, in.Amount, in.Description, userID, version, in.AccountID,
	).Scan(&got)
	if errors.Is(err, pgx.ErrNoRows) {
		return r.missingOrStale(ctx, id)
	}
	if err != nil {
		return fmt.Errorf("update cash entry: %w", err)
	}
	return nil
}

// missingOrStale explains an empty update.
func (r *Repo) missingOrStale(ctx context.Context, id int64) error {
	var linked bool
	err := r.db.QueryRow(ctx, r.store.Get("cash_entries.linked"), id).Scan(&linked)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return ErrNotFound
	case err != nil:
		return fmt.Errorf("check cash entry: %w", err)
	case linked:
		return ErrLinked
	}
	return ErrVersionMismatch
}

// Delete removes an entry, keeping its history.
func (r *Repo) Delete(ctx context.Context, id, userID int64) error {
	if _, err := r.db.Exec(ctx, r.store.Get("cash_entries.delete"), id, userID); err != nil {
		return fmt.Errorf("delete cash entry: %w", err)
	}
	return nil
}

// History lists an entry's changes, oldest first.
func (r *Repo) History(ctx context.Context, id int64) ([]HistoryEntry, error) {
	rows, err := r.db.Query(ctx, r.store.Get("cash_entries.history"), id)
	if err != nil {
		return nil, fmt.Errorf("cash entry history: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowToStructByName[HistoryEntry])
}

// Deleted pages deletes, newest first.
func (r *Repo) Deleted(ctx context.Context, limit, offset int) ([]HistoryEntry, int64, error) {
	var total int64
	if err := r.db.QueryRow(ctx, r.store.Get("cash_entries.deleted_count")).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count deleted cash entries: %w", err)
	}
	rows, err := r.db.Query(ctx, r.store.Get("cash_entries.deleted"), limit, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("list deleted cash entries: %w", err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByName[HistoryEntry])
	return out, total, err
}

// Categories lists those in use.
func (r *Repo) Categories(ctx context.Context) ([]string, error) {
	rows, err := r.db.Query(ctx, r.store.Get("cash_entries.categories"))
	if err != nil {
		return nil, fmt.Errorf("list cash categories: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// ProofKey reads a payment's proof, maybe empty.
func (r *Repo) ProofKey(ctx context.Context, id int64) (string, error) {
	var key *string
	err := r.db.QueryRow(ctx, r.store.Get("cash_entries.proof"), id).Scan(&key)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("cash entry proof: %w", err)
	}
	if key == nil {
		return "", nil
	}
	return *key, nil
}
