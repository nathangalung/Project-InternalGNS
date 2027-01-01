package stock_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/stock"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// committedLine needs 10 of item.
func committedLine(t *testing.T, ctx context.Context, pool *pgxpool.Pool) (item, line int64) {
	t.Helper()
	clean := testutil.NewCleaner(t)
	po, lines := testutil.AcceptedPO(t, ctx, pool, []testutil.POLine{
		{Name: fmt.Sprintf("Baut Bersamaan %d", time.Now().UnixNano()), Qty: "10", Price: "2000", Cost: "1200"},
	}, "")
	var quotation int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT po.quotation_id, pi.offered_item_id
		FROM purchase_orders po JOIN purchase_order_items pi ON pi.po_id = po.id WHERE pi.id = $1 AND po.id = $2`,
		lines[0], po).Scan(&quotation, &item))
	clean.Quotation(quotation)
	clean.Item(item)
	// Unit siblings share the name.
	t.Cleanup(func() {
		rows, err := pool.Query(ctx, `SELECT s.id FROM items s JOIN items i ON i.name = s.name WHERE i.id = $1`, item)
		require.NoError(t, err)
		defer rows.Close()
		for rows.Next() {
			var id int64
			require.NoError(t, rows.Scan(&id))
			clean.Item(id)
		}
	})
	return item, lines[0]
}

// The waiting write sees the first.
func TestStockWrites_SecondUserWaitsThenIsRefused(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	otherUnit := testutil.UnitID(t, ctx, pool, "BOX")
	require.NotEqual(t, unit, otherUnit)

	cases := []struct {
		name   string
		path   string
		before string // stock counted first
		taken  string
		body   func(item, line int64) any
		code   int
		detail string
		stock  string // summed over every unit
	}{
		{"opening stock", "/stock/opening", "", "", func(item, _ int64) any { return opening(item, "5", "1000") },
			http.StatusConflict, "sudah tercatat atau stoknya sudah bergerak", "5.00"},
		{"opening stock in another unit", "/stock/opening", "", "", func(item, _ int64) any {
			return stock.OpeningInput{ItemID: item, UnitID: otherUnit, Qty: "5", UnitCost: "1000"}
		}, http.StatusConflict, "sudah tercatat atau stoknya sudah bergerak", "5.00"},
		{"stock count", "/stock/adjustments", "20", "", func(item, _ int64) any {
			return stock.AdjustInput{ItemID: item, UnitID: unit, ExpectedQty: "20", CountedQty: "18", Reason: "Hitung fisik"}
		}, http.StatusConflict, "baru saja diubah pengguna lain", "18.00"},
		{"take for the same PO line", "/stock/takes", "20", "", func(_, line int64) any {
			return stock.TakeInput{PoItemID: line, Qty: "10"}
		}, http.StatusUnprocessableEntity, "Jumlah melebihi sisa kebutuhan baris ini (0 ", "10.00"},
		{"return from the same PO line", "/stock/returns", "20", "10", func(_, line int64) any {
			return stock.TakeInput{PoItemID: line, Qty: "10"}
		}, http.StatusUnprocessableEntity, "Jumlah melebihi yang diambil dari stok (0 ", "20.00"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			item, line := committedLine(t, ctx, pool)
			srv := mount(t, pool)
			if c.before != "" {
				write(t, srv, "/stock/opening", opening(item, c.before, "1000"))
			}
			if c.taken != "" {
				write(t, srv, "/stock/takes", stock.TakeInput{PoItemID: line, Qty: c.taken})
			}

			held, err := pool.Begin(ctx)
			require.NoError(t, err)
			defer func() { _ = held.Rollback(ctx) }()
			var pid int32
			require.NoError(t, held.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&pid))
			write(t, mount(t, held), c.path, c.body(item, line))

			type answer struct {
				code int
				raw  []byte
			}
			done := make(chan answer, 1)
			go func() {
				code, raw, _ := call(t, srv, http.MethodPost, c.path, c.body(item, line))
				done <- answer{code, raw}
			}()
			require.Eventually(t, func() bool {
				var waiting bool
				_ = pool.QueryRow(ctx, `SELECT EXISTS (
					SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
				return waiting
			}, 5*time.Second, 10*time.Millisecond, "the second user waits")
			require.NoError(t, held.Commit(ctx))

			got := <-done
			require.Equal(t, c.code, got.code, string(got.raw))
			var p problem
			require.NoError(t, json.Unmarshal(got.raw, &p))
			assert.Contains(t, p.Detail+p.Fields["qty"], c.detail)
			var total string
			var products int
			require.NoError(t, pool.QueryRow(ctx, `SELECT SUM(m.qty)::numeric(15,2)::text, COUNT(DISTINCT m.item_id)
				FROM stock_movements m JOIN items s ON s.id = m.item_id
				JOIN items i ON i.name = s.name WHERE i.id = $1`, item).Scan(&total, &products))
			assert.Equal(t, c.stock, total)
			assert.Equal(t, 1, products)
		})
	}
}
