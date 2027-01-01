package items_test

import (
	"context"
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/db/queries"
	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// buyFixture holds shared vendors.
type buyFixture struct {
	tx         pgx.Tx
	vendors    map[string]int64
	clientX    int64
	clientY    int64
	otherUnit  int16
	itemPrefix string
}

// recWant is an expected row.
type recWant struct {
	vendor                   string // vendors key, empty for none
	cost, purchased, costExp *string
	sell, sellExp            *string
}

// buyCase builds an item.
type buyCase struct {
	name  string
	build func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant)
}

var buySeq atomic.Int64

// item adds a goods product.
func (f *buyFixture) item(t *testing.T, ctx context.Context) int64 {
	t.Helper()
	var id int64
	require.NoError(t, f.tx.QueryRow(ctx, `
		INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
		VALUES ($1, $2, 'goods', 1, 1) RETURNING id`,
		fmt.Sprintf("%s %d", f.itemPrefix, buySeq.Add(1)), defaultUnitID).Scan(&id))
	return id
}

// link prices a vendor.
func (f *buyFixture) link(t *testing.T, ctx context.Context, vendor string, item int64, cost, ago string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, f.tx.QueryRow(ctx, `
		INSERT INTO vendor_products (vendor_id, item_id, cost_price, last_quoted_at, created_by, updated_by)
		VALUES ($1, $2, $3::numeric, NOW() - $4::interval, 1, 1) RETURNING id`,
		f.vendors[vendor], item, cost, ago).Scan(&id))
	return id
}

// buy writes a nota line.
func (f *buyFixture) buy(t *testing.T, ctx context.Context, vendor string, item int64, unit int16,
	on, status, qty, price, share string) {
	t.Helper()
	_, err := f.tx.Exec(ctx, `SELECT fn_link_vendor_item($1, $2, 0, 1)`, f.vendors[vendor], item)
	require.NoError(t, err)
	var id int64
	require.NoError(t, f.tx.QueryRow(ctx, `
		INSERT INTO purchases (purchase_no, vendor_id, purchase_date, status, received_at, cancel_reason, created_by)
		VALUES ($1, $2, (`+on+`)::date, $3::text,
		        CASE WHEN $3::text = 'received' THEN NOW() END,
		        CASE WHEN $3::text = 'cancelled' THEN 'Uji batal' END, 1)
		RETURNING id`, fmt.Sprintf("PB-REK-%d-%d", time.Now().UnixNano(), buySeq.Add(1)),
		f.vendors[vendor], status).Scan(&id))
	_, err = f.tx.Exec(ctx, `
		INSERT INTO purchase_lines (purchase_id, item_id, unit_id, qty, unit_price, shipping_share)
		VALUES ($1, $2, $3, $4::numeric, $5::numeric, $6::numeric)`, id, item, unit, qty, price, share)
	require.NoError(t, err)
}

// day resolves a SQL date.
func (f *buyFixture) day(t *testing.T, ctx context.Context, expr string) *string {
	t.Helper()
	var s string
	require.NoError(t, f.tx.QueryRow(ctx, `SELECT (`+expr+`)::date::text`).Scan(&s))
	return &s
}

// deal sells months back.
func (f *buyFixture) deal(t *testing.T, ctx context.Context, client, item, link int64, sell string, months int) string {
	t.Helper()
	at := time.Now().AddDate(0, -months, 0)
	quote(t, ctx, f.tx, client, item, link, sell, "sent", at)
	var s string
	require.NoError(t, f.tx.QueryRow(ctx, `SELECT ($1::timestamptz)::date::text`, at).Scan(&s))
	return s
}

const (
	freshLimit     = "(CURRENT_DATE - INTERVAL '6 months')"
	pastFreshLimit = "(CURRENT_DATE - INTERVAL '6 months')::date - 1"
)

var buyCases = []buyCase{
	{"latest purchase wins at landed cost", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.link(t, ctx, "A", it, "9000", "1 day")
		f.buy(t, ctx, "B", it, defaultUnitID, "CURRENT_DATE - 10", "received", "50", "10000", "20000")
		return it, nil, recWant{vendor: "B", cost: new("10400.00"), purchased: f.day(t, ctx, "CURRENT_DATE - 10")}
	}},
	{"an ordered purchase counts", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.buy(t, ctx, "A", it, defaultUnitID, "CURRENT_DATE - 20", "received", "5", "7000", "0")
		f.buy(t, ctx, "B", it, defaultUnitID, "CURRENT_DATE - 5", "ordered", "5", "8000", "500")
		return it, nil, recWant{vendor: "B", cost: new("8100.00"), purchased: f.day(t, ctx, "CURRENT_DATE - 5")}
	}},
	{"a cancelled purchase never counts", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.buy(t, ctx, "B", it, defaultUnitID, "CURRENT_DATE - 10", "received", "2", "6000", "0")
		f.buy(t, ctx, "C", it, defaultUnitID, "CURRENT_DATE - 2", "cancelled", "2", "1000", "0")
		return it, nil, recWant{vendor: "B", cost: new("6000.00"), purchased: f.day(t, ctx, "CURRENT_DATE - 10")}
	}},
	{"the newest date wins over the newest row", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.buy(t, ctx, "C", it, defaultUnitID, "CURRENT_DATE - 3", "received", "1", "5000", "0")
		f.buy(t, ctx, "B", it, defaultUnitID, "CURRENT_DATE - 30", "received", "1", "4000", "0")
		return it, nil, recWant{vendor: "C", cost: new("5000.00"), purchased: f.day(t, ctx, "CURRENT_DATE - 3")}
	}},
	{"same date, the later purchase wins", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.buy(t, ctx, "B", it, defaultUnitID, "CURRENT_DATE - 4", "received", "1", "4000", "0")
		f.buy(t, ctx, "C", it, defaultUnitID, "CURRENT_DATE - 4", "received", "3", "4100", "1")
		return it, nil, recWant{vendor: "C", cost: new("4100.33"), purchased: f.day(t, ctx, "CURRENT_DATE - 4")}
	}},
	{"another unit than the default is skipped", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.buy(t, ctx, "B", it, defaultUnitID, "CURRENT_DATE - 9", "received", "1", "3000", "0")
		f.buy(t, ctx, "C", it, f.otherUnit, "CURRENT_DATE - 1", "received", "1", "90000", "0")
		return it, nil, recWant{vendor: "B", cost: new("3000.00"), purchased: f.day(t, ctx, "CURRENT_DATE - 9")}
	}},
	{"an inactive vendor's purchase is skipped", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.buy(t, ctx, "B", it, defaultUnitID, "CURRENT_DATE - 9", "received", "1", "3500", "0")
		f.buy(t, ctx, "Off", it, defaultUnitID, "CURRENT_DATE - 1", "received", "1", "100", "0")
		return it, nil, recWant{vendor: "B", cost: new("3500.00"), purchased: f.day(t, ctx, "CURRENT_DATE - 9")}
	}},
	{"a purchase exactly 6 months old still counts", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.link(t, ctx, "A", it, "9000", "1 day")
		f.buy(t, ctx, "B", it, defaultUnitID, freshLimit, "received", "1", "7000", "0")
		return it, nil, recWant{vendor: "B", cost: new("7000.00"), purchased: f.day(t, ctx, freshLimit)}
	}},
	{"an expired purchase falls to a fresh link", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.link(t, ctx, "A", it, "9000", "1 day")
		f.buy(t, ctx, "B", it, defaultUnitID, pastFreshLimit, "received", "1", "7000", "0")
		return it, nil, recWant{vendor: "A", cost: new("9000.00")}
	}},
	{"no fresh price names the vendor only", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.link(t, ctx, "A", it, "9000", "8 months")
		f.buy(t, ctx, "B", it, defaultUnitID, pastFreshLimit, "received", "1", "7000", "0")
		_, err := f.tx.Exec(ctx, `UPDATE vendor_products SET last_quoted_at = NOW() - INTERVAL '9 months'
			WHERE item_id = $1 AND vendor_id = $2`, it, f.vendors["B"])
		require.NoError(t, err)
		return it, nil, recWant{vendor: "B", costExp: f.day(t, ctx, pastFreshLimit)}
	}},
	{"an expired link names its date", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.link(t, ctx, "A", it, "9000", "8 months")
		f.link(t, ctx, "B", it, "9500", "7 months")
		return it, nil, recWant{vendor: "A", costExp: f.day(t, ctx, "NOW() - INTERVAL '7 months'")}
	}},
	{"a fresh link beats a cheaper expired link", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.link(t, ctx, "A", it, "5000", "7 months")
		f.link(t, ctx, "B", it, "8000", "1 month")
		return it, nil, recWant{vendor: "B", cost: new("8000.00")}
	}},
	{"the client's expired vendor yields to a fresh link", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		old := f.link(t, ctx, "A", it, "5000", "7 months")
		f.link(t, ctx, "B", it, "8000", "1 month")
		f.deal(t, ctx, f.clientX, it, old, "20000", 1)
		return it, &f.clientX, recWant{vendor: "B", cost: new("8000.00"), sell: new("20000.00")}
	}},
	{"the client's fresh vendor keeps its price", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		own := f.link(t, ctx, "A", it, "9000", "2 months")
		f.link(t, ctx, "B", it, "8000", "1 month")
		f.deal(t, ctx, f.clientX, it, own, "20000", 1)
		return it, &f.clientX, recWant{vendor: "A", cost: new("9000.00"), sell: new("20000.00")}
	}},
	{"an expired own deal yields to a fresh deal", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		l := f.link(t, ctx, "A", it, "9000", "1 day")
		f.deal(t, ctx, f.clientX, it, l, "15000", 8)
		f.deal(t, ctx, f.clientY, it, l, "17000", 1)
		return it, &f.clientX, recWant{vendor: "A", cost: new("9000.00"), sell: new("17000.00")}
	}},
	{"the client's older fresh vendor beats its newer expired vendor", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		fresh := f.link(t, ctx, "A", it, "9000", "2 months")
		stale := f.link(t, ctx, "C", it, "5000", "7 months")
		f.link(t, ctx, "B", it, "8000", "1 month")
		f.deal(t, ctx, f.clientX, it, fresh, "20000", 2)
		f.deal(t, ctx, f.clientX, it, stale, "21000", 1)
		return it, &f.clientX, recWant{vendor: "A", cost: new("9000.00"), sell: new("21000.00")}
	}},
	{"only expired deals name their date", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		l := f.link(t, ctx, "A", it, "9000", "1 day")
		f.deal(t, ctx, f.clientY, it, l, "15000", 9)
		on := f.deal(t, ctx, f.clientX, it, l, "16000", 8)
		return it, &f.clientX, recWant{vendor: "A", cost: new("9000.00"), sellExp: &on}
	}},
	{"an unpriced link keeps today's 0", func(t *testing.T, ctx context.Context, f *buyFixture) (int64, *int64, recWant) {
		it := f.item(t, ctx)
		f.link(t, ctx, "A", it, "0", "9 months")
		return it, nil, recWant{vendor: "A", cost: new("0.00")}
	}},
}

// newBuyFixture makes vendors and clients.
func newBuyFixture(t *testing.T) (context.Context, *buyFixture) {
	t.Helper()
	ctx, tx := testutil.BeginTx(t)
	f := &buyFixture{tx: tx, vendors: map[string]int64{}, itemPrefix: uniqueItemName("REK BELI")}
	for _, k := range []string{"A", "B", "C", "Off"} {
		f.vendors[k] = insertVendor(t, ctx, tx, uniqueItemName("REK VENDOR "+k))
	}
	f.clientX = insertClient(t, ctx, tx, "REK KLIEN X")
	f.clientY = insertClient(t, ctx, tx, "REK KLIEN Y")
	require.NoError(t, tx.QueryRow(ctx,
		`SELECT id FROM units WHERE id <> $1 AND is_active ORDER BY id LIMIT 1`, defaultUnitID).Scan(&f.otherUnit))
	return ctx, f
}

// builtCase is a ready case.
type builtCase struct {
	item   int64
	client *int64
	want   recWant
}

// buildBuyCases builds then retires Off.
func buildBuyCases(t *testing.T, ctx context.Context, f *buyFixture) []builtCase {
	t.Helper()
	out := make([]builtCase, len(buyCases))
	for i, c := range buyCases {
		it, client, want := c.build(t, ctx, f)
		out[i] = builtCase{it, client, want}
	}
	_, err := f.tx.Exec(ctx, `UPDATE vendors SET is_active = FALSE WHERE id = $1`, f.vendors["Off"])
	require.NoError(t, err)
	return out
}

// str shows nil as none.
func str(p *string) string {
	if p == nil {
		return "none"
	}
	return *p
}

// diffRec names the first difference.
func diffRec(f *buyFixture, got items.Recommendation, want recWant) string {
	var vendor *int64
	if want.vendor != "" {
		v := f.vendors[want.vendor]
		vendor = &v
	}
	if (vendor == nil) != (got.VendorID == nil) || (vendor != nil && *vendor != *got.VendorID) {
		return fmt.Sprintf("vendor %v, want %s", got.VendorID, want.vendor)
	}
	pairs := [][3]string{
		{"cost", str(got.CostPrice), str(want.cost)},
		{"purchasedOn", str(got.PurchasedOn), str(want.purchased)},
		{"costExpiredOn", str(got.CostExpiredOn), str(want.costExp)},
		{"selling", str(got.SellingPrice), str(want.sell)},
		{"sellingExpiredOn", str(got.SellingExpiredOn), str(want.sellExp)},
	}
	for _, p := range pairs {
		if p[1] != p[2] {
			return fmt.Sprintf("%s %s, want %s", p[0], p[1], p[2])
		}
	}
	return ""
}

// readRec reads an item.
func readRec(ctx context.Context, repo *items.Repo, c builtCase) (items.Recommendation, error) {
	recs, err := repo.Recommend(ctx, c.client, []int64{c.item}, make([]*int16, 1))
	if err != nil {
		return items.Recommendation{}, err
	}
	if len(recs) != 1 {
		return items.Recommendation{}, fmt.Errorf("got %d rows", len(recs))
	}
	return recs[0], nil
}

// firstBuyMismatch names the failing case.
func firstBuyMismatch(ctx context.Context, f *buyFixture, q pgx.Tx, store queries.Store, built []builtCase) string {
	repo := items.NewRepo(q, store)
	for i, c := range built {
		got, err := readRec(ctx, repo, c)
		if err != nil {
			return buyCases[i].name + ": " + err.Error()
		}
		if d := diffRec(f, got, c.want); d != "" {
			return buyCases[i].name + ": " + d
		}
	}
	return ""
}

// Latest live purchase sets cost.
func TestRecommend_LatestReceivedPurchaseWins(t *testing.T) {
	ctx, f := newBuyFixture(t)
	built := buildBuyCases(t, ctx, f)
	repo := items.NewRepo(f.tx, testutil.Store(t))
	for i, c := range buyCases {
		t.Run(c.name, func(t *testing.T) {
			got, err := readRec(ctx, repo, built[i])
			require.NoError(t, err)
			assert.Empty(t, diffRec(f, got, built[i].want))
		})
	}
}

// Each broken rule fails.
func TestMutation_RecommendPurchase(t *testing.T) {
	ctx, f := newBuyFixture(t)
	built := buildBuyCases(t, ctx, f)
	testutil.KillMutants(t, ctx, f.tx, "fn_recommend_lines.sql", []testutil.Mutant{
		{"cancelled purchases count", "AND p.status <> 'cancelled'", ""},
		{"ordered purchases ignored", "p.status <> 'cancelled'", "p.status = 'received'"},
		{"price without shipping", "pl.line_total + pl.shipping_share", "pl.line_total"},
		{"oldest purchase wins", "p.purchase_date DESC", "p.purchase_date ASC"},
		{"earlier purchase wins a tie", "p.id DESC", "p.id ASC"},
		{"unit ignored", "pl.unit_id = COALESCE(bi.default_unit_id, pl.unit_id)", "TRUE"},
		{"inactive vendor kept", "JOIN vendors lvv ON lvv.id = lv.vendor_id AND lvv.is_active", "JOIN vendors lvv ON lvv.id = lv.vendor_id"},
		{"expired purchase still used", "CASE WHEN b.fresh THEN b.landed END", "b.landed"},
		{"expired link still used", "WHEN pk.fresh OR NOT pk.priced THEN vp.cost_price", "ELSE vp.cost_price"},
		{"vendor dropped with its price", "ELSE COALESCE(b.link_id, ow.id, ch.id) END", "END"},
		{"expired own deal hides a fresh deal", "d.selling_price > 0 AND d.fresh\n    ORDER BY d.item_id, d.created_at DESC, d.line_id DESC\n  ),\n  any_price",
			"d.selling_price > 0\n    ORDER BY d.item_id, d.created_at DESC, d.line_id DESC\n  ),\n  any_price"},
		{"expired deal still sells", "WHERE d.selling_price > 0 AND d.fresh\n    ORDER BY d.item_id, d.created_at DESC, d.line_id DESC\n  ),\n  last_sold",
			"WHERE d.selling_price > 0\n    ORDER BY d.item_id, d.created_at DESC, d.line_id DESC\n  ),\n  last_sold"},
		{"client keeps an expired vendor", "ORDER BY d.item_id, ol.usable DESC,", "ORDER BY d.item_id,"},
		{"cheapest ignores freshness", "ORDER BY cl.item_id, cl.usable DESC,", "ORDER BY cl.item_id,"},
		{"no expired cost date", "CASE WHEN pk.priced AND NOT pk.fresh THEN pk.last_priced_on END", "NULL::date"},
		{"no expired selling date", "CASE WHEN pk.selling_price IS NULL THEN pk.sold_on END", "NULL::date"},
		{"unpriced link loses its 0", "WHEN pk.fresh OR NOT pk.priced", "WHEN pk.fresh"},
	}, func(ctx context.Context, sp pgx.Tx) bool {
		return firstBuyMismatch(ctx, f, sp, testutil.Store(t), built) != ""
	})
}
