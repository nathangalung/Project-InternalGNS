package purchases_test

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// receive marks a nota received.
func receive(ctx context.Context, r *purchases.Repo, q pgx.Tx, id int64) error {
	v, err := versionOf(ctx, q, id)
	if err != nil {
		return err
	}
	return r.ChangeStatus(ctx, id, v, purchases.StatusInput{To: purchases.StatusReceived}, seedUser)
}

// want compares decimal strings.
func want(what, got, exp string) error {
	if !sameDec(got, exp) {
		return fmt.Errorf("%s is %s, want %s", what, got, exp)
	}
	return nil
}

// sellerALate replays the owner's example.
func sellerALate(t testing.TB, ctx context.Context, q pgx.Tx) error {
	f := newPO(t, ctx, q, testutil.POLine{Name: "Tali Uji", Qty: "50", Price: "15000", Cost: "10000"})
	r := repoOf(t, q)
	a, b := newVendor(t, ctx, q, "Toko A"), newVendor(t, ctx, q, "Toko B")

	pbA, err := r.Save(ctx, 0, 0, nota(a, "2026-12-01", "20000", line(f.items[0], "50", "10000", f.lines[0])), seedUser)
	if err != nil {
		return fmt.Errorf("save A: %w", err)
	}
	in := nota(b, "2026-12-03", "0", line(f.items[0], "50", "11000", f.lines[0]))
	in.Receive = true
	if _, err := r.Save(ctx, 0, 0, in, seedUser); err != nil {
		return fmt.Errorf("save and receive B: %w", err)
	}
	received, cost, open, err := coverage(ctx, q, f.po, f.lines[0])
	if err != nil {
		return err
	}
	if err := errors.Join(want("received", received, "50"), want("cost", cost, "550000"), want("open", open, "0")); err != nil {
		return err
	}
	var actual bool
	var profit string
	if err := q.QueryRow(ctx, `SELECT is_actual, profit::text FROM fn_po_profit($1)`, f.po).Scan(&actual, &profit); err != nil {
		return err
	}
	if !actual {
		return errors.New("PO is not Aktual after B")
	}
	if err := want("profit", profit, "200000"); err != nil {
		return err
	}

	if err := receive(ctx, r, q, pbA); err != nil {
		return fmt.Errorf("receive A: %w", err)
	}
	qtys, err := poQtys(ctx, q, pbA)
	if err != nil {
		return err
	}
	if err := want("A po_qty", qtys[0], "0"); err != nil {
		return err
	}
	stock, value, err := stockOf(ctx, q, f.items[0])
	if err != nil {
		return err
	}
	if err := errors.Join(want("stock", stock, "50"), want("stock value", value, "520000")); err != nil {
		return err
	}
	var avg string
	if err := q.QueryRow(ctx, `SELECT avg_cost::text FROM v_stock_balances WHERE item_id = $1`, f.items[0]).Scan(&avg); err != nil {
		return err
	}
	if err := want("average", avg, "10400"); err != nil {
		return err
	}

	// New orders take from stock.
	g := newPO(t, ctx, q, testutil.POLine{Name: "Tali Uji Lagi", Qty: "30", Price: "15000", Cost: "10000"})
	if _, err := q.Exec(ctx, `UPDATE purchase_order_items SET offered_item_id = $1 WHERE id = $2`, f.items[0], g.lines[0]); err != nil {
		return err
	}
	var take int64
	var taken string
	if err := q.QueryRow(ctx, `SELECT fn_stock_post($1, $2, 'take', -30, NULL, CURRENT_DATE, NULL, $3, $4, NULL, 1)`,
		f.items[0], testutil.FixtureUnitID, g.po, g.lines[0]).Scan(&take); err != nil {
		return err
	}
	if err := q.QueryRow(ctx, `SELECT (-amount)::text FROM stock_movements WHERE id = $1`, take).Scan(&taken); err != nil {
		return err
	}
	if err := want("take", taken, "312000"); err != nil {
		return err
	}
	if err := q.QueryRow(ctx, `SELECT is_actual FROM fn_po_profit($1)`, g.po).Scan(&actual); err != nil {
		return err
	}
	if !actual {
		return errors.New("stock take left the PO Estimasi")
	}
	return nil
}

// twoLinesOneNeed fills in order.
func twoLinesOneNeed(t testing.TB, ctx context.Context, q pgx.Tx) error {
	f := newPO(t, ctx, q, testutil.POLine{Name: "Baut Uji", Qty: "50", Price: "2000", Cost: "1000"})
	r := repoOf(t, q)
	in := nota(testutil.SeedVendorID, "2026-12-10", "0",
		line(f.items[0], "30", "1000", f.lines[0]), line(f.items[0], "30", "1000", f.lines[0]))
	in.Receive = true
	id, err := r.Save(ctx, 0, 0, in, seedUser)
	if err != nil {
		return err
	}
	qtys, err := poQtys(ctx, q, id)
	if err != nil {
		return err
	}
	stock, value, err := stockOf(ctx, q, f.items[0])
	if err != nil {
		return err
	}
	return errors.Join(want("first po_qty", qtys[0], "30"), want("second po_qty", qtys[1], "20"),
		want("stock", stock, "10"), want("stock value", value, "10000"))
}

// serviceSurplus must name the line.
func serviceSurplus(t testing.TB, ctx context.Context, q pgx.Tx) error {
	f := newPO(t, ctx, q, testutil.POLine{Name: "Jasa Las Uji", Kind: "service", Qty: "2", Price: "5000", Cost: "3000"})
	in := nota(testutil.SeedVendorID, "2026-12-10", "0", line(f.items[0], "3", "3000", f.lines[0]))
	in.Receive = true
	_, err := repoOf(t, q).Save(ctx, 0, 0, in, seedUser)
	var pg *pgconn.PgError
	if !errors.As(err, &pg) || pg.Code != "P0014" || pg.ColumnName != "lines[0].qty" ||
		!strings.Contains(pg.Message, "jasa tidak bisa masuk stok") {
		return fmt.Errorf("service surplus: %v", err)
	}
	return nil
}

// cancelValues cancels part-used notas.
func cancelValues(t testing.TB, ctx context.Context, q pgx.Tx) error {
	r := repoOf(t, q)
	for _, c := range []struct{ name, opening, price, used, qty, value string }{
		{"dearer nota", "1000", "200", "0", "10", "1000"},
		{"cheaper nota", "1000", "50", "0", "10", "1000"},
		// 3000 less 5 at 150.
		{"part used", "1000", "200", "5", "5", "250"},
		// 1800 left, 10 at 150.
		{"dearer than the balance", "1000", "200", "8", "2", "300"},
		// 3000 left, 10 at 200.
		{"exactly the balance", "1000", "300", "5", "5", "1000"},
		{"balance emptied", "1000", "50", "10", "0", "0"},
	} {
		item := newItem(t, ctx, q, "goods")
		testutil.PostStock(t, ctx, q, item, "opening", "10", &c.opening, nil, nil)
		in := nota(testutil.SeedVendorID, "2026-12-01", "0", line(item, "10", c.price, 0))
		in.Receive = true
		id, err := r.Save(ctx, 0, 0, in, seedUser)
		if err != nil {
			return err
		}
		if c.used != "0" {
			testutil.PostStock(t, ctx, q, item, "adjust", "-"+c.used, nil, nil, nil)
		}
		v, err := versionOf(ctx, q, id)
		if err != nil {
			return err
		}
		reason := "Nota salah"
		if err := r.ChangeStatus(ctx, id, v, purchases.StatusInput{To: purchases.StatusCancelled, Reason: &reason}, seedUser); err != nil {
			return err
		}
		qty, value, err := stockOf(ctx, q, item)
		if err != nil {
			return err
		}
		if err := errors.Join(want(c.name+" qty", qty, c.qty), want(c.name+" value", value, c.value)); err != nil {
			return err
		}
	}
	return nil
}

// inSavepoint isolates one scenario.
func inSavepoint(ctx context.Context, tx pgx.Tx, fn func(pgx.Tx) error) error {
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = sp.Rollback(ctx) }()
	return fn(sp)
}

func TestReceive_SurplusGoesToStock(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Cat Uji", Qty: "10", Price: "2000", Cost: "1000"})
	r := repoOf(t, tx)
	in := nota(testutil.SeedVendorID, "2026-12-10", "1500",
		line(f.items[0], "12", "1000", f.lines[0]), line(f.items[0], "3", "1000", 0))
	in.Receive = true
	id, err := r.Save(ctx, 0, 0, in, seedUser)
	require.NoError(t, err)

	qtys, err := poQtys(ctx, tx, id)
	require.NoError(t, err)
	assert.Equal(t, []string{"10.00", "0"}, qtys)
	// 1500 ongkir over 12000, 3000.
	stock, value, err := stockOf(ctx, tx, f.items[0])
	require.NoError(t, err)
	assert.True(t, sameDec(stock, "5"), stock)
	assert.True(t, sameDec(value, "5500"), value)
	_, cost, open, err := coverage(ctx, tx, f.po, f.lines[0])
	require.NoError(t, err)
	assert.True(t, sameDec(cost, "11000"), cost)
	assert.True(t, sameDec(open, "0"), open)
}

func TestRegression_SellerALateGoesToStock(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	require.NoError(t, sellerALate(t, ctx, tx))
}

func TestRegression_ReceiveTwoLinesOneNeed(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	require.NoError(t, twoLinesOneNeed(t, ctx, tx))
}

func TestReceive_ServiceSurplusRefused(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	require.NoError(t, serviceSurplus(t, ctx, tx))
}

// A cancel leaves no value behind.
func TestRegression_CancelTakesBackItsOwnValue(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	require.NoError(t, cancelValues(t, ctx, tx))
}

// Every status mutant fails.
func TestMutation_Receive(t *testing.T) {
	killed := func(ctx context.Context, sp pgx.Tx) bool {
		for _, s := range []func(testing.TB, context.Context, pgx.Tx) error{sellerALate, twoLinesOneNeed, serviceSurplus, cancelValues} {
			if inSavepoint(ctx, sp, func(q pgx.Tx) error { return s(t, ctx, q) }) != nil {
				return true
			}
		}
		return false
	}
	ctx, tx := testutil.BeginTx(t)
	testutil.KillMutants(t, ctx, tx, "fn_change_purchase_status.sql", []testutil.Mutant{
		{"no cap", "LEAST(v_orig[v_i], COALESCE(v_open, 0))", "v_orig[v_i]"},
		{"own lines not counted", "SET po_qty = 0 WHERE purchase_id", "SET po_qty = po_qty WHERE purchase_id"},
		{"surplus not posted", "IF v_stock > 0 THEN", "IF FALSE THEN"},
		{"service surplus allowed", "IF l.kind <> 'goods' THEN", "IF FALSE THEN"},
		{"cancel at the average", "-CASE WHEN v_have = l.qty THEN v_value WHEN l.amount < v_value THEN l.amount END", "NULL"},
		{"cancel leaves a residue", "WHEN v_have = l.qty THEN v_value", "WHEN FALSE THEN v_value"},
		{"cancel above the balance value", "WHEN l.amount < v_value THEN l.amount", "ELSE l.amount"},
		{"cancel leaves goods worth nothing", "l.amount < v_value", "l.amount <= v_value"},
	}, killed)
}
