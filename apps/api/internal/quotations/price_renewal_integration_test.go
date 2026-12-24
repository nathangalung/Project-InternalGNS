package quotations_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Only newly entered prices renew.
func TestRegression_UnrelatedSaveKeepsPriceExpired(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	q := newLiveDraft(t, ctx, repo)
	_, err := repo.Lock(ctx, q.id, part(q.lines[0]), seedUserID)
	require.NoError(t, err)
	line := offered()
	require.NotNil(t, line.VendorProductID)
	require.NotNil(t, line.CostPrice)
	age := func() {
		_, err := tx.Exec(ctx, `UPDATE vendor_products SET cost_price = $2::numeric,
			last_quoted_at = NOW() - INTERVAL '8 months' WHERE id = $1`, *line.VendorProductID, *line.CostPrice)
		require.NoError(t, err)
	}
	fresh := func() bool {
		var ok bool
		require.NoError(t, tx.QueryRow(ctx, `SELECT fn_price_is_fresh(last_quoted_at::date)
			FROM vendor_products WHERE id = $1`, *line.VendorProductID).Scan(&ok))
		return ok
	}

	age()
	line.Qty = "7"
	require.NoError(t, repo.UpdateLine(ctx, q.id, q.lines[0], line, seedUserID))
	assert.False(t, fresh(), "a qty change confirms no price")
	_, err = repo.AddLines(ctx, q.id, []quotations.CreateItem{line}, seedUserID)
	require.NoError(t, err)
	assert.False(t, fresh(), "the draft already held this price")
	_, err = repo.Update(ctx, q.id, quotations.UpdateRequest{
		DiscountPct: "0", Items: []quotations.CreateItem{line},
	}, seedUserID, version(t, ctx, repo, q.id))
	require.NoError(t, err)
	assert.False(t, fresh(), "a full save confirms no price")

	_, err = tx.Exec(ctx, `UPDATE quotation_items SET cost_price = NULL WHERE quotation_id = $1`, q.id)
	require.NoError(t, err)
	_, err = repo.AddLines(ctx, q.id, []quotations.CreateItem{line}, seedUserID)
	require.NoError(t, err)
	assert.True(t, fresh(), "a typed price confirms it")
}

// Two renewals never cross locks.
func TestRegression_RenewalLocksLinksInOrder(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	clean := testutil.NewCleaner(t)
	var vendor int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO vendors (name, phone, created_by, updated_by)
		VALUES ('Toko Urut Kunci', '081234567890', 1, 1) RETURNING id`).Scan(&vendor))
	clean.Vendor(vendor)
	links, lines := make([]int64, 2), make([]string, 2)
	for i := range links {
		var item int64
		require.NoError(t, pool.QueryRow(ctx, `INSERT INTO items (name, default_unit_id, created_by, updated_by)
			VALUES ('Barang Urut Kunci ' || clock_timestamp(), $1, 1, 1) RETURNING id`, testutil.FixtureUnitID).Scan(&item))
		clean.Item(item)
		require.NoError(t, pool.QueryRow(ctx, `INSERT INTO vendor_products
			(vendor_id, item_id, cost_price, last_quoted_at, created_by, updated_by)
			VALUES ($1, $2, 1000, NOW() - INTERVAL '8 months', 1, 1) RETURNING id`, vendor, item).Scan(&links[i]))
		lines[i] = fmt.Sprintf(`{"vendor_product_id": %d, "offered_item_id": %d, "cost_price": "1000"}`, links[i], item)
	}
	held, pid := holdLink(t, pool, links[0])

	done := make(chan error, 1)
	go func() {
		_, err := pool.Exec(ctx, `SELECT fn_renew_entered_prices(NULL, $1::jsonb)`, "["+lines[1]+","+lines[0]+"]")
		done <- err
	}()
	require.Eventually(t, func() bool {
		var waiting bool
		_ = pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
		return waiting
	}, 5*time.Second, 10*time.Millisecond, "the renewal waits on the first link")
	_, second := pool.Exec(ctx, `SELECT 1 FROM vendor_products WHERE id = $1 FOR UPDATE NOWAIT`, links[1])
	require.NoError(t, held.Commit(ctx))
	require.NoError(t, <-done)
	require.NoError(t, second, "the later link waits its turn")
}

// holdLink locks one vendor link.
func holdLink(t *testing.T, pool *pgxpool.Pool, id int64) (pgx.Tx, int32) {
	t.Helper()
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	var pid int32
	require.NoError(t, tx.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&pid))
	_, err = tx.Exec(ctx, `SELECT 1 FROM vendor_products WHERE id = $1 FOR UPDATE`, id)
	require.NoError(t, err)
	return tx, pid
}
