package purchases_test

import (
	"context"
	"encoding/json"
	"fmt"
	"math/big"
	"math/rand"
	"os"
	"reflect"
	"slices"
	"strconv"
	"testing"
	"testing/quick"

	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// landedCase is one contract case.
type landedCase struct {
	Name         string `json:"name"`
	ShippingCost string `json:"shippingCost"`
	Lines        []struct {
		Qty       string  `json:"qty"`
		UnitPrice string  `json:"unitPrice"`
		PoQty     *string `json:"poQty"`
	} `json:"lines"`
	Expect []struct {
		LineTotal      string `json:"lineTotal"`
		ShippingShare  string `json:"shippingShare"`
		LandedUnitCost string `json:"landedUnitCost"`
		PoCost         string `json:"poCost"`
		StockCost      string `json:"stockCost"`
	} `json:"expect"`
	Error string `json:"error"`
}

func loadLanded(t *testing.T) []landedCase {
	t.Helper()
	raw, err := os.ReadFile("testdata/landed_cost.json")
	require.NoError(t, err)
	var file struct {
		Cases []landedCase `json:"cases"`
	}
	require.NoError(t, json.Unmarshal(raw, &file))
	require.NotEmpty(t, file.Cases)
	return file.Cases
}

// checkLanded runs one case.
func checkLanded(ctx context.Context, tx pgx.Tx, c landedCase) error {
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = sp.Rollback(ctx) }()
	var purchase int64
	if err := sp.QueryRow(ctx, `INSERT INTO purchases (purchase_no, vendor_id, purchase_date, shipping_cost, created_by)
		VALUES ('PB-KONTRAK', $1, CURRENT_DATE, $2::numeric, 1) RETURNING id`,
		testutil.SeedVendorID, c.ShippingCost).Scan(&purchase); err != nil {
		return err
	}
	poQty := make([]*string, len(c.Lines))
	for i, l := range c.Lines {
		poQty[i] = l.PoQty
		if _, err := sp.Exec(ctx, `INSERT INTO purchase_lines (purchase_id, item_id, unit_id, qty, unit_price)
			VALUES ($1, 9000001, $2, $3::numeric, $4::numeric)`, purchase, testutil.FixtureUnitID, l.Qty, l.UnitPrice); err != nil {
			return err
		}
	}
	rows, err := sp.Query(ctx, `
		WITH l AS (
		  SELECT qty, line_total, row_number() OVER (ORDER BY id) AS i
		  FROM purchase_lines WHERE purchase_id = $1
		), s AS (
		  SELECT fn_spread_cost($2::numeric, array_agg(line_total ORDER BY i)) AS shares,
		         SUM(line_total) AS goods FROM l
		), x AS (
		  SELECT l.i, l.qty, l.line_total, s.shares[l.i] AS share, s.goods,
		         fn_purchase_line_po_cost(l.line_total, s.shares[l.i], l.qty, ($3::numeric[])[l.i]) AS po
		  FROM l, s
		)
		SELECT goods::text, line_total::text, share::text, ROUND((line_total + share) / qty, 2)::text,
		       po::text, (line_total + share - po)::text
		FROM x ORDER BY i`, purchase, c.ShippingCost, poQty)
	if err != nil {
		return err
	}
	type got struct{ goods, total, share, landed, po, stock string }
	out, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (got, error) {
		var g got
		return g, r.Scan(&g.goods, &g.total, &g.share, &g.landed, &g.po, &g.stock)
	})
	if err != nil {
		return err
	}
	if c.Error == "goods_zero" {
		if !decimal.RequireFromString(out[0].goods).IsZero() || decimal.RequireFromString(c.ShippingCost).IsZero() {
			return fmt.Errorf("goods_zero needs ongkir on lines worth 0")
		}
		return nil
	}
	for i, e := range c.Expect {
		pairs := []testutil.Mutant{
			{"lineTotal", out[i].total, e.LineTotal}, {"shippingShare", out[i].share, e.ShippingShare},
			{"landedUnitCost", out[i].landed, e.LandedUnitCost}, {"poCost", out[i].po, e.PoCost},
			{"stockCost", out[i].stock, e.StockCost},
		}
		for _, p := range pairs {
			if !decimal.RequireFromString(p[1]).Equal(decimal.RequireFromString(p[2])) {
				return fmt.Errorf("%s line %d %s %s, want %s", c.Name, i, p[0], p[1], p[2])
			}
		}
	}
	return nil
}

// SQL meets shared case table.
func TestLandedCostContract_SQL(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	for _, c := range loadLanded(t) {
		t.Run(c.Name, func(t *testing.T) {
			assert.NoError(t, checkLanded(ctx, tx, c))
		})
	}
}

// expectSpread is the oracle.
func expectSpread(total int64, weights []int64) []int64 {
	sum := big.NewInt(0)
	for _, w := range weights {
		sum.Add(sum, big.NewInt(w))
	}
	out := make([]int64, len(weights))
	if sum.Sign() == 0 {
		return out
	}
	rem := make([]*big.Int, len(weights))
	left := total
	for i, w := range weights {
		q, r := new(big.Int).QuoRem(new(big.Int).Mul(big.NewInt(total), big.NewInt(w)), sum, new(big.Int))
		out[i], rem[i] = q.Int64(), r
		left -= q.Int64()
	}
	order := make([]int, len(weights))
	for i := range order {
		order[i] = i
	}
	slices.SortStableFunc(order, func(a, b int) int {
		if c := rem[b].Cmp(rem[a]); c != 0 {
			return c
		}
		if weights[a] != weights[b] {
			if weights[a] > weights[b] {
				return -1
			}
			return 1
		}
		return a - b
	})
	for _, i := range order[:left] {
		out[i]++
	}
	return out
}

// rupiah prints sen as decimal.
func rupiah(sen int64) string { return decimal.New(sen, -2).StringFixed(2) }

// spread is a generated input.
type spread struct {
	Total   int64
	Weights []int64
}

// Generate makes weights with zeros.
func (spread) Generate(r *rand.Rand, _ int) reflect.Value {
	s := spread{Total: r.Int63n(1_000_000_000_001)}
	for range 1 + r.Intn(12) {
		w := int64(0)
		if r.Intn(4) > 0 {
			w = r.Int63n(100_000_000_001)
		}
		s.Weights = append(s.Weights, w)
	}
	return reflect.ValueOf(s)
}

// sqlSpread calls one function.
func sqlSpread(ctx context.Context, q pgx.Tx, fn string, s spread) ([]string, error) {
	weights := make([]string, len(s.Weights))
	for i, w := range s.Weights {
		weights[i] = rupiah(w)
	}
	var out []string
	sp, err := q.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = sp.Rollback(ctx) }()
	err = sp.QueryRow(ctx, `SELECT `+fn+`($1::numeric, $2::numeric[])::text[]`, rupiah(s.Total), weights).Scan(&out)
	return out, err
}

// checkSpread compares SQL, oracle.
func checkSpread(ctx context.Context, q pgx.Tx, s spread) error {
	got, err := sqlSpread(ctx, q, "fn_spread_cost", s)
	if err != nil {
		return err
	}
	want := expectSpread(s.Total, s.Weights)
	var sum, weights int64
	for i, w := range want {
		g := decimal.RequireFromString(got[i])
		if !g.Equal(decimal.New(w, -2)) {
			return fmt.Errorf("share %d is %s, want %s", i, got[i], rupiah(w))
		}
		if g.IsNegative() {
			return fmt.Errorf("share %d is negative", i)
		}
		sum += w
		weights += s.Weights[i]
	}
	if weights > 0 && sum != s.Total {
		return fmt.Errorf("shares sum %d, want %d", sum, s.Total)
	}
	// Discounts keep the same spread.
	if s.Total <= weights {
		disc, err := sqlSpread(ctx, q, "fn_discount_shares", s)
		if err != nil {
			return err
		}
		if !slices.Equal(disc, got) {
			return fmt.Errorf("fn_discount_shares %v, fn_spread_cost %v", disc, got)
		}
	}
	return nil
}

// Discount shares reuse spread.
func TestSpreadCost_MatchesDiscountShares(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	for _, s := range []spread{
		{Total: 10000, Weights: []int64{100000, 100000, 100000}},
		{Total: 2, Weights: []int64{100, 300}},
		{Total: 0, Weights: []int64{5000, 0}},
		{Total: 700, Weights: []int64{0, 0}},
		{Total: 99999, Weights: []int64{33333, 33333, 33334}},
	} {
		assert.NoError(t, checkSpread(ctx, tx, s), "%+v", s)
	}
	// Ongkir may exceed goods.
	got, err := sqlSpread(ctx, tx, "fn_spread_cost", spread{Total: 300000, Weights: []int64{100000}})
	require.NoError(t, err)
	assert.Equal(t, []string{"3000.00"}, got)
}

// Any spread matches the oracle.
func TestProperty_SpreadCost(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	seed := int64(20261223)
	if s := os.Getenv("GNS_PROPERTY_SEED"); s != "" {
		seed, _ = strconv.ParseInt(s, 10, 64)
	}
	cfg := &quick.Config{MaxCount: 200, Rand: rand.New(rand.NewSource(seed))}
	err := quick.Check(func(s spread) bool {
		if err := checkSpread(ctx, tx, s); err != nil {
			t.Logf("seed %d: %+v: %v", seed, s, err)
			return false
		}
		return true
	}, cfg)
	require.NoError(t, err)
}

// killedBy reports any failing check.
func killedBy(ctx context.Context, sp pgx.Tx, cases []landedCase) bool {
	for _, c := range cases {
		if checkLanded(ctx, sp, c) != nil {
			return true
		}
	}
	return false
}

// Each spread mutant fails.
func TestMutation_SpreadCost(t *testing.T) {
	cases := loadLanded(t)
	ctx, tx := testutil.BeginTx(t)
	testutil.KillMutants(t, ctx, tx, "fn_spread_cost.sql", []testutil.Mutant{
		{"remainder to smallest", "r DESC", "r ASC"},
		{"tie to smaller weight", "g DESC", "g ASC"},
		{"no leftover sen", "THEN 1 ELSE 0", "THEN 0 ELSE 0"},
		{"later line first", "g DESC, i)", "g DESC, i DESC)"},
	}, func(ctx context.Context, sp pgx.Tx) bool { return killedBy(ctx, sp, cases) })
}

// Each split mutant fails.
func TestMutation_LinePoCost(t *testing.T) {
	cases := loadLanded(t)
	ctx, tx := testutil.BeginTx(t)
	testutil.KillMutants(t, ctx, tx, "fn_purchase_line_po_cost.sql", []testutil.Mutant{
		{"partial share costs the whole line", "* COALESCE(p_po_qty, 0) / p_qty", "* SIGN(COALESCE(p_po_qty, 0))"},
		{"ongkir ignored", "p_line_total + p_share", "p_line_total"},
		{"stock line costs the line", "COALESCE(p_po_qty, 0)", "COALESCE(p_po_qty, p_qty)"},
	}, func(ctx context.Context, sp pgx.Tx) bool { return killedBy(ctx, sp, cases) })
}
