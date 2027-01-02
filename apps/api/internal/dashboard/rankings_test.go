package dashboard_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/dashboard"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

var rankFrom, rankTo = time.Date(2031, 1, 1, 0, 0, 0, 0, time.UTC), time.Date(2032, 1, 1, 0, 0, 0, 0, time.UTC)

// soldOn accepts a PO on a day.
func soldOn(t *testing.T, ctx context.Context, tx pgx.Tx, day, status string, lines ...testutil.POLine) int64 {
	t.Helper()
	po, _ := testutil.AcceptedPO(t, ctx, tx, lines, "")
	_, err := tx.Exec(ctx, `UPDATE quotations q SET created_at = $2::date FROM purchase_orders po WHERE po.id = $1 AND q.id = po.quotation_id`, po, day)
	require.NoError(t, err)
	// The same name is the same product.
	for _, table := range []string{"purchase_order_items", "quotation_items"} {
		name := map[string]string{"purchase_order_items": "item_name", "quotation_items": "offered_name"}[table]
		_, err = tx.Exec(ctx, `UPDATE `+table+` l SET offered_item_id = f.id
			FROM (SELECT name, MIN(id) AS id FROM items WHERE name LIKE 'Uji %' GROUP BY name) f WHERE f.name = l.`+name)
		require.NoError(t, err)
	}
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET po_date = $2::date, status = $3 WHERE id = $1`, po, day, status)
	require.NoError(t, err)
	return po
}

func ranks(rows []dashboard.RankingRow) []string {
	out := make([]string, 0, len(rows))
	for _, r := range rows {
		out = append(out, fmt.Sprintf("%s po:%d q:%d", r.Name, r.PoCount, r.QuotationCount))
	}
	return out
}

// Every subject adds up to Laporan Laba.
func TestRepo_Rankings_AddUpToSales(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	soldOn(t, ctx, tx, "2031-01-01", "ON_PROGRESS",
		testutil.POLine{Name: "Uji Baut", Qty: "2", Price: "5000", Cost: "4500"},
		testutil.POLine{Name: "Uji Cat", Qty: "1", Price: "8000", Cost: "2000"},
		// Goods keep this delivery unbilled.
		testutil.POLine{Name: "Uji Antar", Kind: "delivery", Qty: "1", Price: "700", Cost: "0"})
	soldOn(t, ctx, tx, "2031-12-31", "DELIVERED",
		testutil.POLine{Name: "Uji Kapal", Kind: "delivery", Qty: "1", Price: "3000", Cost: "1000"},
		testutil.POLine{Name: "Uji Servis", Kind: "service", Qty: "1", Price: "0.01", Cost: "0.01"})
	soldOn(t, ctx, tx, "2031-06-01", "CANCELLED", testutil.POLine{Name: "Uji Batal", Qty: "1", Price: "90000", Cost: "1"})
	soldOn(t, ctx, tx, "2030-12-31", "DELIVERED", testutil.POLine{Name: "Uji Lalu", Qty: "1", Price: "90000", Cost: "1"})
	soldOn(t, ctx, tx, "2032-01-01", "DELIVERED", testutil.POLine{Name: "Uji Depan", Qty: "1", Price: "90000", Cost: "1"})

	repo := dashboard.NewRepo(tx, testutil.Store(t))
	sum := func(subjects ...string) (value, profit decimal.Decimal, share float64) {
		for _, subject := range subjects {
			rows, err := repo.Rankings(ctx, &rankFrom, &rankTo, nil, nil, subject, "po")
			require.NoError(t, err)
			for _, r := range rows {
				value = value.Add(mustDecimal(t, *r.Value))
				profit = profit.Add(mustDecimal(t, *r.Profit))
				share += *r.SharePct
			}
		}
		return value, profit, share
	}
	want := scalar(t, ctx, tx, `SELECT SUM(v.sales_value)::text FROM v_po_profit v JOIN purchase_orders po ON po.id = v.po_id
		WHERE po.po_date >= '2031-01-01' AND po.po_date < '2032-01-01'`)
	wantProfit := scalar(t, ctx, tx, `SELECT SUM(v.estimated_profit)::text FROM v_po_profit v JOIN purchase_orders po ON po.id = v.po_id
		WHERE po.po_date >= '2031-01-01' AND po.po_date < '2032-01-01'`)
	require.True(t, want.GreaterThanOrEqual(decimal.NewFromInt(18000)), want.String())

	products, productProfit, _ := sum("goods", "service")
	clients, clientProfit, share := sum("client")
	assert.True(t, want.Equal(products), "products %s, want %s", products, want)
	assert.True(t, want.Equal(clients), "clients %s, want %s", clients, want)
	assert.True(t, wantProfit.Equal(productProfit), "product profit %s, want %s", productProfit, wantProfit)
	assert.True(t, wantProfit.Equal(clientProfit), "client profit %s, want %s", clientProfit, wantProfit)
	assert.InDelta(t, 100, share, 0.1)

	total, err := repo.Totals(ctx, &rankFrom, &rankTo)
	require.NoError(t, err)
	assert.True(t, want.Equal(mustDecimal(t, *total.TotalSales)), "the card shows the same sales")

	goods, err := repo.Rankings(ctx, &rankFrom, &rankTo, nil, nil, "goods", "value")
	require.NoError(t, err)
	require.Len(t, goods, 2, "no cancelled, unbilled or other year's line")
	assert.Equal(t, "55.6", fmt.Sprint(*goods[0].SharePct))
	assert.NotNil(t, goods[0].Unit)
}

// Each sort puts its own leader first.
func TestRepo_Rankings_Sorts(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	baut := testutil.POLine{Name: "Uji Baut", Qty: "2", Price: "5000", Cost: "4500"}
	cat := testutil.POLine{Name: "Uji Cat", Qty: "1", Price: "8000", Cost: "2000"}
	po := soldOn(t, ctx, tx, "2031-02-01", "ON_PROGRESS", baut, cat)
	// Asked again, never ordered.
	for i, status := range []string{"sent", "rejected", "draft", "cancelled", "revision"} {
		id := insertQuotation(ctx, t, tx, fmt.Sprintf("SQ-RANK-%d", i), status)
		_, err := tx.Exec(ctx, `UPDATE quotations SET created_at = '2031-03-01' WHERE id = $1`, id)
		require.NoError(t, err)
		_, err = tx.Exec(ctx, `
			INSERT INTO quotation_items (quotation_id, line_number, item_type, offered_item_id, requested_name, qty, unit_id,
			                             selling_price, cost_price, created_by, updated_by)
			SELECT $1, 1, 'product', offered_item_id, 'Uji Cat', 1, unit_id, 8000, 2000, 1, 1
			FROM purchase_order_items WHERE po_id = $2 AND item_name = 'Uji Cat'`, id, po)
		require.NoError(t, err)
	}
	repo := dashboard.NewRepo(tx, testutil.Store(t))
	for sort, want := range map[string][]string{
		"value":  {"Uji Baut po:1 q:1", "Uji Cat po:1 q:3"},
		"profit": {"Uji Cat po:1 q:3", "Uji Baut po:1 q:1"},
		// A tie goes by quotations.
		"po":        {"Uji Cat po:1 q:3", "Uji Baut po:1 q:1"},
		"quotation": {"Uji Cat po:1 q:3", "Uji Baut po:1 q:1"},
	} {
		t.Run(sort, func(t *testing.T) {
			rows, err := repo.Rankings(ctx, &rankFrom, &rankTo, nil, nil, "goods", sort)
			require.NoError(t, err)
			assert.Equal(t, want, ranks(rows))
		})
	}

	// Asked only, so no sales.
	march, april := time.Date(2031, 3, 1, 0, 0, 0, 0, time.UTC), time.Date(2031, 4, 1, 0, 0, 0, 0, time.UTC)
	asked, err := repo.Rankings(ctx, &march, &april, nil, nil, "goods", "quotation")
	require.NoError(t, err)
	assert.Equal(t, []string{"Uji Cat po:0 q:2"}, ranks(asked))
	assert.Equal(t, "0", *asked[0].Value)
	sold, err := repo.Rankings(ctx, &march, &april, nil, nil, "goods", "value")
	require.NoError(t, err)
	assert.Empty(t, sold)
}

// At most 5 rows, vendors by cost.
func TestRepo_Rankings_TopFiveAndVendors(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	lines := make([]testutil.POLine, 6)
	for i := range lines {
		lines[i] = testutil.POLine{Name: fmt.Sprintf("Uji %02d", i), Qty: "1", Price: fmt.Sprint(1000 + i), Cost: "600"}
	}
	soldOn(t, ctx, tx, "2031-02-01", "ON_PROGRESS", lines...)
	repo := dashboard.NewRepo(tx, testutil.Store(t))
	rows, err := repo.Rankings(ctx, &rankFrom, &rankTo, nil, nil, "goods", "value")
	require.NoError(t, err)
	require.Len(t, rows, 5)
	assert.Equal(t, "Uji 05", rows[0].Name)
	assert.Equal(t, "Uji 01", rows[4].Name, "the smallest falls off")

	vendors, err := repo.Rankings(ctx, &rankFrom, &rankTo, nil, nil, "vendor", "value")
	require.NoError(t, err)
	total := decimal.Zero
	for _, v := range vendors {
		total = total.Add(mustDecimal(t, *v.Value))
	}
	assert.True(t, total.Equal(decimal.NewFromInt(3600)), total.String())
}

// Each role gets only its figures.
func TestHandler_Rankings_ByRole(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	soldOn(t, ctx, tx, "2031-02-01", "ON_PROGRESS", testutil.POLine{Name: "Uji Baut", Qty: "1", Price: "5000", Cost: "4000"})
	const refused = http.StatusForbidden
	for _, tt := range []struct {
		role, subject, sort string
		status              int
		value, profit       bool
	}{
		{"superadmin", "goods", "value", 200, true, true},
		{"operational", "client", "profit", 200, true, true},
		{"operational", "vendor", "value", 200, true, false},
		{"operational", "vendor", "profit", refused, false, false},
		{"operational_input", "goods", "po", 200, false, false},
		{"operational_input", "goods", "value", refused, false, false},
		{"operational_input", "client", "profit", refused, false, false},
		{"operational_input", "vendor", "value", 200, true, false},
		{"finance", "goods", "profit", 200, true, true},
		{"finance_input", "client", "po", refused, false, false},
	} {
		t.Run(tt.role+" "+tt.subject+" "+tt.sort, func(t *testing.T) {
			rec := httptest.NewRecorder()
			path := "/dashboard/rankings?from=2031-01-01&to=2032-01-01&subject=" + tt.subject + "&sort=" + tt.sort
			roleRouter(t, tx, tt.role).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
			require.Equal(t, tt.status, rec.Code, rec.Body.String())
			if tt.status != http.StatusOK {
				return
			}
			var rows []map[string]any
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &rows))
			require.Len(t, rows, 1)
			for key, shown := range map[string]bool{"value": tt.value, "sharePct": tt.value, "profit": tt.profit} {
				_, ok := rows[0][key]
				assert.Equal(t, shown, ok, key)
			}
		})
	}
}

// Sales need both sides.
func TestHandler_Sales_ByRole(t *testing.T) {
	pool := testutil.Pool(t)
	for role, shown := range map[string]bool{
		"superadmin": true, "operational": true, "operational_input": false, "finance": true, "finance_input": false,
	} {
		t.Run(role, func(t *testing.T) {
			rec := httptest.NewRecorder()
			roleRouter(t, pool, role).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/dashboard/summary", nil))
			require.Equal(t, http.StatusOK, rec.Code)
			assert.Equal(t, shown, containsKey(t, rec.Body.Bytes(), "totalSales"))
			assert.Equal(t, shown, containsKey(t, rec.Body.Bytes(), "totalSalesProfit"))

			want := http.StatusForbidden
			if shown {
				want = http.StatusOK
			}
			rec = httptest.NewRecorder()
			roleRouter(t, pool, role).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/dashboard/timeseries?metric=sales", nil))
			assert.Equal(t, want, rec.Code)
		})
	}
}

func containsKey(t *testing.T, body []byte, key string) bool {
	t.Helper()
	var m map[string]any
	require.NoError(t, json.Unmarshal(body, &m))
	_, ok := m[key]
	return ok
}

func TestHandler_Rankings_Failures(t *testing.T) {
	for query, want := range map[string]int{
		"":                                    http.StatusBadRequest,
		"?subject=unit&sort=po":               http.StatusBadRequest,
		"?subject=goods&sort=id":              http.StatusBadRequest,
		"?subject=goods&sort=po&from=kemarin": http.StatusBadRequest,
		"?subject=goods&sort=po&prevFrom=kemarin":                                      http.StatusBadRequest,
		"?subject=goods&sort=po&from=2031-01-01&prevFrom=2030-01-01":                   http.StatusBadRequest,
		"?subject=goods&sort=po&from=2031-01-01&prevFrom=2030-01-01&prevTo=2031-01-02": http.StatusBadRequest,
		"?subject=goods&sort=po&prevFrom=2030-01-01&prevTo=2031-01-01":                 http.StatusBadRequest,
		"?subject=goods&sort=po":                                                       http.StatusInternalServerError,
	} {
		t.Run(query, func(t *testing.T) {
			rec := httptest.NewRecorder()
			roleRouter(t, testutil.FakeExec{}, "operational").ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/dashboard/rankings"+query, nil))
			assert.Equal(t, want, rec.Code, rec.Body.String())
		})
	}
}

// The span before is the baseline.
func TestRepo_Rankings_Previous(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	soldOn(t, ctx, tx, "2031-02-01", "ON_PROGRESS",
		testutil.POLine{Name: "Uji Baut", Qty: "1", Price: "5000", Cost: "4000"},
		testutil.POLine{Name: "Uji Cat", Qty: "1", Price: "3000", Cost: "2000"})
	soldOn(t, ctx, tx, "2030-12-31", "DELIVERED", testutil.POLine{Name: "Uji Baut", Qty: "1", Price: "7000", Cost: "4000"})
	soldOn(t, ctx, tx, "2029-12-31", "DELIVERED", testutil.POLine{Name: "Uji Baut", Qty: "1", Price: "90000", Cost: "4000"})
	prevFrom := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	repo := dashboard.NewRepo(tx, testutil.Store(t))
	for sort, want := range map[string][2]string{"value": {"7000", "0"}, "profit": {"3000", "0"}, "po": {"1", "0"}, "quotation": {"1", "0"}} {
		rows, err := repo.Rankings(ctx, &rankFrom, &rankTo, &prevFrom, &rankFrom, "goods", sort)
		require.NoError(t, err)
		require.Equal(t, []string{"Uji Baut po:1 q:1", "Uji Cat po:1 q:1"}, ranks(rows), sort)
		assert.True(t, mustDecimal(t, want[0]).Equal(mustDecimal(t, *rows[0].Previous)), "%s %s", sort, *rows[0].Previous)
		assert.True(t, mustDecimal(t, want[1]).Equal(mustDecimal(t, *rows[1].Previous)), "%s %s", sort, *rows[1].Previous)
		assert.InDelta(t, 62.5, *rows[0].SharePct, 0.01, "the span before stays out")
	}
	rows, err := repo.Rankings(ctx, &rankFrom, &rankTo, nil, nil, "goods", "value")
	require.NoError(t, err)
	assert.Nil(t, rows[0].Previous)
}
