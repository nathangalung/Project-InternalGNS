package items_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// ageLink backdates a link's quote.
func ageLink(t *testing.T, ctx context.Context, tx pgx.Tx, link int64, ago string) {
	t.Helper()
	_, err := tx.Exec(ctx, `UPDATE vendor_products SET last_quoted_at = NOW() - $2::interval WHERE id = $1`, link, ago)
	require.NoError(t, err)
}

// expiredByVendor reads the picker rows.
func expiredByVendor(t *testing.T, ctx context.Context, repo *items.Repo, item int64) map[int64]bool {
	t.Helper()
	rows, err := repo.ListVendorsForItem(ctx, item)
	require.NoError(t, err)
	out := map[int64]bool{}
	for _, r := range rows {
		out[r.VendorID] = r.PriceExpired
	}
	return out
}

// The picker flags expired prices.
func TestRepo_ListVendors_PriceExpired(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	it, err := repo.Create(ctx, items.CreateItemRequest{Name: uniqueItemName("BATAS HARGA")}, seedUserID)
	require.NoError(t, err)
	link := func(name, cost, ago string) int64 {
		v := insertVendor(t, ctx, tx, uniqueItemName(name))
		row, err := repo.AddVendor(ctx, it.ID, items.AddVendorToItemRequest{VendorID: v, CostPrice: &cost}, seedUserID)
		require.NoError(t, err)
		ageLink(t, ctx, tx, row.VendorProductID, ago)
		return v
	}
	fresh := link("SEGAR", "1000", "1 month")
	stale := link("KEDALUWARSA", "1000", "7 months")
	unpriced := link("TANPA HARGA", "0", "9 months")

	got := expiredByVendor(t, ctx, repo, it.ID)
	assert.False(t, got[fresh], "a fresh price")
	assert.True(t, got[stale], "a price past 6 months")
	assert.False(t, got[unpriced], "no price, nothing expired")
}

// A confirmed price is fresh.
func TestRegression_ConfirmedSamePriceIsFreshAgain(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	it, err := repo.Create(ctx, items.CreateItemRequest{Name: uniqueItemName("KONFIRMASI")}, seedUserID)
	require.NoError(t, err)
	vendor := insertVendor(t, ctx, tx, uniqueItemName("KONFIRMASI VENDOR"))
	price := "125000"
	row, err := repo.AddVendor(ctx, it.ID, items.AddVendorToItemRequest{VendorID: vendor, CostPrice: &price}, seedUserID)
	require.NoError(t, err)
	ageLink(t, ctx, tx, row.VendorProductID, "8 months")

	recommend := func() items.Recommendation {
		recs, err := repo.Recommend(ctx, nil, []int64{it.ID}, make([]*int16, 1))
		require.NoError(t, err)
		require.Len(t, recs, 1)
		return recs[0]
	}
	before := recommend()
	assert.Nil(t, before.CostPrice, "an expired price is never offered")
	require.NotNil(t, before.CostExpiredOn)
	assert.True(t, expiredByVendor(t, ctx, repo, it.ID)[vendor])

	// An unsent price keeps date.
	sku := "SKU-KONFIRMASI"
	_, err = repo.AddVendor(ctx, it.ID, items.AddVendorToItemRequest{VendorID: vendor, VendorSKU: sentText(sku)}, seedUserID)
	require.NoError(t, err)
	assert.True(t, expiredByVendor(t, ctx, repo, it.ID)[vendor], "no price sent, still expired")

	_, err = repo.AddVendor(ctx, it.ID, items.AddVendorToItemRequest{VendorID: vendor, CostPrice: &price}, seedUserID)
	require.NoError(t, err)
	after := recommend()
	assert.Equal(t, new("125000.00"), after.CostPrice, "the same amount, confirmed today")
	assert.Nil(t, after.CostExpiredOn)
	assert.False(t, expiredByVendor(t, ctx, repo, it.ID)[vendor])
}

// A first price dates today.
func TestLinkVendorItem_FirstPriceRenewsDate(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	it, err := repo.Create(ctx, items.CreateItemRequest{Name: uniqueItemName("HARGA PERTAMA")}, seedUserID)
	require.NoError(t, err)
	vendor := insertVendor(t, ctx, tx, uniqueItemName("HARGA PERTAMA VENDOR"))
	var link int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT fn_link_vendor_item($1, $2, 0, $3)`, vendor, it.ID, seedUserID).Scan(&link))
	ageLink(t, ctx, tx, link, "9 months")

	fresh := func() bool {
		var ok bool
		require.NoError(t, tx.QueryRow(ctx,
			`SELECT fn_price_is_fresh(last_quoted_at::date) FROM vendor_products WHERE id = $1`, link).Scan(&ok))
		return ok
	}
	_, err = tx.Exec(ctx, `SELECT fn_link_vendor_item($1, $2, 0, $3)`, vendor, it.ID, seedUserID)
	require.NoError(t, err)
	assert.False(t, fresh(), "still no price, the date stays")

	_, err = tx.Exec(ctx, `SELECT fn_link_vendor_item($1, $2, 4000, $3)`, vendor, it.ID, seedUserID)
	require.NoError(t, err)
	assert.True(t, fresh(), "the first price is today's")

	ageLink(t, ctx, tx, link, "9 months")
	_, err = tx.Exec(ctx, `SELECT fn_link_vendor_item($1, $2, 5000, $3)`, vendor, it.ID, seedUserID)
	require.NoError(t, err)
	assert.False(t, fresh(), "a priced link keeps its price and date")
}

// Price history shows fresh deals.
func TestRepo_SuggestSellingPrices_FreshOnly(t *testing.T) {
	ctx, f := newBuyFixture(t)
	it := f.item(t, ctx)
	l := f.link(t, ctx, "A", it, "9000", "1 day")
	f.deal(t, ctx, f.clientX, it, l, "15000", 8)
	f.deal(t, ctx, f.clientX, it, l, "17000", 1)
	hist, err := items.NewRepo(f.tx, testutil.Store(t)).SuggestSellingPrices(ctx, it, 5)
	require.NoError(t, err)
	require.Len(t, hist, 1)
	assert.Equal(t, "17000.00", hist[0].SellingPrice)
}

// Recommendations carry held stock.
func TestRepo_Recommend_StockHints(t *testing.T) {
	ctx, f := newBuyFixture(t)
	it := f.item(t, ctx)
	empty := f.item(t, ctx)
	value := "52000"
	testutil.PostStock(t, ctx, f.tx, it, "opening", "5", &value, nil, nil)
	_, err := f.tx.Exec(ctx, `SELECT fn_stock_post($1, $2, 'opening', 3, 900, CURRENT_DATE, NULL, NULL, NULL, NULL, 1)`,
		it, f.otherUnit)
	require.NoError(t, err)
	testutil.PostStock(t, ctx, f.tx, empty, "opening", "2", &value, nil, nil)
	_, err = f.tx.Exec(ctx, `SELECT fn_stock_post($1, $2, 'adjust', -2, NULL, CURRENT_DATE, NULL, NULL, NULL, 'Hilang', 1)`,
		empty, defaultUnitID)
	require.NoError(t, err)

	recs, err := items.NewRepo(f.tx, testutil.Store(t)).Recommend(ctx, nil, []int64{it, empty}, make([]*int16, 2))
	require.NoError(t, err)
	got := byItem(recs)
	require.Len(t, got[it].Stock, 2)
	assert.Less(t, got[it].Stock[0].UnitID, got[it].Stock[1].UnitID, "units in id order")
	first := got[it].Stock[0]
	if first.UnitID != defaultUnitID {
		first = got[it].Stock[1]
	}
	assert.Equal(t, defaultUnitID, first.UnitID)
	assert.Equal(t, "5.00", first.Qty)
	assert.Equal(t, new("10400.00"), first.AvgCost)
	assert.NotEmpty(t, first.UnitCode)
	assert.Empty(t, got[empty].Stock, "an empty balance is no hint")
}

// Search hits show held qty.
func TestHandler_SearchAdvanced_StockHints(t *testing.T) {
	pool := testutil.Pool(t)
	cleaner := testutil.NewCleaner(t)
	ctx := context.Background()
	name := uniqueItemName("STOK CARI")
	var it int64
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO items (name, default_unit_id, created_by, updated_by) VALUES ($1, $2, 1, 1) RETURNING id`,
		name, defaultUnitID).Scan(&it))
	cleaner.Item(it)
	value := "30000"
	testutil.PostStock(t, ctx, pool, it, "opening", "3", &value, nil, nil)

	res := doJSON(t, mountedSrv(t, pool), http.MethodGet, "/items/search-advanced?q="+url.QueryEscape(name), nil)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var body items.AdvancedSearchResponse
	require.NoError(t, json.NewDecoder(res.Body).Decode(&body))
	var hit *items.AdvancedSearchHit
	for i := range body.Hits {
		if body.Hits[i].ID == it {
			hit = &body.Hits[i]
		}
	}
	require.NotNil(t, hit, "the product is found")
	require.Len(t, hit.Stock, 1)
	assert.Equal(t, "3.00", hit.Stock[0].Qty)
	assert.Nil(t, hit.Stock[0].AvgCost, "a search never shows cost")
}

// An entered price confirms it.
func TestRenewEnteredPrices_SameAmount(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	it, err := repo.Create(ctx, items.CreateItemRequest{Name: uniqueItemName("SIMPAN BARIS")}, seedUserID)
	require.NoError(t, err)
	price := "1000"
	add := func(name string) (int64, int64) {
		v := insertVendor(t, ctx, tx, uniqueItemName(name))
		row, err := repo.AddVendor(ctx, it.ID, items.AddVendorToItemRequest{VendorID: v, CostPrice: &price}, seedUserID)
		require.NoError(t, err)
		ageLink(t, ctx, tx, row.VendorProductID, "8 months")
		return v, row.VendorProductID
	}
	fresh := func(link int64) bool {
		var ok bool
		require.NoError(t, tx.QueryRow(ctx,
			`SELECT fn_price_is_fresh(last_quoted_at::date) FROM vendor_products WHERE id = $1`, link).Scan(&ok))
		return ok
	}
	prepare := func(line map[string]any) {
		line["offered_item_id"] = it.ID
		body, err := json.Marshal([]any{line})
		require.NoError(t, err)
		_, err = tx.Exec(ctx, `SELECT fn_renew_entered_prices(NULL, fn_prepare_quotation_lines($1::jsonb, $2))`, string(body), seedUserID)
		require.NoError(t, err)
	}

	byVendor, linkA := add("BARIS VENDOR")
	prepare(map[string]any{"vendor_id": byVendor, "cost_price": "1500"})
	assert.False(t, fresh(linkA), "another amount keeps the date")
	prepare(map[string]any{"vendor_id": byVendor, "cost_price": "1000"})
	assert.True(t, fresh(linkA), "picked by vendor")

	_, linkB := add("BARIS LINK")
	prepare(map[string]any{"vendor_product_id": linkB})
	assert.False(t, fresh(linkB), "no price sent")
	prepare(map[string]any{"vendor_product_id": linkB, "cost_price": "1000", "is_available": "false"})
	assert.False(t, fresh(linkB), "Tidak Ditawarkan prices nothing")
	prepare(map[string]any{"vendor_product_id": linkB, "cost_price": "1000.00"})
	assert.True(t, fresh(linkB), "picked by link")

	recs, err := repo.Recommend(ctx, nil, []int64{it.ID}, make([]*int16, 1))
	require.NoError(t, err)
	require.Len(t, recs, 1)
	assert.Equal(t, new("1000.00"), recs[0].CostPrice)
	assert.Nil(t, recs[0].CostExpiredOn)
}
