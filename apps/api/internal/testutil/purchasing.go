package testutil

import (
	"context"
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
)

// FixtureUnitID is the shared unit.
const FixtureUnitID int16 = 19

// POLine is a fixture line.
type POLine struct {
	Name  string
	Kind  string // goods, service or delivery
	Qty   string
	Price string // harga jual
	Cost  string // planned harga beli
}

// AcceptedPO accepts a fixture quotation.
func AcceptedPO(t testing.TB, ctx context.Context, exec db.Executor, lines []POLine, shipping string) (int64, []int64) {
	t.Helper()
	items := make([]quotations.CreateItem, len(lines))
	for i, l := range lines {
		kind := l.Kind
		if kind == "" {
			kind = "goods"
		}
		var id int64
		require.NoError(t, exec.QueryRow(ctx, `
			INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
			VALUES ($1, $2, $3, 1, 1) RETURNING id`, l.Name, FixtureUnitID, kind).Scan(&id))
		cost := l.Cost
		items[i] = quotations.CreateItem{
			RequestedName: l.Name, Qty: l.Qty, UnitID: FixtureUnitID,
			SellingPrice: l.Price, OfferedItemID: &id, CostPrice: &cost,
		}
	}
	addr := "Gudang Uji"
	req := quotations.CreateRequest{
		ValidityDays:    Validity(),
		CompanyClientID: 1,
		DiscountPct:     "0",
		ShippingAddress: &addr,
		Items:           OfferLines(t, ctx, exec, items),
	}
	if shipping != "" {
		req.ShippingCost = &shipping
	}
	repo := quotations.NewRepo(exec, Store(t))
	qid, err := repo.Create(ctx, req, 1)
	require.NoError(t, err)
	require.NoError(t, repo.ChangeStatus(ctx, qid, "sent", nil, 1))
	require.NoError(t, repo.ChangeStatus(ctx, qid, "accepted", nil, 1))

	var poID int64
	require.NoError(t, exec.QueryRow(ctx, `SELECT id FROM purchase_orders WHERE quotation_id = $1`, qid).Scan(&poID))
	rows, err := exec.Query(ctx, `SELECT id FROM purchase_order_items
		WHERE po_id = $1 AND item_type = 'product' ORDER BY line_number`, poID)
	require.NoError(t, err)
	var ids []int64
	for rows.Next() {
		var id int64
		require.NoError(t, rows.Scan(&id))
		ids = append(ids, id)
	}
	require.NoError(t, rows.Err())
	require.Len(t, ids, len(lines))
	return poID, ids
}

// PurchaseLine is a nota line.
type PurchaseLine struct {
	ItemID        int64
	Qty           string
	Price         string
	ShippingShare string // ongkir share
	PoItemID      int64  // Set to 0 for stock
	PoQty         string
}

var purchaseSeq atomic.Int64

// RecordPurchase writes nota by SQL.
func RecordPurchase(t testing.TB, ctx context.Context, exec db.Executor, status string, lines []PurchaseLine) int64 {
	t.Helper()
	no := fmt.Sprintf("PB-UJI-%d-%d", time.Now().UnixNano(), purchaseSeq.Add(1))
	var id int64
	require.NoError(t, exec.QueryRow(ctx, `
		INSERT INTO purchases (purchase_no, vendor_id, purchase_date, status, received_at, cancel_reason, created_by)
		VALUES ($1, $2, CURRENT_DATE, $3::text,
		        CASE WHEN $3::text = 'received' THEN NOW() END,
		        CASE WHEN $3::text = 'cancelled' THEN 'Uji batal' END, 1)
		RETURNING id`, no, SeedVendorID, status).Scan(&id))
	for _, l := range lines {
		share := l.ShippingShare
		if share == "" {
			share = "0"
		}
		var poItem *int64
		var poQty *string
		if l.PoItemID != 0 {
			poItem, poQty = &l.PoItemID, &l.PoQty
		}
		_, err := exec.Exec(ctx, `
			INSERT INTO purchase_lines (purchase_id, item_id, unit_id, qty, unit_price, shipping_share, po_item_id, po_qty)
			VALUES ($1, $2, $3, $4::numeric, $5::numeric, $6::numeric, $7, $8::numeric)`,
			id, l.ItemID, FixtureUnitID, l.Qty, l.Price, share, poItem, poQty)
		require.NoError(t, err)
	}
	return id
}

// PostStock calls the ledger writer.
func PostStock(t testing.TB, ctx context.Context, exec db.Executor, itemID int64, kind, qty string, amount *string, poID, poItemID *int64) int64 {
	t.Helper()
	var id int64
	require.NoError(t, exec.QueryRow(ctx, `
		SELECT fn_stock_post($1, $2, $3::text, $4::numeric, $5::numeric, CURRENT_DATE, NULL, $6, $7,
		                     CASE WHEN $3::text = 'adjust' THEN 'Uji opname' END, 1)`,
		itemID, FixtureUnitID, kind, qty, amount, poID, poItemID).Scan(&id))
	return id
}
