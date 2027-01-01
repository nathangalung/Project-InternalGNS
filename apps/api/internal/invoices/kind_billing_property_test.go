package invoices_test

import (
	"context"
	"fmt"
	"maps"
	"math/rand"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"testing/quick"

	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const shipName = "SHIPPING - Gudang Uji"

// order is a generated PO.
type order struct {
	Lines    []kindLine
	Shipping int
	Pct      string
}

var kinds = []string{"goods", "service", "delivery"}

// Generate makes a PO the gate passes.
func (order) Generate(r *rand.Rand, _ int) reflect.Value {
	n := 1 + r.Intn(4)
	o := order{Shipping: []int{0, 0, 25000, 50000}[r.Intn(4)], Pct: []string{"0", "0", "5", "10"}[r.Intn(4)]}
	for i := range n {
		o.Lines = append(o.Lines, kindLine{
			name:  fmt.Sprintf("Sifat %d %d", i, r.Int63()),
			kind:  kinds[r.Intn(len(kinds))],
			qty:   strconv.Itoa(r.Intn(4)),
			price: strconv.Itoa((1 + r.Intn(20)) * 5000),
		})
	}
	// The gate needs a quantity above 0.
	o.Lines[r.Intn(n)].qty = strconv.Itoa(1 + r.Intn(3))
	return reflect.ValueOf(o)
}

// expectBilled is the oracle, apart from SQL.
func expectBilled(o order) map[string]string {
	valued := false
	for _, l := range o.Lines {
		if l.kind != "delivery" && l.qty != "0" {
			valued = true
		}
	}
	out := map[string]string{}
	for _, l := range o.Lines {
		switch {
		case l.kind == "goods":
			out[l.name] = "B"
		case l.kind == "service" || !valued:
			out[l.name] = "J"
		}
	}
	if !valued {
		out[shipName] = "J"
	}
	return out
}

// checkOrder bills o, compares with the oracle.
func checkOrder(t *testing.T, tx pgx.Tx, o order) error {
	t.Helper()
	ctx := context.Background()
	sp, err := tx.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = sp.Rollback(ctx) }()

	shipping := ""
	if o.Shipping > 0 {
		shipping = strconv.Itoa(o.Shipping)
	}
	inv, items := invoiceFor(t, sp, o.Lines, shipping, o.Pct, nil)
	if got, want := billed(items), expectBilled(o); !maps.Equal(got, want) {
		return fmt.Errorf("billed %v, want %v", got, want)
	}
	dpp, ppn, gross := decimal.Zero, decimal.Zero, decimal.Zero
	for _, it := range items {
		lineDpp := decimal.RequireFromString(*it.Dpp)
		dpp = dpp.Add(lineDpp)
		ppn = ppn.Add(decimal.RequireFromString(*it.PpnAmount))
		gross = gross.Add(decimal.RequireFromString(it.Qty).Mul(decimal.RequireFromString(*it.GrossUnitPrice)).Round(2))
	}
	head := func(name, got string, want decimal.Decimal) error {
		if !decimal.RequireFromString(got).Equal(want) {
			return fmt.Errorf("%s %s, lines say %s", name, got, want)
		}
		return nil
	}
	if err := head("dpp", *inv.Dpp, dpp); err != nil {
		return err
	}
	if err := head("ppn", *inv.PpnAmount, ppn); err != nil {
		return err
	}
	if err := head("total", *inv.Total, dpp.Add(ppn)); err != nil {
		return err
	}
	return head("discount", *inv.TotalDiscount, gross.Sub(dpp))
}

// Any generated PO bills as the oracle says.
func TestProperty_InvoiceBillsByKind(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	seed := int64(20261222)
	if s := os.Getenv("GNS_PROPERTY_SEED"); s != "" {
		seed, _ = strconv.ParseInt(s, 10, 64)
	}
	cfg := &quick.Config{MaxCount: 40, Rand: rand.New(rand.NewSource(seed))}
	err := quick.Check(func(o order) bool {
		if err := checkOrder(t, tx, o); err != nil {
			t.Logf("seed %d: %+v: %v", seed, o, err)
			return false
		}
		return true
	}, cfg)
	require.NoError(t, err)
}

// Orders that tell every branch apart.
var killerOrders = []order{
	{Lines: []kindLine{{"Bunuh Barang", "goods", "2", "10000"}, {"Bunuh Ongkir", "delivery", "1", "5000"}}, Shipping: 20000, Pct: "0"},
	{Lines: []kindLine{{"Bunuh Jasa", "service", "1", "10000"}, {"Bunuh Ongkir 2", "delivery", "1", "5000"}}, Pct: "0"},
	{Lines: []kindLine{{"Bunuh Ongkir 3", "delivery", "1", "5000"}}, Shipping: 20000, Pct: "0"},
	{Lines: []kindLine{{"Bunuh Kosong", "goods", "0", "10000"}, {"Bunuh Ongkir 4", "delivery", "1", "5000"}}, Pct: "0"},
}

// Each broken rule fails the oracle.
func TestMutation_BilledLinesRule(t *testing.T) {
	raw, err := os.ReadFile("../../db/functions/fn_po_billed_lines.sql")
	require.NoError(t, err)
	body := string(raw)
	mutants := []struct{ name, from, to string }{
		{"delivery never bills alone", "\n     OR NOT EXISTS", "\n     AND NOT EXISTS"},
		{"delivery always bills", "WHERE l.kind <> 'delivery'\n", "WHERE TRUE\n"},
		{"lines at 0 count as value", "o.subtotal > 0", "o.subtotal >= 0"},
		{"everything files as goods", "CASE l.kind WHEN 'goods' THEN 'B' ELSE 'J' END", "'B'"},
		{"catalog kind ignored", "ELSE COALESCE(pi.billed_kind, it.kind, 'goods') END", "ELSE 'goods' END"},
		{"only goods hold delivery back", "o.kind <> 'delivery'", "o.kind = 'goods'"},
		{"shipping is a product", "THEN 'delivery'\n", "THEN 'goods'\n"},
	}
	ctx, tx := testutil.BeginTx(t)
	for _, m := range mutants {
		t.Run(m.name, func(t *testing.T) {
			require.Equal(t, 1, strings.Count(body, m.from), "mutant site must be unique")
			sp, err := tx.Begin(ctx)
			require.NoError(t, err)
			defer func() { _ = sp.Rollback(ctx) }()
			_, err = sp.Exec(ctx, strings.Replace(body, m.from, m.to, 1))
			require.NoError(t, err)
			killed := false
			for _, o := range killerOrders {
				if checkOrder(t, sp, o) != nil {
					killed = true
					break
				}
			}
			assert.True(t, killed, "mutant survived")
		})
	}
	// The real rule passes the same orders.
	for _, o := range killerOrders {
		assert.NoError(t, checkOrder(t, tx, o))
	}
}
