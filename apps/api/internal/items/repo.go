package items

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
)

type Repo struct {
	db    db.Executor
	store queries.Store
}

func NewRepo(exec db.Executor, store queries.Store) *Repo {
	return &Repo{db: exec, store: store}
}

// WithExec rebinds the executor, e.g. a tx.
func (r *Repo) WithExec(exec db.Executor) *Repo {
	return &Repo{db: exec, store: r.store}
}

var ErrNotFound = errors.New("not found")

// ErrIMPATaken marks a code another item holds.
var ErrIMPATaken = errors.New("items: impa code taken")

// ErrNameTwin marks a repeated product.
var ErrNameTwin = errors.New("items: name and unit taken")

// Vendor link failures.
var (
	ErrVendorNotFound = errors.New("items: vendor not found")
	ErrVendorInactive = errors.New("items: vendor inactive")
)

// sortable lists item sort keys.
var sortable = listq.Whitelist{
	Default: "name",
	Columns: map[string]listq.Column{
		"name":       {Expr: "name", Dir: listq.Asc},
		"unit":       {Expr: "(SELECT u.code FROM units u WHERE u.id = default_unit_id)", Dir: listq.Asc},
		"status":     {Expr: listq.ActiveFirst("is_active"), Dir: listq.Asc},
		"createdAt":  {Expr: "created_at", Dir: listq.Desc},
		"created_at": {Expr: "created_at", Dir: listq.Desc},
		"impaCode":   {Expr: "impa_code", Dir: listq.Asc},
		"impa_code":  {Expr: "impa_code", Dir: listq.Asc},
	},
}

// tiebreak keeps paging stable.
var tiebreak = listq.Column{Expr: "id", Dir: listq.Desc}

func (r *Repo) List(ctx context.Context, f ListFilter) (ListResult, error) {
	c := listq.New()
	if f.Q != "" {
		p := c.Arg(listq.Contains(f.Q))
		c.And("(name ILIKE " + p + " OR impa_code ILIKE " + p + ")")
	}
	if f.IsActive != nil {
		p := c.Arg(*f.IsActive)
		c.And("is_active = " + p)
	}
	if f.UnitID != nil {
		p := c.Arg(*f.UnitID)
		c.And("default_unit_id = " + p)
	}

	var out ListResult
	countSQL, countArgs := c.Count(r.store.Get("items.list_count_base"))
	if err := r.db.QueryRow(ctx, countSQL, countArgs...).Scan(&out.Total); err != nil {
		return out, err
	}

	listSQL, listArgs := c.Select(
		r.store.Get("items.list_base"),
		listq.OrderBy(sortable, f.SortBy, f.SortDir, tiebreak),
		listq.Page(f.Limit, f.Offset),
	)

	rows, err := r.db.Query(ctx, listSQL, listArgs...)
	if err != nil {
		return out, err
	}
	out.Rows, err = pgx.CollectRows(rows, pgx.RowToStructByName[Item])
	if out.Rows == nil {
		out.Rows = []Item{}
	}
	return out, err
}

func (r *Repo) GetByID(ctx context.Context, id int64) (Item, error) {
	return db.Single[Item](ctx, r.db, ErrNotFound, r.store.Get("items.get_by_id"), id)
}

func (r *Repo) Create(ctx context.Context, req CreateItemRequest, userID int64) (Item, error) {
	rows, err := r.db.Query(ctx, r.store.Get("items.create"),
		req.Name, req.IMPACode, req.DefaultUnitID, req.Description, req.IsActive, userID, req.Kind,
	)
	if err != nil {
		return Item{}, impaErr(err)
	}
	item, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[Item])
	return item, impaErr(err)
}

func (r *Repo) Update(ctx context.Context, id int64, req UpdateItemRequest, userID int64) (Item, error) {
	rows, err := r.db.Query(ctx, r.store.Get("items.update"),
		id, req.Name, req.IMPACode, req.DefaultUnitID, req.Description, req.IsActive, userID, req.Kind,
	)
	if err != nil {
		return Item{}, impaErr(err)
	}
	item, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[Item])
	if errors.Is(err, pgx.ErrNoRows) {
		return Item{}, ErrNotFound
	}
	return item, impaErr(err)
}

// IMPAHolder finds a code's other active owner.
func (r *Repo) IMPAHolder(ctx context.Context, code string, self int64) (IMPAHolder, error) {
	rows, err := r.db.Query(ctx, r.store.Get("items.impa_holder"), code, self)
	if err != nil {
		return IMPAHolder{}, fmt.Errorf("impa holder: %w", err)
	}
	h, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[IMPAHolder])
	if errors.Is(err, pgx.ErrNoRows) {
		return IMPAHolder{}, ErrNotFound
	}
	return h, err
}

// productName is what a twin repeats.
type productName struct {
	self   int64
	name   string
	code   *string
	unitID *int16
	active bool
}

// SaveUnique refuses an active twin, then saves.
func (r *Repo) SaveUnique(ctx context.Context, p productName, save func(*Repo) (Item, error)) (Item, error) {
	b, ok := r.db.(db.TxBeginner)
	if !ok {
		return Item{}, ErrNoTx
	}
	var item Item
	err := db.WithTx(ctx, b, func(tx pgx.Tx) error {
		repo := r.WithExec(tx)
		if err := repo.lockNames(ctx); err != nil {
			return err
		}
		var twin bool
		if err := tx.QueryRow(ctx, r.store.Get("items.name_twin"), p.name, p.code, p.unitID, p.self).Scan(&twin); err != nil {
			return fmt.Errorf("name twin: %w", err)
		}
		if twin && p.active {
			return ErrNameTwin
		}
		var err error
		item, err = save(repo)
		return err
	})
	return item, err
}

// lockNames queues the product makers.
func (r *Repo) lockNames(ctx context.Context) error {
	if _, err := r.db.Exec(ctx, r.store.Get("items.name_lock")); err != nil {
		return fmt.Errorf("lock product names: %w", err)
	}
	return nil
}

// Rename changes the name only.
func (r *Repo) Rename(ctx context.Context, id int64, name string, userID int64) (Item, error) {
	rows, err := r.db.Query(ctx, r.store.Get("items.rename"), id, name, userID)
	if err != nil {
		return Item{}, fmt.Errorf("rename item %d: %w", id, err)
	}
	item, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[Item])
	if errors.Is(err, pgx.ErrNoRows) {
		return Item{}, ErrNotFound
	}
	return item, err
}

// impaErr wraps taken codes as ErrIMPATaken.
func impaErr(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.ConstraintName == "uq_items_impa_code_active" {
		return fmt.Errorf("%w: %w", ErrIMPATaken, err)
	}
	return err
}

// Images lists the item's gallery.
func (r *Repo) Images(ctx context.Context, id int64) ([]ItemImage, error) {
	rows, err := r.db.Query(ctx, r.store.Get("items.images"), id)
	if err != nil {
		return nil, fmt.Errorf("item images: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowToStructByName[ItemImage])
}

// AddImage appends a photo, first becomes cover.
func (r *Repo) AddImage(ctx context.Context, id int64, objectKey string, userID int64) (int64, error) {
	var imageID int64
	err := r.db.QueryRow(ctx, r.store.Get("items.image_add"), id, objectKey, userID).Scan(&imageID)
	return imageID, err
}

// DeleteImage removes a photo, cover passes on.
func (r *Repo) DeleteImage(ctx context.Context, id, imageID, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("items.image_delete"), id, imageID, userID)
	return err
}

// SetCover makes a photo the cover.
func (r *Repo) SetCover(ctx context.Context, id, imageID, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("items.image_set_cover"), id, imageID, userID)
	return err
}

// Recommend picks each line default.
func (r *Repo) Recommend(ctx context.Context, clientID *int64, itemIDs []int64, unitIDs []*int16) ([]Recommendation, error) {
	if len(itemIDs) == 0 {
		return []Recommendation{}, nil
	}
	rows, err := r.db.Query(ctx, r.store.Get("items.recommend"), clientID, itemIDs, unitIDs)
	if err != nil {
		return nil, fmt.Errorf("recommend lines: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowToStructByName[Recommendation])
}

// Upsert vendor_products row.
func (r *Repo) AddVendor(ctx context.Context, itemID int64, req AddVendorToItemRequest, userID int64) (VendorForItem, error) {
	cost := "0"
	// Unsent price keeps stored, blank stores 0.
	priced := req.CostPrice != nil
	if priced && strings.TrimSpace(*req.CostPrice) != "" {
		cost = strings.TrimSpace(*req.CostPrice)
	}
	rows, err := r.db.Query(ctx, r.store.Get("items.add_vendor"),
		req.VendorID, itemID, req.VendorSKU.Value, cost, req.ProductURL.Value, userID,
		req.VendorSKU.Set, req.ProductURL.Set, priced,
	)
	if err != nil {
		return VendorForItem{}, err
	}
	link, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[VendorForItem])
	if errors.Is(err, pgx.ErrNoRows) {
		return VendorForItem{}, r.vendorLinkErr(ctx, req.VendorID)
	}
	return link, err
}

// vendorLinkErr explains a refused link.
func (r *Repo) vendorLinkErr(ctx context.Context, vendorID int64) error {
	var active bool
	err := r.db.QueryRow(ctx, r.store.Get("items.vendor_active"), vendorID).Scan(&active)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return ErrVendorNotFound
	case err != nil:
		return fmt.Errorf("load vendor %d: %w", vendorID, err)
	}
	// Inactive, or reactivated since the refusal.
	return ErrVendorInactive
}

// SearchCatalog runs the name layer.
func (r *Repo) SearchCatalog(ctx context.Context, q string, minScore float32, limit int, isActive *bool) ([]SearchResult, error) {
	return db.All[SearchResult](ctx, r.db, r.store.Get("items.search_catalog"), q, minScore, limit, isActive)
}

// CatalogEntry is an item's catalog identity.
type CatalogEntry struct {
	Active         bool
	Name           string
	IMPACode       *string
	DefaultUnitID  *int16
	ImageObjectKey *string
	// Place in the picked sort, from 1.
	Place int
}

// CatalogEntriesByIDs maps ids to identity.
func (r *Repo) CatalogEntriesByIDs(ctx context.Context, ids []int64, sortBy, sortDir string) (map[int64]CatalogEntry, error) {
	out := map[int64]CatalogEntry{}
	if len(ids) == 0 {
		return out, nil
	}
	_, sorted := sortable.Columns[sortBy]
	c := listq.New()
	c.Arg(ids)
	sql, args := c.Select(r.store.Get("items.catalog_entries_by_ids"), listq.OrderBy(sortable, sortBy, sortDir, tiebreak), listq.All())
	rows, err := r.db.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var m CatalogEntry
		if err := rows.Scan(&id, &m.Active, &m.Name, &m.IMPACode, &m.DefaultUnitID, &m.ImageObjectKey); err != nil {
			return nil, err
		}
		if sorted {
			m.Place = len(out) + 1
		}
		out[id] = m
	}
	return out, rows.Err()
}

// StockByIDs maps held balances.
func (r *Repo) StockByIDs(ctx context.Context, ids []int64) (map[int64][]StockHint, error) {
	out := map[int64][]StockHint{}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := r.db.Query(ctx, r.store.Get("items.stock_by_ids"), ids)
	if err != nil {
		return nil, fmt.Errorf("stock by ids: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var h StockHint
		if err := rows.Scan(&id, &h.UnitID, &h.UnitCode, &h.Qty); err != nil {
			return nil, fmt.Errorf("stock by ids: %w", err)
		}
		out[id] = append(out[id], h)
	}
	return out, rows.Err()
}

// ListVendorsForItem joins vendor_products and vendors.
func (r *Repo) ListVendorsForItem(ctx context.Context, itemID int64) ([]VendorForItem, error) {
	return db.All[VendorForItem](ctx, r.db, r.store.Get("items.list_vendors_for_item"), itemID)
}

// PriceHistory powers price-history view.
func (r *Repo) PriceHistory(ctx context.Context, itemID int64, limit int) ([]PriceHistory, error) {
	return db.All[PriceHistory](ctx, r.db, r.store.Get("items.price_history"), itemID, limit)
}

// SearchVendorOffers queries VENDOR_OFFER tier.
func (r *Repo) SearchVendorOffers(ctx context.Context, q string, limit int, isActive *bool) ([]VendorOfferHit, error) {
	return db.All[VendorOfferHit](ctx, r.db, r.store.Get("items.search_vendor_offers"), q, limit, isActive)
}

// SearchRequestHistory queries REQUEST_HISTORY tier.
func (r *Repo) SearchRequestHistory(ctx context.Context, q string, limit int, isActive *bool) ([]RequestHistoryHit, error) {
	return db.All[RequestHistoryHit](ctx, r.db, r.store.Get("items.search_request_history"), q, limit, isActive)
}

// RecentQuotations lists quotations that reached clients.
func (r *Repo) RecentQuotations(ctx context.Context, id int64) ([]ItemQuotation, error) {
	rows, err := r.db.Query(ctx, r.store.Get("items.recent_quotations"), id, RecentQuotationCount)
	if err != nil {
		return nil, fmt.Errorf("recent quotations: %w", err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByName[ItemQuotation])
	if err != nil {
		return nil, fmt.Errorf("recent quotations: %w", err)
	}
	// Never nil, so the web reads [].
	return append([]ItemQuotation{}, out...), nil
}
