package items_test

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Prices follow the asked unit.
func TestRepo_Recommend_Unit(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	box, pcs, kg := testutil.UnitID(t, ctx, tx, "BOX"), testutil.UnitID(t, ctx, tx, "PCS"), testutil.UnitID(t, ctx, tx, "KG")
	name := fmt.Sprintf("Pulpen Rekomendasi %d", time.Now().UnixNano())
	insert := func(unit int16, code *string) int64 {
		var id int64
		require.NoError(t, tx.QueryRow(ctx, `INSERT INTO items (name, default_unit_id, impa_code, created_by)
			VALUES ($1, $2, $3, 1) RETURNING id`, name, unit, code).Scan(&id))
		return id
	}
	offer := func(item int64, cost string) int64 {
		vendor := insertVendor(t, ctx, tx, fmt.Sprintf("Toko %d %s", item, cost))
		var link int64
		require.NoError(t, tx.QueryRow(ctx, `INSERT INTO vendor_products (vendor_id, item_id, cost_price, last_quoted_at, created_by)
			VALUES ($1, $2, $3::numeric, NOW(), 1) RETURNING id`, vendor, item, cost).Scan(&link))
		return link
	}
	boxed, piece := insert(box, nil), insert(pcs, nil)
	offer(boxed, "120000")
	pieceLink := offer(piece, "3000")
	offer(piece, "32000")
	offer(piece, "34000")
	name += " Kode"
	coded := insert(box, new(testutil.UniqueIMPA(t)))
	codedLink := offer(coded, "50000")

	recs, err := repo.Recommend(ctx, nil,
		[]int64{boxed, boxed, boxed, coded}, []*int16{nil, &pcs, &kg, &pcs})
	require.NoError(t, err)
	require.Len(t, recs, 4)
	byAsk := map[string]items.Recommendation{}
	for _, r := range recs {
		key := fmt.Sprint(r.ItemID)
		if r.UnitID != nil {
			key += fmt.Sprint("/", *r.UnitID)
		}
		byAsk[key] = r
	}

	own := byAsk[fmt.Sprint(boxed)]
	assert.Equal(t, boxed, own.OfferItemID)
	assert.Equal(t, new("120000.00"), own.CostPrice)
	assert.Nil(t, own.ProductUnitCode)

	variant := byAsk[fmt.Sprintf("%d/%d", boxed, pcs)]
	assert.Equal(t, piece, variant.OfferItemID)
	assert.Equal(t, &pieceLink, variant.VendorProductID)
	assert.Equal(t, new("3000.00"), variant.CostPrice)
	assert.Equal(t, new("33000.00"), variant.UsualCost, "the other vendors")
	assert.Equal(t, new("BOX"), variant.ProductUnitCode)

	missing := byAsk[fmt.Sprintf("%d/%d", boxed, kg)]
	assert.Equal(t, boxed, missing.OfferItemID)
	assert.NotNil(t, missing.VendorID)
	assert.Nil(t, missing.VendorProductID)
	assert.Nil(t, missing.CostPrice)
	assert.Equal(t, new("BOX"), missing.ProductUnitCode)

	kept := byAsk[fmt.Sprintf("%d/%d", coded, pcs)]
	assert.Equal(t, &codedLink, kept.VendorProductID)
	assert.Nil(t, kept.CostPrice)
	assert.Equal(t, new("BOX"), kept.ProductUnitCode)
}

// Units pair with items.
func TestHandler_Recommendations_Units(t *testing.T) {
	for query, want := range map[string]int{
		"itemIds=1,2&unitIds=,21": http.StatusOK,
		"itemIds=1,2&unitIds=21":  http.StatusUnprocessableEntity,
		"itemIds=1&unitIds=x":     http.StatusUnprocessableEntity,
		"itemIds=1&unitIds=0":     http.StatusUnprocessableEntity,
	} {
		res := doJSON(t, newSrv(t), http.MethodGet, "/items/recommendations?"+query, nil)
		res.Body.Close()
		assert.Equal(t, want, res.StatusCode, query)
	}
}
