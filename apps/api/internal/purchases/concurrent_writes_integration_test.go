package purchases_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/stock"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// sharedPurchase is open to 2 users.
type sharedPurchase struct {
	fixture
	vendor, id int64
	version    int32
}

// The waiting write sees the first.
func TestPurchaseWrites_SecondUserWaitsThenIsRefused(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	type write func(q db.Executor, p sharedPurchase) error
	move := func(to purchases.Status, reason *string) write {
		return func(q db.Executor, p sharedPurchase) error {
			return repoOf(t, q).ChangeStatus(ctx, p.id, p.version, purchases.StatusInput{To: to, Reason: reason}, seedUser)
		}
	}
	toStock := func(q db.Executor, p sharedPurchase) error {
		var line int64
		if err := q.QueryRow(ctx, `SELECT id FROM purchase_lines WHERE purchase_id = $1`, p.id).Scan(&line); err != nil {
			return err
		}
		return repoOf(t, q).MoveToStock(ctx, p.id, line, p.version, "4", seedUser)
	}
	takeLeft := func(q db.Executor, p sharedPurchase) error {
		_, err := stock.NewRepo(q, testutil.Store(t)).Adjust(ctx, stock.AdjustInput{ItemID: p.items[0],
			UnitID: testutil.FixtureUnitID, ExpectedQty: "5", CountedQty: "2", Reason: "Dipakai sendiri"}, seedUser)
		return err
	}
	cancelPO := func(q db.Executor, p sharedPurchase) error {
		_, err := q.Exec(ctx, `SELECT fn_change_po_status($1, 'CANCELLED', $2, 'Klien batal')`, p.po, seedUser)
		return err
	}
	buyAgain := func(q db.Executor, p sharedPurchase) error {
		_, err := repoOf(t, q).Save(ctx, 0, 0, purchaseInput(p.vendor, "2026-12-01", "0", line(p.items[0], "1", "1000", p.lines[0])), seedUser)
		return err
	}
	const stale = "purchase version mismatch"
	reason := "Vendor batal"

	cases := []struct {
		name          string
		received      bool // before both users
		noPurchase    bool
		first, second write
		refusal       string
		stock         string
		live          int // notas not cancelled
	}{
		{name: "both receive it", first: move(purchases.StatusReceived, nil), second: move(purchases.StatusReceived, nil),
			refusal: stale, stock: "5", live: 1},
		{name: "both move its goods to stock", received: true, first: toStock, second: toStock, refusal: stale, stock: "9", live: 1},
		{name: "its stock is used while it is cancelled", received: true, first: takeLeft, second: move(purchases.StatusCancelled, &reason),
			refusal: "kurang dari 5 ", stock: "2", live: 1},
		{name: "the PO is bought for while it is cancelled", noPurchase: true, first: buyAgain, second: cancelPO,
			refusal: "PO ini sudah punya pembelian", stock: "0", live: 1},
		{name: "the PO is cancelled while it is bought for", noPurchase: true, first: cancelPO, second: buyAgain,
			refusal: "PO ini sudah dibatalkan", stock: "0", live: 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			clean := testutil.NewCleaner(t)
			p := sharedPurchase{fixture: newPO(t, ctx, pool, testutil.POLine{Name: "Cat Bersamaan", Qty: "10", Price: "2000", Cost: "1000"})}
			var quotation int64
			require.NoError(t, pool.QueryRow(ctx, `SELECT quotation_id FROM purchase_orders WHERE id = $1`, p.po).Scan(&quotation))
			clean.Quotation(quotation)
			clean.Item(p.items[0])
			p.vendor = newVendor(t, ctx, pool, "Toko Bersamaan")
			clean.Vendor(p.vendor)
			r := repoOf(t, pool)
			if !c.noPurchase {
				var err error
				p.id, err = r.Save(ctx, 0, 0, purchaseInput(p.vendor, "2026-12-01", "0", line(p.items[0], "15", "1000", p.lines[0])), seedUser)
				require.NoError(t, err)
				p.version, err = attachReceipt(ctx, pool, p.id)
				require.NoError(t, err)
			}
			if c.received {
				require.NoError(t, move(purchases.StatusReceived, nil)(pool, p))
				var err error
				p.version, err = versionOf(ctx, pool, p.id)
				require.NoError(t, err)
			}

			held, err := pool.Begin(ctx)
			require.NoError(t, err)
			defer func() { _ = held.Rollback(ctx) }()
			var pid int32
			require.NoError(t, held.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&pid))
			require.NoError(t, c.first(held, p))
			done := make(chan error, 1)
			go func() { done <- c.second(pool, p) }()
			require.Eventually(t, func() bool {
				var waiting bool
				_ = pool.QueryRow(ctx, `SELECT EXISTS (
					SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
				return waiting
			}, 5*time.Second, 10*time.Millisecond, "the second user waits")
			require.NoError(t, held.Commit(ctx))

			require.ErrorContains(t, <-done, c.refusal)
			qty, _, err := stockOf(ctx, pool, p.items[0])
			require.NoError(t, err)
			require.NoError(t, want("stock", qty, c.stock))
			var live int
			require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM purchases
				WHERE vendor_id = $1 AND status <> 'cancelled'`, p.vendor).Scan(&live))
			assert.Equal(t, c.live, live)
		})
	}
}
