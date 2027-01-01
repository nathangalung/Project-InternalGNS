package ledger_test

import (
	"context"
	"fmt"
	"math/rand"
	"os"
	"reflect"
	"strconv"
	"testing"
	"testing/quick"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/ledger"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const (
	payInvoice  = `SELECT fn_invoice_pay($1, $2, NULL, $3::date, $4::numeric, $5::numeric, $6, NULL, NULL, 1)`
	payPurchase = `SELECT fn_purchase_pay($1, $2, NULL, $3::date, $4, $5::numeric, NULL, 1)`
)

// invoiceState reads what a payment changes.
func invoiceState(t testing.TB, ctx context.Context, exec db.Executor, id int64) (status string, due string, paidOn *string) {
	t.Helper()
	require.NoError(t, exec.QueryRow(ctx, `
		SELECT status, (total - fn_invoice_settled_amount(id))::text, (paid_at AT TIME ZONE 'Asia/Jakarta')::date::text
		FROM invoices WHERE id = $1`, id).Scan(&status, &due, &paidOn))
	return status, due, paidOn
}

// Both instalments and PPh settle an invoice.
func TestInvoicePay_InstalmentsSettle(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	id := invoiceFixture(t, ctx, tx)
	v := version(t, ctx, tx, "invoices", id)
	_, err := tx.Exec(ctx, payInvoice, id, v, day(-1), "600000", "0", nil)
	require.NoError(t, err)
	status, due, paidOn := invoiceState(t, ctx, tx, id)
	assert.Equal(t, "sent", status, "a part leaves it open")
	assert.Equal(t, "510000.00", due)
	assert.Nil(t, paidOn)
	assert.Greater(t, version(t, ctx, tx, "invoices", id), v, "the version read is spent")

	// The later day is typed first.
	_, err = tx.Exec(ctx, payInvoice, id, version(t, ctx, tx, "invoices", id), day(-3), "490000", "20000", "BP-1")
	require.NoError(t, err)
	status, due, paidOn = invoiceState(t, ctx, tx, id)
	assert.Equal(t, "paid", status)
	assert.Equal(t, "0.00", due)
	require.NotNil(t, paidOn)
	assert.Equal(t, day(-1), *paidOn, "paid on the latest payment day")

	var rows, history int
	var cash string
	require.NoError(t, tx.QueryRow(ctx, `
		SELECT count(*), sum(amount)::text, (SELECT count(*) FROM cash_entry_history h
		  WHERE h.entry_id IN (SELECT id FROM cash_entries WHERE invoice_id = $1))
		FROM cash_entries WHERE invoice_id = $1 AND direction = 'in'`, id).Scan(&rows, &cash, &history))
	assert.Equal(t, 2, rows)
	assert.Equal(t, "1090000.00", cash, "withheld PPh never reaches kas")
	assert.Equal(t, 2, history)
}

// invoiceRefusals covers every rule once.
func invoiceRefusals(t testing.TB, ctx context.Context, tx pgx.Tx) map[string]string {
	id := invoiceFixture(t, ctx, tx)
	v := version(t, ctx, tx, "invoices", id)
	out := map[string]string{}
	try := func(name string, args ...any) {
		savepoint(t, ctx, tx, func(sp pgx.Tx) {
			_, err := sp.Exec(ctx, payInvoice, args...)
			out[name] = problem(err)
		})
	}
	try("fits exactly", id, v, day(0), "1110000", "0", nil)
	try("over by 1 sen", id, v, day(0), "1110000.01", "0", nil)
	try("pph tips it over", id, v, day(0), "1100000", "10000.01", nil)
	try("negative pph", id, v, day(0), "1000", "-1", nil)
	try("slip without pph", id, v, day(0), "1000", "0", "BP-1")
	try("amount 0", id, v, day(0), "0", "0", nil)
	try("pph alone", id, v, day(0), "0", "20000", "BP-1")
	try("negative with pph", id, v, day(0), "-1", "20000", nil)
	try("tomorrow", id, v, day(1), "1000", "0", nil)
	try("before the invoice", id, v, day(-41), "1000", "0", nil)
	try("on the invoice day", id, v, day(-40), "1000", "0", nil)
	try("stale", id, v+1, day(0), "1000", "0", nil)
	try("missing", int64(1)<<40, v, day(0), "1000", "0", nil)
	_, err := tx.Exec(ctx, `UPDATE invoices SET status = 'draft' WHERE id = $1`, id)
	require.NoError(t, err)
	try("draft", id, version(t, ctx, tx, "invoices", id), day(0), "1000", "0", nil)
	return out
}

var wantInvoiceRefusals = map[string]string{
	"fits exactly": "", "over by 1 sen": "P0014 amount", "pph tips it over": "P0014 amount",
	"negative pph": "P0014 pphAmount", "slip without pph": "P0014 pphAmount", "amount 0": "P0014 amount",
	"pph alone": "", "negative with pph": "P0014 amount",
	"tomorrow": "P0014 entryDate", "before the invoice": "P0014 entryDate", "on the invoice day": "",
	"stale": "P0010 ", "missing": "P0011 ", "draft": "P0012 ",
}

func TestInvoicePay_Refusals(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	assert.Equal(t, wantInvoiceRefusals, invoiceRefusals(t, ctx, tx))
}

// Deleting a payment reopens its invoice.
func TestCashDelete_ReopensInvoice(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	id := invoiceFixture(t, ctx, tx)
	_, err := tx.Exec(ctx, payInvoice, id, version(t, ctx, tx, "invoices", id), day(0), "1110000", "0", nil)
	require.NoError(t, err)
	var entry int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT id FROM cash_entries WHERE invoice_id = $1`, id).Scan(&entry))

	_, err = tx.Exec(ctx, `SELECT fn_cash_delete($1, 1)`, entry)
	require.NoError(t, err)
	status, due, paidOn := invoiceState(t, ctx, tx, id)
	assert.Equal(t, "sent", status)
	assert.Equal(t, "1110000.00", due)
	assert.Nil(t, paidOn)
	var note string
	require.NoError(t, tx.QueryRow(ctx, `SELECT note FROM invoice_status_history
		WHERE invoice_id = $1 ORDER BY id DESC LIMIT 1`, id).Scan(&note))
	assert.Equal(t, "Pembayaran Rp1.110.000 dihapus", note)
	var before string
	require.NoError(t, tx.QueryRow(ctx, `SELECT before->>'accountName' FROM cash_entry_history
		WHERE entry_id = $1 AND action = 'delete'`, entry).Scan(&before))
	assert.Equal(t, "Rekening Utama", before)
	_, err = tx.Exec(ctx, `SELECT fn_cash_delete($1, 1)`, entry)
	assert.Equal(t, "P0011 ", problem(err))
}

// Tandai Dibayar writes what is left.
func TestChangeStatus_PaidRecordsTheRest(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	id := invoiceFixture(t, ctx, tx)
	_, err := tx.Exec(ctx, payInvoice, id, version(t, ctx, tx, "invoices", id), day(-2), "110000", "0", nil)
	require.NoError(t, err)
	savepoint(t, ctx, tx, func(sp pgx.Tx) {
		_, err := sp.Exec(ctx, `SELECT fn_change_invoice_status($1, 'cancelled', 1, 'Salah klien', NULL)`, id)
		assert.Equal(t, "P0012 ", problem(err), "payments come off first")
	})
	_, err = tx.Exec(ctx, `SELECT fn_change_invoice_status($1, 'paid', 1, NULL, NULL)`, id)
	require.NoError(t, err)
	var last string
	require.NoError(t, tx.QueryRow(ctx, `SELECT amount::text FROM cash_entries
		WHERE invoice_id = $1 ORDER BY id DESC LIMIT 1`, id).Scan(&last))
	assert.Equal(t, "1000000.00", last)
	_, due, _ := invoiceState(t, ctx, tx, id)
	assert.Equal(t, "0.00", due)
}

// purchaseRefusals covers paying and refunds.
func purchaseRefusals(t testing.TB, ctx context.Context, tx pgx.Tx) map[string]string {
	id := purchaseFixture(t, ctx, tx, "ordered")
	_, err := tx.Exec(ctx, `UPDATE purchases SET shipping_cost = 20000, ppn_amount = 55000 WHERE id = $1`, id)
	require.NoError(t, err)
	out := map[string]string{}
	try := func(name string, id int64, ifMatch int32, on, direction, amount string) {
		savepoint(t, ctx, tx, func(sp pgx.Tx) {
			_, err := sp.Exec(ctx, payPurchase, id, ifMatch, on, direction, amount)
			out[name] = problem(err)
		})
	}
	v := func() int32 { return version(t, ctx, tx, "purchases", id) }
	try("whole purchase", id, v(), day(0), "out", "575000")
	try("over by 1 sen", id, v(), day(0), "out", "575000.01")
	try("refund with nothing paid", id, v(), day(0), "in", "0.01")
	try("tomorrow", id, v(), day(1), "out", "1000")
	try("year typo", id, v(), "1999-12-31", "out", "1000")
	try("stale", id, v()+1, day(0), "out", "1000")
	try("missing", 1<<40, 0, day(0), "out", "1000")
	_, err = tx.Exec(ctx, payPurchase, id, v(), day(0), "out", "200000")
	require.NoError(t, err)
	try("rest", id, v(), day(0), "out", "375000")
	try("over the rest", id, v(), day(0), "out", "375000.01")
	_, err = tx.Exec(ctx, `UPDATE purchases SET status = 'cancelled', cancel_reason = 'Uji' WHERE id = $1`, id)
	require.NoError(t, err)
	try("cancelled takes none", id, v(), day(0), "out", "1")
	try("cancelled gives back", id, v(), day(0), "in", "200000")
	try("cancelled over", id, v(), day(0), "in", "200000.01")
	undo := func(name, direction string) {
		savepoint(t, ctx, tx, func(sp pgx.Tx) {
			if _, err := sp.Exec(ctx, payPurchase, id, v(), day(0), "in", "50000"); err != nil {
				out[name] = problem(err)
				return
			}
			_, err := sp.Exec(ctx, `SELECT fn_cash_delete(id, 1) FROM cash_entries WHERE purchase_id = $1 AND direction = $2`, id, direction)
			out[name] = problem(err)
		})
	}
	undo("payment behind a refund", "out")
	undo("the refund itself", "in")
	return out
}

var wantPurchaseRefusals = map[string]string{
	"whole purchase": "", "over by 1 sen": "P0014 amount", "refund with nothing paid": "P0014 amount",
	"tomorrow": "P0014 entryDate", "year typo": "P0014 entryDate", "stale": "P0010 ", "missing": "P0011 ",
	"rest": "", "over the rest": "P0014 amount", "cancelled takes none": "P0014 amount",
	"cancelled gives back": "", "cancelled over": "P0014 amount",
	"payment behind a refund": "P0013 ", "the refund itself": "",
}

func TestPurchasePay_Refusals(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	assert.Equal(t, wantPurchaseRefusals, purchaseRefusals(t, ctx, tx))
}

// paymentStays tells a lone payment refused its delete.
func paymentStays(t testing.TB, ctx context.Context, tx pgx.Tx) bool {
	id := purchaseFixture(t, ctx, tx, "ordered")
	_, err := tx.Exec(ctx, payPurchase, id, version(t, ctx, tx, "purchases", id), day(0), "out", "1000")
	require.NoError(t, err)
	savepoint(t, ctx, tx, func(sp pgx.Tx) {
		_, err = sp.Exec(ctx, `SELECT fn_cash_delete(id, 1) FROM cash_entries WHERE purchase_id = $1`, id)
	})
	return err != nil
}

var wantPpnLimit = map[string]string{"60003.00": "", "60003.01": "P0014 ppnAmount"}

// ppnLimit tries 12% of goods and ongkir.
func ppnLimit(t testing.TB, ctx context.Context, tx pgx.Tx) map[string]string {
	id := purchaseFixture(t, ctx, tx, "ordered")
	_, err := tx.Exec(ctx, `UPDATE purchases SET shipping_cost = 500020 -
		(SELECT SUM(line_total) FROM purchase_lines WHERE purchase_id = $1) WHERE id = $1`, id)
	require.NoError(t, err)
	out := map[string]string{}
	for ppn := range wantPpnLimit {
		savepoint(t, ctx, tx, func(sp pgx.Tx) {
			_, err := sp.Exec(ctx, `SELECT fn_purchase_set_tax($1, $2, $3::numeric, NULL, NULL, 1)`,
				id, version(t, ctx, sp, "purchases", id), ppn)
			out[ppn] = problem(err)
		})
	}
	return out
}

func TestPurchaseTax_AtMost12Percent(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	assert.Equal(t, wantPpnLimit, ppnLimit(t, ctx, tx))
}

// PPN on a nota never raises its cost.
func TestPurchaseTax_StaysOutOfCost(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	id := purchaseFixture(t, ctx, tx, "received")
	cost := func() string {
		var c string
		require.NoError(t, tx.QueryRow(ctx, `SELECT SUM(line_total + shipping_share)::text
			FROM purchase_lines WHERE purchase_id = $1`, id).Scan(&c))
		return c
	}
	before := cost()
	set := func(ppn string, no, on any) string {
		var got string
		savepoint(t, ctx, tx, func(sp pgx.Tx) {
			_, err := sp.Exec(ctx, `SELECT fn_purchase_set_tax($1, $2, $3::numeric, $4, $5::date, 1)`,
				id, version(t, ctx, sp, "purchases", id), ppn, no, on)
			got = problem(err)
		})
		return got
	}
	assert.Equal(t, map[string]string{
		"ppn without tax invoice": "", "negative": "P0014 ppnAmount", "number only": "P0014 taxInvoiceNo",
		"date only": "P0014 taxInvoiceNo", "tax invoice without ppn": "P0014 ppnAmount",
		"tomorrow": "P0014 taxInvoiceDate", "year typo": "P0014 taxInvoiceDate",
	}, map[string]string{
		"ppn without tax invoice": set("55000", nil, nil), "negative": set("-1", nil, nil),
		"number only": set("55000", "010", nil), "date only": set("55000", nil, day(0)),
		"tax invoice without ppn": set("0", "010", day(0)),
		"tomorrow":                set("55000", "010", day(1)), "year typo": set("55000", "010", "1999-12-31"),
	})
	_, err := tx.Exec(ctx, `SELECT fn_purchase_set_tax($1, $2, 55000, ' 010.1 ', $3::date, 1)`,
		id, version(t, ctx, tx, "purchases", id), day(0))
	require.NoError(t, err)
	assert.Equal(t, before, cost())
	var due, no string
	require.NoError(t, tx.QueryRow(ctx, `SELECT due::text, tax_invoice_no FROM v_payables WHERE purchase_id = $1`, id).Scan(&due, &no))
	assert.Equal(t, "555000.00", due)
	assert.Equal(t, "010.1", no)
	_, err = tx.Exec(ctx, `UPDATE purchases SET status = 'cancelled', cancel_reason = 'Uji', received_at = NULL WHERE id = $1`, id)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `SELECT fn_purchase_set_tax($1, $2, 0, NULL, NULL, 1)`, id, version(t, ctx, tx, "purchases", id))
	assert.Equal(t, "P0013 ", problem(err))
}

// Each broken payment rule is caught.
func TestMutation_PaymentRules(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	testutil.KillMutants(t, ctx, tx, "fn_invoice_pay.sql", []testutil.Mutant{
		{"ignores pph in the limit", "IF p_amount + COALESCE(p_pph, 0) > v_due THEN", "IF p_amount > v_due THEN"},
		{"refuses the exact rest", "COALESCE(p_pph, 0) > v_due", "COALESCE(p_pph, 0) >= v_due"},
		{"pays a draft", "NOT IN ('sent', 'overdue')", "NOT IN ('sent', 'overdue', 'draft')"},
		{"refuses the invoice day", "p_date < v_inv.invoice_date", "p_date <= v_inv.invoice_date"},
		{"skips the version", "v_inv.row_version <> p_if_match", "FALSE"},
	}, func(ctx context.Context, sp pgx.Tx) bool {
		return !reflect.DeepEqual(wantInvoiceRefusals, invoiceRefusals(t, ctx, sp))
	})
	caught := func(ctx context.Context, sp pgx.Tx) bool {
		return !reflect.DeepEqual(wantPurchaseRefusals, purchaseRefusals(t, ctx, sp))
	}
	testutil.KillMutants(t, ctx, tx, "fn_purchase_pay.sql", []testutil.Mutant{
		{"overpays", "p_amount > v_due", "FALSE"},
		{"refunds freely", "p_amount > -v_due", "FALSE"},
	}, caught)
	testutil.KillMutants(t, ctx, tx, "fn_cash_delete.sql", []testutil.Mutant{
		{"strands a refund", "paid < 0", "FALSE"},
		{"keeps every payment", "paid < 0", "paid <= 0"},
	}, func(ctx context.Context, sp pgx.Tx) bool {
		return caught(ctx, sp) || paymentStays(t, ctx, sp)
	})
	testutil.KillMutants(t, ctx, tx, "fn_purchase_ppn_check.sql", []testutil.Mutant{
		{"takes any ppn", "v_ppn > v_max", "FALSE"},
		{"refuses 12%", "v_ppn > v_max", "v_ppn >= v_max"},
		{"leaves shipping out", "p.shipping_cost + ", ""},
		{"rounds down", "CEIL(", "FLOOR("},
	}, func(ctx context.Context, sp pgx.Tx) bool {
		return !reflect.DeepEqual(wantPpnLimit, ppnLimit(t, ctx, sp))
	})
	testutil.KillMutants(t, ctx, tx, "fn_purchase_balance.sql", []testutil.Mutant{
		{"leaves ppn out", "p.shipping_cost + p.ppn_amount", "p.shipping_cost"},
		{"a cancelled purchase is owed", "WHEN t.status = 'cancelled' THEN 0", "WHEN FALSE THEN 0"},
		{"a refund adds", "ELSE -amount END", "ELSE amount END"},
	}, func(ctx context.Context, sp pgx.Tx) bool {
		if caught(ctx, sp) {
			return true
		}
		id := purchaseFixture(t, ctx, sp, "cancelled")
		for _, d := range []string{"out", "in"} {
			_, err := sp.Exec(ctx, `INSERT INTO cash_entries (entry_date, direction, category, amount, description,
				account_id, purchase_id, created_by, updated_by)
				SELECT CURRENT_DATE, $2, 'Uji', 1000, 'Uji', min(id), $1, 1, 1 FROM bank_accounts`, id, d)
			require.NoError(t, err)
		}
		var due string
		require.NoError(t, sp.QueryRow(ctx, `SELECT due::text FROM fn_purchase_balance($1)`, id).Scan(&due))
		return due != "0.00"
	})
	testutil.KillMutants(t, ctx, tx, "fn_payment_check.sql", []testutil.Mutant{
		{"takes tomorrow", "p_date > CURRENT_DATE", "FALSE"},
		{"takes 1999", "p_date < DATE '2000-01-01'", "FALSE"},
	}, caught)
	testutil.KillMutants(t, ctx, tx, "fn_payment_check.sql", []testutil.Mutant{
		{"refuses pph alone", "p_amount + COALESCE(p_pph, 0) <= 0", "p_amount <= 0"},
		{"takes nothing", "p_amount + COALESCE(p_pph, 0) <= 0", "FALSE"},
	}, func(ctx context.Context, sp pgx.Tx) bool {
		return !reflect.DeepEqual(wantInvoiceRefusals, invoiceRefusals(t, ctx, sp))
	})
}

// payOp is an attempt in sen.
type payOp struct {
	Amount, Pph int64
	Undo        bool
}

type payRun struct{ Ops []payOp }

func (payRun) Generate(r *rand.Rand, _ int) reflect.Value {
	run := payRun{Ops: make([]payOp, 1+r.Intn(12))}
	for i := range run.Ops {
		run.Ops[i] = payOp{Amount: 1 + r.Int63n(60_000_000), Pph: r.Int63n(3) * r.Int63n(3_000_000), Undo: r.Intn(4) == 0}
	}
	return reflect.ValueOf(run)
}

func sen(n int64) string { return fmt.Sprintf("%d.%02d", n/100, n%100) }

// Kas, sisa and status always agree.
func TestProperty_InvoicePaymentsConserve(t *testing.T) {
	seed := int64(20261230)
	if s := os.Getenv("GNS_PROPERTY_SEED"); s != "" {
		seed, _ = strconv.ParseInt(s, 10, 64)
	}
	ctx, tx := testutil.BeginTx(t)
	const total = int64(111_000_000)
	check := func(run payRun) bool {
		ok := true
		savepoint(t, ctx, tx, func(sp pgx.Tx) {
			id := invoiceFixture(t, ctx, sp)
			left := total
			type paid struct{ entry, sum int64 }
			var stack []paid
			for _, op := range run.Ops {
				if op.Undo && len(stack) > 0 {
					last := stack[len(stack)-1]
					stack = stack[:len(stack)-1]
					_, err := sp.Exec(ctx, `SELECT fn_cash_delete($1, 1)`, last.entry)
					require.NoError(t, err)
					left += last.sum
				} else {
					sum := op.Amount + op.Pph
					var entry int64
					var err error
					inner, berr := sp.Begin(ctx)
					require.NoError(t, berr)
					err = inner.QueryRow(ctx, payInvoice, id, version(t, ctx, sp, "invoices", id), day(0),
						sen(op.Amount), sen(op.Pph), nil).Scan(&entry)
					if (err == nil) != (left > 0 && sum <= left) {
						t.Logf("pay %d of %d: %v", sum, left, err)
						ok = false
					}
					if err != nil {
						require.NoError(t, inner.Rollback(ctx))
						continue
					}
					require.NoError(t, inner.Commit(ctx))
					left -= sum
					stack = append(stack, paid{entry, sum})
				}
				status, due, _ := invoiceState(t, ctx, sp, id)
				if due != sen(left) || (status == "paid") != (left == 0) {
					t.Logf("status %s due %s, want %s", status, due, sen(left))
					ok = false
				}
			}
		})
		return ok
	}
	require.NoError(t, quick.Check(check, &quick.Config{MaxCount: 40, Rand: rand.New(rand.NewSource(seed))}))
}

// Stale writes name themselves.
func TestRepo_StaleVersion(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := ledger.NewRepo(tx, testutil.Store(t))
	id := invoiceFixture(t, ctx, tx)
	err := repo.PayInvoice(ctx, id, 99, ledger.InvoicePaymentInput{EntryDate: day(0), Amount: "1", PphAmount: "0"}, seedUser)
	assert.ErrorIs(t, err, ledger.ErrVersionMismatch)
}
