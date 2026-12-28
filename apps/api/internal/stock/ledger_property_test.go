package stock_test

import (
	"context"
	"fmt"
	"math/big"
	"math/rand"
	"os"
	"reflect"
	"strconv"
	"testing"
	"testing/quick"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// ledgerOp is one write.
type ledgerOp struct {
	Kind  int   // opening, purchase, take, return, adjust
	Sen   int64 // qty in hundredths
	Price int64 // unit price in sen
}

// ledgerRun is 1-40 writes.
type ledgerRun struct{ Ops []ledgerOp }

func (ledgerRun) Generate(r *rand.Rand, _ int) reflect.Value {
	run := ledgerRun{Ops: make([]ledgerOp, 1+r.Intn(40))}
	for i := range run.Ops {
		run.Ops[i] = ledgerOp{Kind: r.Intn(5), Sen: 1 + r.Int63n(3000), Price: r.Int63n(5_000_000)}
		if r.Intn(4) == 0 {
			run.Ops[i].Sen = 100 * (1 + r.Int63n(10)) // whole units
		}
	}
	return reflect.ValueOf(run)
}

// rat parses an exact decimal.
func rat(s string) *big.Rat {
	r, _ := new(big.Rat).SetString(s)
	return r
}

// r2 rounds like Postgres.
func r2(x *big.Rat) *big.Rat {
	n := new(big.Rat).Mul(x, big.NewRat(100, 1))
	q, m := new(big.Int).QuoRem(n.Num(), n.Denom(), new(big.Int))
	if new(big.Int).Mul(new(big.Int).Abs(m), big.NewInt(2)).Cmp(n.Denom()) >= 0 {
		q.Add(q, big.NewInt(int64(n.Sign())))
	}
	return new(big.Rat).SetFrac(q, big.NewInt(100))
}

func mul(a, b *big.Rat) *big.Rat { return new(big.Rat).Mul(a, b) }
func quo(a, b *big.Rat) *big.Rat { return new(big.Rat).Quo(a, b) }
func add(a, b *big.Rat) *big.Rat { return new(big.Rat).Add(a, b) }
func sub(a, b *big.Rat) *big.Rat { return new(big.Rat).Sub(a, b) }

// ledgerOracle mirrors the ledger rules.
type ledgerOracle struct {
	qty, value, open, takenQty, takenCost *big.Rat
	moved                                 bool
}

// apply returns false when refused.
func (o *ledgerOracle) apply(op ledgerOp, counted *big.Rat) bool {
	q := big.NewRat(op.Sen, 100)
	p := big.NewRat(op.Price, 100)
	var dq, dv *big.Rat
	switch op.Kind {
	case 0:
		if o.moved {
			return false
		}
		dq, dv = q, r2(mul(q, p))
	case 1:
		dq, dv = q, r2(mul(q, p))
	case 2:
		if q.Cmp(o.open) > 0 || q.Cmp(o.qty) > 0 {
			return false
		}
		dq, dv = new(big.Rat).Neg(q), new(big.Rat).Neg(r2(quo(mul(o.value, q), o.qty)))
		o.open, o.takenQty, o.takenCost = sub(o.open, q), add(o.takenQty, q), sub(o.takenCost, dv)
	case 3:
		if q.Cmp(o.takenQty) > 0 {
			return false
		}
		dq, dv = q, r2(quo(mul(o.takenCost, q), o.takenQty))
		o.open, o.takenQty, o.takenCost = add(o.open, q), sub(o.takenQty, q), sub(o.takenCost, dv)
	default:
		dq = sub(counted, o.qty)
		switch {
		case dq.Sign() == 0:
			return false
		case dq.Sign() < 0:
			dv = new(big.Rat).Neg(r2(quo(mul(o.value, new(big.Rat).Neg(dq)), o.qty)))
		case o.qty.Sign() > 0:
			dv = r2(mul(dq, r2(quo(o.value, o.qty))))
		default:
			dv = r2(mul(dq, p))
		}
	}
	o.qty, o.value, o.moved = add(o.qty, dq), add(o.value, dv), true
	return true
}

// runLedger checks one run.
func runLedger(ctx context.Context, tx pgx.Tx, t *testing.T, run ledgerRun) error {
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = sp.Rollback(ctx) }()
	_, lines := testutil.AcceptedPO(t, ctx, sp, []testutil.POLine{{Name: "Ledger Acak", Qty: "60", Price: "1000", Cost: "500"}}, "")
	line := lines[0]
	var item int64
	if err := sp.QueryRow(ctx, `SELECT offered_item_id FROM purchase_order_items WHERE id = $1`, line).Scan(&item); err != nil {
		return err
	}
	o := &ledgerOracle{qty: new(big.Rat), value: new(big.Rat), open: big.NewRat(60, 1),
		takenQty: new(big.Rat), takenCost: new(big.Rat)}
	for i, op := range run.Ops {
		q := strconv.FormatFloat(float64(op.Sen)/100, 'f', 2, 64)
		p := strconv.FormatFloat(float64(op.Price)/100, 'f', 2, 64)
		// Count near the balance.
		counted := new(big.Rat).Add(o.qty, big.NewRat(op.Sen-1500, 100))
		if counted.Sign() < 0 {
			counted = new(big.Rat)
		}
		want := o.apply(op, counted)
		inner, err := sp.Begin(ctx)
		if err != nil {
			return err
		}
		switch op.Kind {
		case 0:
			_, err = inner.Exec(ctx, `SELECT fn_stock_opening($1, $2, $3::numeric, $4::numeric, NULL, 1)`, item, unit, q, p)
		case 1:
			pb := testutil.RecordPurchase(t, ctx, inner, "received", []testutil.PurchaseLine{{ItemID: item, Qty: q, Price: p}})
			_, err = inner.Exec(ctx, `SELECT fn_stock_post($1, $2, 'purchase', $3::numeric, line_total + shipping_share,
				CURRENT_DATE, id, NULL, NULL, NULL, 1) FROM purchase_lines WHERE purchase_id = $4`, item, unit, q, pb)
		case 2:
			_, err = inner.Exec(ctx, `SELECT fn_stock_take($1, $2::numeric, 1)`, line, q)
		case 3:
			_, err = inner.Exec(ctx, `SELECT fn_stock_return($1, $2::numeric, 1)`, line, q)
		default:
			_, err = inner.Exec(ctx, `SELECT fn_stock_adjust($1, $2, $3::numeric,
				COALESCE((SELECT SUM(qty) FROM stock_movements WHERE item_id = $1 AND unit_id = $2), 0),
				'Penyesuaian acak', $4::numeric, 1)`, item, unit, counted.FloatString(2), p)
		}
		if (err == nil) != want {
			_ = inner.Rollback(ctx)
			return fmt.Errorf("op %d %+v: oracle ok=%v, sql err=%v", i, op, want, err)
		}
		if err != nil {
			_ = inner.Rollback(ctx)
		} else if err := inner.Commit(ctx); err != nil {
			return err
		}
		var gotQty, gotValue string
		if err := sp.QueryRow(ctx, `SELECT COALESCE(SUM(qty), 0)::text, COALESCE(SUM(amount), 0)::text
			FROM stock_movements WHERE item_id = $1 AND unit_id = $2`, item, unit).Scan(&gotQty, &gotValue); err != nil {
			return err
		}
		switch {
		case rat(gotQty).Cmp(o.qty) != 0 || rat(gotValue).Cmp(o.value) != 0:
			return fmt.Errorf("op %d %+v: balance %s/%s, oracle %s/%s", i, op, gotQty, gotValue,
				o.qty.FloatString(2), o.value.FloatString(2))
		case o.qty.Sign() < 0 || o.value.Sign() < 0:
			return fmt.Errorf("op %d: negative balance %s/%s", i, gotQty, gotValue)
		case o.qty.Sign() == 0 && o.value.Sign() != 0:
			return fmt.Errorf("op %d: empty stock keeps value %s", i, gotValue)
		}
	}
	return nil
}

// Writes match the oracle.
func TestProperty_StockLedger(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	seed := int64(20261224)
	if s := os.Getenv("GNS_PROPERTY_SEED"); s != "" {
		seed, _ = strconv.ParseInt(s, 10, 64)
	}
	cfg := &quick.Config{MaxCount: 40, Rand: rand.New(rand.NewSource(seed))}
	err := quick.Check(func(run ledgerRun) bool {
		if err := runLedger(ctx, tx, t, run); err != nil {
			t.Logf("seed %d: %v", seed, err)
			return false
		}
		return true
	}, cfg)
	require.NoError(t, err)
}
