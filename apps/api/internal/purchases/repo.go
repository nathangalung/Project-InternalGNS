package purchases

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
)

var (
	ErrNotFound        = errors.New("purchase not found")
	ErrVersionMismatch = errors.New("purchase version mismatch")
)

type Repo struct {
	db    db.Executor
	store queries.Store
}

func NewRepo(exec db.Executor, store queries.Store) *Repo {
	return &Repo{db: exec, store: store}
}

// ListFilter narrows Daftar Pembelian.
type ListFilter struct {
	Q        string
	Statuses []string
	VendorID *int64
	// Notas buying for a PO
	PoID *int64
	// File still to upload
	NoReceipt bool
	DateFrom  *time.Time
	DateTo    *time.Time
	SortBy    string
	SortDir   string
	Limit     int
	Offset    int
}

// NeedFilter narrows Perlu Dibeli.
type NeedFilter struct {
	Q        string
	ClientID *int64
	PoID     *int64
	ItemID   *int64
	UnitID   *int64
	IDs      []int64
	// Ordered and delivered lines too
	Linkable bool
	Limit    int
	Offset   int
}

// listOrder whitelists list sorts.
var listOrder = listq.Whitelist{
	Default: "date",
	Columns: map[string]listq.Column{
		"date":     {Expr: "p.purchase_date", Dir: listq.Desc},
		"no":       {Expr: listq.DocNoOrder("p.purchase_no"), Dir: listq.Desc},
		"vendor":   {Expr: "v.name", Dir: listq.Asc},
		"expected": {Expr: "p.expected_date", Dir: listq.Asc},
		"receipt":  {Expr: "p.receipt_no", Dir: listq.Asc},
		"status": {Expr: listq.Rank("fn_purchase_effective_status(p.status, p.expected_date)",
			"late", "ordered", "shipped", "received", "cancelled"), Dir: listq.Asc},
		"total": {Expr: "(t.goods + p.shipping_cost + p.ppn_amount - t.returned)", Dir: listq.Desc},
	},
}

// needOrder is oldest PO first.
var needOrder = listq.OrderBy(listq.Whitelist{
	Default: "po",
	Columns: map[string]listq.Column{"po": {Expr: "po.po_date, po.id, pi.line_number", Dir: listq.Asc}},
}, "", "", listq.Column{})

func listConditions(f ListFilter) *listq.Conditions {
	c := listq.New()
	if f.Q != "" {
		p := c.Arg(listq.Contains(f.Q))
		no := p
		// I/2026 never matches II/2026.
		if period, ok := listq.Period(f.Q); ok {
			no = c.Arg(period)
		}
		c.And("(p.purchase_no ILIKE " + no + " OR p.receipt_no ILIKE " + p + " OR v.name ILIKE " + p +
			" OR EXISTS (SELECT 1 FROM purchase_lines ql JOIN items qi ON qi.id = ql.item_id" +
			" WHERE ql.purchase_id = p.id AND (qi.name ILIKE " + p + " OR qi.impa_code ILIKE " + p + ")))")
	}
	if len(f.Statuses) > 0 {
		c.And("fn_purchase_effective_status(p.status, p.expected_date) = ANY(" + c.Arg(f.Statuses) + "::text[])")
	}
	if f.VendorID != nil {
		c.And("p.vendor_id = " + c.Arg(*f.VendorID))
	}
	if f.PoID != nil {
		c.And("EXISTS (SELECT 1 FROM purchase_lines ql JOIN purchase_order_items qi ON qi.id = ql.po_item_id" +
			" WHERE ql.purchase_id = p.id AND qi.po_id = " + c.Arg(*f.PoID) + ")")
	}
	if f.NoReceipt {
		c.And("p.status <> 'cancelled' AND p.receipt_object_key IS NULL")
	}
	if f.DateFrom != nil {
		c.And("p.purchase_date >= " + c.Arg(*f.DateFrom) + "::date")
	}
	if f.DateTo != nil {
		c.And("p.purchase_date <= " + c.Arg(*f.DateTo) + "::date")
	}
	return c
}

// rowLabel says Terlambat when late.
func rowLabel(p Purchase) string {
	if p.Late {
		return labelLate
	}
	return StatusLabel(p.Status)
}

// labelled fills the status labels.
func labelled(rows []Purchase) []Purchase {
	for i := range rows {
		rows[i].StatusLabel = rowLabel(rows[i])
	}
	return rows
}

// List pages notas with total.
func (r *Repo) List(ctx context.Context, f ListFilter) ([]Purchase, int64, error) {
	c := listConditions(f)
	var total int64
	countSQL, countArgs := c.Count(r.store.Get("purchases.list_count_base"))
	if err := r.db.QueryRow(ctx, countSQL, countArgs...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count purchases: %w", err)
	}
	order := listq.OrderBy(listOrder, f.SortBy, f.SortDir, listq.Column{Expr: "p.id", Dir: listq.Desc})
	listSQL, listArgs := c.Select(r.store.Get("purchases.list_base"), order, listq.Page(f.Limit, f.Offset))
	rows, err := r.db.Query(ctx, listSQL, listArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("list purchases: %w", err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByName[Purchase])
	if err != nil {
		return nil, 0, fmt.Errorf("scan purchases: %w", err)
	}
	return labelled(out), total, nil
}

// Get reads a nota.
func (r *Repo) Get(ctx context.Context, id int64) (Purchase, error) {
	p, err := db.Single[Purchase](ctx, r.db, ErrNotFound, r.store.Get("purchases.get"), id)
	if err != nil {
		return Purchase{}, err
	}
	rows, err := r.db.Query(ctx, r.store.Get("purchases.lines"), id)
	if err != nil {
		return Purchase{}, fmt.Errorf("purchase lines: %w", err)
	}
	if p.Lines, err = pgx.CollectRows(rows, pgx.RowToStructByName[Line]); err != nil {
		return Purchase{}, fmt.Errorf("scan purchase lines: %w", err)
	}
	p.StatusLabel = rowLabel(p)
	p.AllowedTransitions = AllowedTransitions(p.Status)
	return p, nil
}

// History lists moves, oldest first.
func (r *Repo) History(ctx context.Context, id int64) ([]HistoryEntry, error) {
	var ok bool
	if err := r.db.QueryRow(ctx, r.store.Get("purchases.exists"), id).Scan(&ok); err != nil {
		return nil, fmt.Errorf("check purchase: %w", err)
	}
	if !ok {
		return nil, ErrNotFound
	}
	rows, err := r.db.Query(ctx, r.store.Get("purchases.history"), id)
	if err != nil {
		return nil, fmt.Errorf("purchase history: %w", err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByName[HistoryEntry])
	if err != nil {
		return nil, fmt.Errorf("scan purchase history: %w", err)
	}
	return out, nil
}

// Save inserts or replaces.
func (r *Repo) Save(ctx context.Context, id int64, ifMatch int32, in Input, userID int64) (int64, error) {
	lines, err := json.Marshal(in.Lines)
	if err != nil {
		return 0, fmt.Errorf("encode purchase lines: %w", err)
	}
	var target *int64
	if id != 0 {
		target = &id
	}
	var out int64
	err = r.db.QueryRow(ctx, r.store.Get("purchases.save"), target, ifMatch, userID, in.VendorID,
		in.PurchaseDate, in.ReceiptNo, in.ShippingCost, in.Notes, string(lines), in.ExpectedDate, in.PpnAmount).Scan(&out)
	return out, mapErr(err)
}

// ChangeStatus moves a nota.
func (r *Repo) ChangeStatus(ctx context.Context, id int64, ifMatch int32, in StatusInput, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("purchases.change_status"), id, ifMatch, string(in.To), userID, in.Reason)
	return mapErr(err)
}

// MoveToStock is Pindahkan ke Stok.
func (r *Repo) MoveToStock(ctx context.Context, id, lineID int64, ifMatch int32, qty string, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("purchases.move_to_stock"), id, ifMatch, lineID, qty, userID)
	return mapErr(err)
}

// mapErr names a stale version.
func mapErr(err error) error {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == db.SQLStateVersionMismatch {
		return ErrVersionMismatch
	}
	return err
}

// Needs pages open PO lines.
func (r *Repo) Needs(ctx context.Context, f NeedFilter) ([]Need, int64, error) {
	c := listq.New()
	// A named PO may be delivered.
	if f.Linkable || f.PoID != nil {
		c.And("po.status <> 'CANCELLED'")
	} else {
		c.And("po.status IN ('PENDING', 'UPLOADED', 'ON_PROGRESS')")
	}
	if !f.Linkable {
		c.And("c.open_qty > c.ordered_qty")
	}
	if f.Q != "" {
		p := c.Arg(listq.Contains(f.Q))
		c.And("(COALESCE(pi.item_name, it.name) ILIKE " + p + " OR po.po_number ILIKE " + p + " OR cc.name ILIKE " + p + " OR pi.item_code ILIKE " + p + ")")
	}
	if f.ClientID != nil {
		c.And("po.company_client_id = " + c.Arg(*f.ClientID))
	}
	if f.PoID != nil {
		c.And("po.id = " + c.Arg(*f.PoID))
	}
	if f.ItemID != nil {
		c.And("c.item_id = " + c.Arg(*f.ItemID))
	}
	if f.UnitID != nil {
		c.And("c.unit_id = " + c.Arg(*f.UnitID) + "::bigint")
	}
	if len(f.IDs) > 0 {
		c.And("pi.id = ANY(" + c.Arg(f.IDs) + "::bigint[])")
	}
	// Named lines may be untracked.
	if f.PoID == nil && len(f.IDs) == 0 {
		c.And("po.purchase_tracked")
	}
	var total int64
	countSQL, countArgs := c.Count(r.store.Get("purchases.needs_count_base"))
	if err := r.db.QueryRow(ctx, countSQL, countArgs...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count needs: %w", err)
	}
	listSQL, listArgs := c.Select(r.store.Get("purchases.needs_base"), needOrder, listq.Page(f.Limit, f.Offset))
	rows, err := r.db.Query(ctx, listSQL, listArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("list needs: %w", err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByName[Need])
	if err != nil {
		return nil, 0, fmt.Errorf("scan needs: %w", err)
	}
	return out, total, nil
}

// ByPO reads a PO's coverage.
func (r *Repo) ByPO(ctx context.Context, poID int64) (PoCoverage, error) {
	out, err := db.Single[PoCoverage](ctx, r.db, ErrNotFound, r.store.Get("purchases.po_header"), poID)
	if err != nil {
		return PoCoverage{}, err
	}
	rows, err := r.db.Query(ctx, r.store.Get("purchases.by_po"), poID)
	if err != nil {
		return PoCoverage{}, fmt.Errorf("PO coverage: %w", err)
	}
	if out.Lines, err = pgx.CollectRows(rows, pgx.RowToStructByName[LineCoverage]); err != nil {
		return PoCoverage{}, fmt.Errorf("scan PO coverage: %w", err)
	}
	out.Rows = monitorRows(out.Lines)
	for i := range out.Lines {
		out.Lines[i].Sources = liveSources(out.Lines[i].Sources)
	}
	if out.Purchases, _, err = r.List(ctx, ListFilter{PoID: &poID, SortBy: "no", SortDir: "asc", Limit: maxPoPurchases}); err != nil {
		return PoCoverage{}, err
	}
	for i, p := range out.Purchases {
		out.Purchases[i].AllowedTransitions = AllowedTransitions(p.Status)
	}
	return out, nil
}

// maxPoPurchases bounds a PO's notas.
const maxPoPurchases = 1000

// PoProgressFilter narrows the PO list.
type PoProgressFilter struct {
	Q               string
	States          []string
	Late            bool
	SortBy, SortDir string
	Limit           int
	Offset          int
}

// progressOrder lists new POs first.
var progressOrder = listq.Whitelist{
	Default: "date",
	Columns: map[string]listq.Column{
		"date":   {Expr: "o.po_date", Dir: listq.Desc},
		"no":     {Expr: "o.po_number", Dir: listq.Asc},
		"client": {Expr: "o.client_name", Dir: listq.Asc},
		"done":   {Expr: "o.done_count::numeric / NULLIF(o.line_count, 0)", Dir: listq.Desc},
		"status": {Expr: listq.Rank("o.state", string(PoProgressNeed), string(PoProgressWaiting), string(PoProgressDone)), Dir: listq.Asc},
	},
}

// ListByPO pages Daftar Pembelian per PO.
func (r *Repo) ListByPO(ctx context.Context, f PoProgressFilter) ([]PoProgress, int64, error) {
	c := listq.New()
	if f.Q != "" {
		p := c.Arg(listq.Contains(f.Q))
		no := p
		if period, ok := listq.Period(f.Q); ok {
			no = c.Arg(period)
		}
		c.And("(o.po_number ILIKE " + p + " OR o.po_number ILIKE " + no + " OR o.client_name ILIKE " + p + ")")
	}
	if len(f.States) > 0 {
		c.And("o.state = ANY(" + c.Arg(f.States) + "::text[])")
	}
	if f.Late {
		c.And("o.late_count > 0")
	}
	var total int64
	countSQL, countArgs := c.Count(r.store.Get("purchases.by_po_list_count_base"))
	if err := r.db.QueryRow(ctx, countSQL, countArgs...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count PO orders: %w", err)
	}
	order := listq.OrderBy(progressOrder, f.SortBy, f.SortDir, listq.Column{Expr: "o.po_id", Dir: listq.Desc})
	listSQL, listArgs := c.Select(r.store.Get("purchases.by_po_list_base"), order, listq.Page(f.Limit, f.Offset))
	rows, err := r.db.Query(ctx, listSQL, listArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("list PO orders: %w", err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByName[PoProgress])
	if err != nil {
		return nil, 0, fmt.Errorf("scan PO orders: %w", err)
	}
	for i := range out {
		out[i].StateLabel = poProgressLabels[out[i].State]
	}
	return out, total, nil
}

// SetReceipt stores the nota file key.
func (r *Repo) SetReceipt(ctx context.Context, id int64, key string, userID int64) error {
	tag, err := r.db.Exec(ctx, r.store.Get("purchases.set_receipt"), id, key, userID)
	if err != nil {
		return fmt.Errorf("set receipt: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}
