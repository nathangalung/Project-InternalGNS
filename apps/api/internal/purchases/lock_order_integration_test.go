package purchases_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Items lock before vendor links.
func TestRegression_ReceivingSaveLocksItemsFirst(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	clean := testutil.NewCleaner(t)
	vendor, item := newVendor(t, ctx, pool, "Toko Antre"), newItem(t, ctx, pool, "goods")
	clean.Vendor(vendor)
	clean.Item(item)
	// Leaves the link at 0.
	r := repoOf(t, pool)
	_, err := r.Save(ctx, 0, 0, nota(vendor, "2026-12-01", "0", line(item, "1", "1000", 0)), seedUser)
	require.NoError(t, err)

	held, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = held.Rollback(ctx) }()
	var pid int32
	require.NoError(t, held.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&pid))
	_, err = held.Exec(ctx, `SELECT fn_stock_lock(ARRAY[$1]::bigint[])`, item)
	require.NoError(t, err)

	done := make(chan error, 1)
	go func() {
		in := nota(vendor, "2026-12-01", "0", line(item, "3", "1000", 0))
		in.Receive = true
		_, err := r.Save(ctx, 0, 0, in, seedUser)
		done <- err
	}()
	require.Eventually(t, func() bool {
		var waiting bool
		_ = pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
		return waiting
	}, 5*time.Second, 10*time.Millisecond, "the save waits on the item")
	_, linkErr := pool.Exec(ctx, `SELECT 1 FROM vendor_products
		WHERE vendor_id = $1 AND item_id = $2 FOR UPDATE NOWAIT`, vendor, item)
	require.NoError(t, held.Commit(ctx))
	require.NoError(t, <-done)
	require.NoError(t, linkErr, "the waiting save must not hold the link")
}
