package profit_test

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"testing/quick"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// costOp is a random step.
type costOp struct{ Kind, A, B, C int }

// costScenario is POs plus steps.
type costScenario struct {
	Items int
	POs   [][]int // item index per line
	Ops   []costOp
}

// Generate builds a random scenario.
func (costScenario) Generate(r *rand.Rand, _ int) reflect.Value {
	s := costScenario{Items: 1 + r.Intn(3)}
	for range 1 + r.Intn(4) {
		lines := make([]int, 1+r.Intn(3))
		for i := range lines {
			lines[i] = r.Intn(s.Items)
		}
		s.POs = append(s.POs, lines)
	}
	for range 6 + r.Intn(20) {
		s.Ops = append(s.Ops, costOp{r.Intn(7), r.Intn(256), r.Intn(256), r.Intn(256)})
	}
	return reflect.ValueOf(s)
}

// refused tells a business refusal.
func refused(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && strings.HasPrefix(pg.Code, "P0")
}

// step runs a guarded call.
func step(ctx context.Context, tx pgx.Tx, dest *int64, sql string, args ...any) error {
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	var v any
	if err = sp.QueryRow(ctx, sql, args...).Scan(&v); errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	if err != nil {
		_ = sp.Rollback(ctx)
		if refused(err) {
			return nil
		}
		return fmt.Errorf("%s: %w", sql, err)
	}
	if id, ok := v.(int64); ok && dest != nil {
		*dest = id
	}
	return sp.Commit(ctx)
}

type costLine struct{ id, item int64 }

// runCosts plays and checks scenarios.
func runCosts(t *testing.T, ctx context.Context, tx pgx.Tx, s costScenario) error {
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = sp.Rollback(ctx) }()
	items := make([]int64, s.Items)
	for i := range items {
		if err := sp.QueryRow(ctx, `INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
			VALUES ('Konservasi Biaya', $1, 'goods', 1, 1) RETURNING id`, testutil.FixtureUnitID).Scan(&items[i]); err != nil {
			return err
		}
	}
	var pos []int64
	var lines []costLine
	for p, spec := range s.POs {
		po := make([]testutil.POLine, len(spec))
		for j := range spec {
			po[j] = testutil.POLine{Name: "Konservasi Baris", Qty: strconv.Itoa(4 + 3*p + j), Price: "20000", Cost: "9000"}
		}
		id, ids := testutil.AcceptedPO(t, ctx, sp, po, "")
		pos = append(pos, id)
		for j, line := range ids {
			item := items[spec[j]]
			if _, err := sp.Exec(ctx, `UPDATE purchase_order_items SET offered_item_id = $2 WHERE id = $1`, line, item); err != nil {
				return err
			}
			lines = append(lines, costLine{line, item})
		}
	}

	var purchases []int64
	for _, o := range s.Ops {
		var err error
		switch o.Kind {
		case 0: // a nota, maybe received
			if len(purchases) == 6 {
				continue
			}
			var purchase []string
			for k := range 1 + o.A%3 {
				item := items[(o.B+k)%len(items)]
				target := "null"
				var mine []int64
				for _, l := range lines {
					if l.item == item {
						mine = append(mine, l.id)
					}
				}
				if pick := (o.C + k) % (len(mine) + 1); pick < len(mine) {
					target = strconv.FormatInt(mine[pick], 10)
				}
				purchase = append(purchase, fmt.Sprintf(`{"itemId":%d,"unitId":%d,"qty":"%d","unitPrice":"%d","poItemId":%s}`,
					item, testutil.FixtureUnitID, 1+(o.A+7*k)%15, 1000+37*o.B, target))
			}
			var id int64
			err = step(ctx, sp, &id, `SELECT fn_purchase_save(NULL, NULL, 1, $1, CURRENT_DATE, NULL, $2, NULL, $3::jsonb, NULL)`,
				testutil.SeedVendorID, 100*o.C, "["+strings.Join(purchase, ",")+"]")
			if id == 0 {
				break
			}
			purchases = append(purchases, id)
			if _, err := sp.Exec(ctx, `UPDATE purchases SET receipt_object_key = 'uji.pdf' WHERE id = $1`, id); err != nil {
				return err
			}
			if o.A%2 == 0 {
				err = step(ctx, sp, nil, `SELECT fn_change_purchase_status(id, row_version, 'received', 1, NULL)
					FROM purchases WHERE id = $1`, id)
			}
		case 1: // receive an ordered nota
			if len(purchases) == 0 {
				continue
			}
			err = step(ctx, sp, nil, `SELECT fn_change_purchase_status(id, row_version, 'received', 1, NULL)
				FROM purchases WHERE id = $1 AND status = 'ordered'`, purchases[o.A%len(purchases)])
		case 2: // move part to stock
			err = step(ctx, sp, nil, `SELECT fn_purchase_move_to_stock(p.id, p.row_version, pl.id, LEAST(pl.po_qty, 1 + $2::int % 5), 1)
				FROM purchase_lines pl JOIN purchases p ON p.id = pl.purchase_id
				WHERE p.id = ANY($1) AND p.status = 'received' AND pl.po_qty > 0
				ORDER BY pl.id OFFSET $3::int % GREATEST((SELECT COUNT(*) FROM purchase_lines WHERE purchase_id = ANY($1))::int, 1) LIMIT 1`,
				purchases, o.B, o.A)
		case 3: // take from stock
			err = step(ctx, sp, nil, `SELECT fn_stock_take($1, 1 + $2::int % 6, 1)`, lines[o.A%len(lines)].id, o.B)
		case 4: // return to stock
			err = step(ctx, sp, nil, `SELECT fn_stock_return($1, 1 + $2::int % 4, 1)`, lines[o.A%len(lines)].id, o.B)
		case 5: // opening balance
			err = step(ctx, sp, nil, `SELECT fn_stock_opening($1, $2, 1 + $3::int % 10, 500 + 10 * $4::int, CURRENT_DATE, 1)`,
				items[o.A%len(items)], testutil.FixtureUnitID, o.B, o.C)
		case 6: // opname count
			err = step(ctx, sp, nil, `SELECT fn_stock_adjust($1, $2, GREATEST(c.qty + $3::int % 7 - 3, 0), c.qty, 'Penyesuaian uji', 700, 1)
				FROM (SELECT COALESCE((SELECT qty FROM v_stock_balances WHERE item_id = $1 AND unit_id = $2), 0) AS qty) c`,
				items[o.A%len(items)], testutil.FixtureUnitID, o.B)
		}
		if err != nil && !refused(err) {
			return fmt.Errorf("op %+v: %w", o, err)
		}
	}

	var in, out string
	var balanced bool
	if err := sp.QueryRow(ctx, `
		WITH landed AS (
		  SELECT COALESCE(SUM(pl.line_total + pl.shipping_share), 0) AS v
		  FROM purchase_lines pl JOIN purchases p ON p.id = pl.purchase_id AND p.status = 'received'
		  WHERE pl.item_id = ANY($1)),
		booked AS (
		  SELECT COALESCE(SUM(amount), 0) AS v FROM stock_movements
		  WHERE kind IN ('opening', 'adjust') AND item_id = ANY($1)),
		covered AS (
		  SELECT COALESCE(SUM(c.received_cost + c.taken_cost), 0) AS v
		  FROM unnest($2::bigint[]) po CROSS JOIN LATERAL fn_po_line_coverage(po) c),
		held AS (
		  SELECT COALESCE(SUM(value), 0) AS v FROM v_stock_balances WHERE item_id = ANY($1))
		SELECT (l.v + b.v)::text, (c.v + h.v)::text, l.v + b.v = c.v + h.v
		FROM landed l, booked b, covered c, held h`, items, pos).Scan(&in, &out, &balanced); err != nil {
		return err
	}
	if !balanced {
		return fmt.Errorf("value in %s, value out %s", in, out)
	}
	var over int
	if err := sp.QueryRow(ctx, `SELECT COUNT(*) FROM unnest($1::bigint[]) po CROSS JOIN LATERAL fn_po_line_coverage(po) c
		WHERE c.received_qty + c.taken_qty > c.qty`, pos).Scan(&over); err != nil {
		return err
	}
	if over > 0 {
		return fmt.Errorf("found %d lines covered above qty", over)
	}
	var wrong int
	if err := sp.QueryRow(ctx, `
		SELECT COUNT(*) FROM unnest($1::bigint[]) po CROSS JOIN LATERAL fn_po_profit(po) pp
		WHERE pp.is_actual IS DISTINCT FROM (
		  SELECT COALESCE(bool_and(c.open_qty = 0), TRUE)
		  FROM fn_po_line_coverage(po) c WHERE c.billed AND c.qty > 0)`, pos).Scan(&wrong); err != nil {
		return err
	}
	if wrong > 0 {
		return fmt.Errorf("found %d POs labelled against coverage", wrong)
	}
	return nil
}

// Value in equals value out.
func TestProperty_CostConservation(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	var ready bool
	require.NoError(t, tx.QueryRow(ctx,
		`SELECT to_regproc('fn_purchase_save') IS NOT NULL AND to_regproc('fn_stock_take') IS NOT NULL`).Scan(&ready))
	if !ready {
		t.Skip("needs L1 purchase writes and L2 stock writes: runs once both merge into feat/purchasing")
	}
	seed := int64(20261224)
	if s := os.Getenv("GNS_PROPERTY_SEED"); s != "" {
		seed, _ = strconv.ParseInt(s, 10, 64)
	}
	cfg := &quick.Config{MaxCount: 25, Rand: rand.New(rand.NewSource(seed))}
	err := quick.Check(func(s costScenario) bool {
		if err := runCosts(t, ctx, tx, s); err != nil {
			t.Logf("seed %d: %+v: %v", seed, s, err)
			return false
		}
		return true
	}, cfg)
	require.NoError(t, err)
}
