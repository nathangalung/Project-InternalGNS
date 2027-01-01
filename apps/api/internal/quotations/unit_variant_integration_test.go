package quotations_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// unitItem is a priced product.
type unitItem struct {
	id, vendor, link int64
	name             string
}

// newUnitItem costs 120000.
func newUnitItem(t *testing.T, ctx context.Context, tx pgx.Tx, unit *int16, code *string) unitItem {
	t.Helper()
	it := unitItem{name: fmt.Sprintf("Pulpen Satuan %d", time.Now().UnixNano())}
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO items (name, default_unit_id, impa_code, created_by)
		VALUES ($1, $2, $3, 1) RETURNING id`, it.name, unit, code).Scan(&it.id))
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO vendors (name, created_by) VALUES ($1, 1) RETURNING id`,
		"Toko "+it.name).Scan(&it.vendor))
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO vendor_products (vendor_id, item_id, cost_price, last_quoted_at, created_by)
		VALUES ($1, $2, 120000, NOW(), 1) RETURNING id`, it.vendor, it.id).Scan(&it.link))
	return it
}

func (it unitItem) line(unit int16) quotations.CreateItem {
	return quotations.CreateItem{
		RequestedName: it.name, OfferedItemID: new(it.id), VendorProductID: new(it.link),
		Qty: "1", UnitID: unit, SellingPrice: "15000", CostPrice: new("12000"),
	}
}

// variantOffer reads the offer.
type variantOffer struct {
	Item, Vendor int64
	Name         string
	Unit         *int16
	LinkCost     string
	LineCost     string
}

func lastOffer(t *testing.T, ctx context.Context, tx pgx.Tx, quotation int64) variantOffer {
	t.Helper()
	rows, err := tx.Query(ctx, `
		SELECT i.id, vp.vendor_id, i.name, i.default_unit_id, vp.cost_price::text, q.cost_price::text
		FROM quotation_items q
		JOIN items i ON i.id = q.offered_item_id
		JOIN vendor_products vp ON vp.id = q.vendor_product_id AND vp.item_id = i.id
		WHERE q.quotation_id = $1 AND q.item_type = 'product' ORDER BY q.line_number DESC LIMIT 1`, quotation)
	require.NoError(t, err)
	got, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[variantOffer])
	require.NoError(t, err)
	return got
}

// Units separate uncoded products.
func TestUnitVariant_SavedLine(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	q := newLiveDraft(t, ctx, repo)
	add := func(l quotations.CreateItem) variantOffer {
		t.Helper()
		_, err := repo.AddLines(ctx, q.id, []quotations.CreateItem{l}, nil, seedUserID)
		require.NoError(t, err)
		return lastOffer(t, ctx, tx, q.id)
	}
	unitBox, unitPcs := testutil.UnitID(t, ctx, tx, "BOX"), testutil.UnitID(t, ctx, tx, "PCS")
	box := new(unitBox)

	t.Run("another unit makes a single variant", func(t *testing.T) {
		it := newUnitItem(t, ctx, tx, box, nil)
		got := add(it.line(unitPcs))
		assert.NotEqual(t, it.id, got.Item)
		assert.Equal(t, variantOffer{got.Item, it.vendor, it.name, new(unitPcs), "12000.00", "12000.00"}, got)

		byVendor := it.line(unitPcs)
		byVendor.VendorProductID, byVendor.VendorID = nil, new(it.vendor)
		assert.Equal(t, got.Item, add(byVendor).Item, "the variant is reused")

		var source string
		require.NoError(t, tx.QueryRow(ctx, `SELECT cost_price::text FROM vendor_products WHERE id = $1`, it.link).Scan(&source))
		assert.Equal(t, "120000.00", source, "the box price stays")
	})
	t.Run("its own unit keeps it", func(t *testing.T) {
		it := newUnitItem(t, ctx, tx, box, nil)
		assert.Equal(t, it.id, add(it.line(unitBox)).Item)
	})
	t.Run("a line edit separates too", func(t *testing.T) {
		it := newUnitItem(t, ctx, tx, box, nil)
		ids, err := repo.AddLines(ctx, q.id, []quotations.CreateItem{it.line(unitBox)}, nil, seedUserID)
		require.NoError(t, err)
		_, err = repo.Lock(ctx, q.id, part(ids[0]), seedUserID)
		require.NoError(t, err)
		require.NoError(t, repo.UpdateLine(ctx, q.id, ids[0], it.line(unitPcs), seedUserID))
		assert.NotEqual(t, it.id, lastOffer(t, ctx, tx, q.id).Item)
	})
	t.Run("a coded product never splits", func(t *testing.T) {
		it := newUnitItem(t, ctx, tx, box, new(testutil.UniqueIMPA(t)))
		got := add(it.line(unitPcs))
		assert.Equal(t, it.id, got.Item)
		assert.Equal(t, "120000.00", got.LinkCost)

		var other int64
		require.NoError(t, tx.QueryRow(ctx, `INSERT INTO vendors (name, created_by) VALUES ($1, 1) RETURNING id`,
			"Toko Lain "+it.name).Scan(&other))
		l := it.line(unitPcs)
		l.VendorProductID, l.VendorID = nil, &other
		assert.Equal(t, "0.00", add(l).LinkCost, "a piece price is no box price")
	})
	t.Run("the first unit names a unitless product", func(t *testing.T) {
		it := newUnitItem(t, ctx, tx, nil, nil)
		got := add(it.line(unitPcs))
		assert.Equal(t, it.id, got.Item)
		assert.Equal(t, new(unitPcs), got.Unit)
	})
	t.Run("a unitless product sold otherwise waits", func(t *testing.T) {
		it := newUnitItem(t, ctx, tx, nil, nil)
		add(it.line(unitBox))
		_, err := tx.Exec(ctx, `UPDATE items SET default_unit_id = NULL WHERE id = $1`, it.id)
		require.NoError(t, err)
		got := add(it.line(unitPcs))
		assert.Equal(t, it.id, got.Item)
		assert.Nil(t, got.Unit)
	})
	t.Run("a no-offer line makes no product", func(t *testing.T) {
		it := newUnitItem(t, ctx, tx, box, nil)
		l := it.line(unitPcs)
		l.IsAvailable = new(false)
		_, err := repo.AddLines(ctx, q.id, []quotations.CreateItem{l}, nil, seedUserID)
		require.NoError(t, err)
		var n int
		require.NoError(t, tx.QueryRow(ctx, `SELECT COUNT(*) FROM items WHERE name = $1`, it.name).Scan(&n))
		assert.Equal(t, 1, n)
	})
}

// Both saves make the same variant.
func TestUnitVariant_ConcurrentSaves(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	clean := testutil.NewCleaner(t)
	unitBox, unitPcs := testutil.UnitID(t, ctx, pool, "BOX"), testutil.UnitID(t, ctx, pool, "PCS")
	var item int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO items (name, default_unit_id, created_by)
		VALUES ('Pulpen Bersamaan ' || clock_timestamp(), $1, 1) RETURNING id`, unitBox).Scan(&item))
	clean.Item(item)

	var made, second int64
	variantRace(t, item, unitPcs, unitPcs, &made, &second)
	clean.Item(made)
	assert.Equal(t, made, second)
}

// Waiting saves reread the unit.
func TestUnitVariant_FirstUnitOfConcurrentSaves(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	clean := testutil.NewCleaner(t)
	unitBox, unitPcs := testutil.UnitID(t, ctx, pool, "BOX"), testutil.UnitID(t, ctx, pool, "PCS")
	var item int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO items (name, created_by)
		VALUES ('Pulpen Tanpa Satuan ' || clock_timestamp(), 1) RETURNING id`).Scan(&item))
	clean.Item(item)

	var pcs, box int64
	variantRace(t, item, unitPcs, unitBox, &pcs, &box)
	clean.Item(box)
	assert.Equal(t, item, pcs, "the first unit names it")
	assert.NotEqual(t, item, box)
	var unit int16
	require.NoError(t, pool.QueryRow(ctx, `SELECT default_unit_id FROM items WHERE id = $1`, box).Scan(&unit))
	assert.Equal(t, unitBox, unit)
}

// variantRace queues the second save.
func variantRace(t *testing.T, item int64, firstUnit, secondUnit int16, made, got *int64) {
	t.Helper()
	pool := testutil.Pool(t)
	ctx := context.Background()
	const call = `SELECT fn_item_for_unit($1, $2, 1)`
	first, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = first.Rollback(ctx) }()
	require.NoError(t, first.QueryRow(ctx, call, item, firstUnit).Scan(made))

	done := make(chan error, 1)
	go func() { done <- pool.QueryRow(ctx, call, item, secondUnit).Scan(got) }()
	require.Eventually(t, func() bool {
		var waiting bool
		_ = pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
			AND database = (SELECT oid FROM pg_database WHERE datname = current_database()))`).Scan(&waiting)
		return waiting
	}, 5*time.Second, 10*time.Millisecond, "the second save waits")
	require.NoError(t, first.Commit(ctx))
	require.NoError(t, <-done)
}
