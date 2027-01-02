package ledger_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/xuri/excelize/v2"

	"github.com/nathangalung/internalgns/apps/api/internal/ledger"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

func p[T any](v T) *T { return &v }

// Accounts keep names, balances and 1 active.
func TestHandler_Accounts(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.Finance, nil)
	var got []ledger.Account
	input := func(name, opening string, active bool) ledger.AccountInput {
		return ledger.AccountInput{Name: name, OpeningBalance: opening, OpeningDate: day(-5), IsActive: active}
	}
	code, _ := call(t, srv, http.MethodPost, "/bank-accounts", input(" Bank Uji ", "1000000", true), nil, &got)
	require.Equal(t, http.StatusCreated, code)
	bank := got[len(got)-1]
	assert.Equal(t, "Bank Uji", bank.Name)

	// Only entries from the opening day count.
	for _, e := range [][3]string{{day(-6), "in", "7"}, {day(-5), "in", "500"}, {day(0), "out", "200"}} {
		_, err := tx.Exec(ctx, `SELECT fn_cash_record($1, $2::date, $3, 'Uji', $4::numeric, 'Uji', NULL, NULL, 0, NULL, NULL, 1)`,
			bank.ID, e[0], e[1], e[2])
		require.NoError(t, err)
	}
	require.Equal(t, http.StatusOK, first(call(t, srv, http.MethodGet, "/bank-accounts", nil, nil, &got)))
	assert.Equal(t, "1000300.00", *got[len(got)-1].Balance)

	_, prob := call(t, srv, http.MethodPost, "/bank-accounts", input("BANK UJI", "0", true), nil, nil)
	assert.Equal(t, map[string]string{"name": "Nama rekening ini sudah dipakai."}, prob.Fields)
	path := fmt.Sprintf("/bank-accounts/%d", bank.ID)
	assert.Equal(t, http.StatusConflict, first(call(t, srv, http.MethodPut, path, input("Lain", "0", true), p(int32(9)), nil)))
	assert.Equal(t, http.StatusNotFound,
		first(call(t, srv, http.MethodPut, "/bank-accounts/999999999", input("Lain", "0", true), p(int32(0)), nil)))
	_, err := tx.Exec(ctx, `UPDATE bank_accounts SET is_active = FALSE WHERE id <> $1`, bank.ID)
	require.NoError(t, err)
	_, prob = call(t, srv, http.MethodPut, path, input("Lain", "-5", false), &bank.RowVersion, nil)
	assert.Equal(t, map[string]string{"isActive": "Minimal 1 rekening harus tetap aktif."}, prob.Fields)
	require.Equal(t, http.StatusOK, first(call(t, srv, http.MethodPut, path, input("Lain", "-5", true), &bank.RowVersion, &got)))
	assert.Equal(t, "Lain", got[0].Name, "active first")

	staff := server(t, tx, roles.FinanceInput, nil)
	got = nil
	require.Equal(t, http.StatusOK, first(call(t, staff, http.MethodGet, "/bank-accounts", nil, nil, &got)))
	for _, a := range got {
		assert.Nil(t, a.Balance)
		assert.Nil(t, a.OpeningBalance)
	}
}

func first[A, B any](a A, _ B) A { return a }

// Piutang lists, ages and takes payments.
func TestHandler_Receivables(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	id := invoiceFixture(t, ctx, tx)
	var no string
	require.NoError(t, tx.QueryRow(ctx, `SELECT invoice_no FROM invoices WHERE id = $1`, id).Scan(&no))
	srv := server(t, tx, roles.FinanceInput, proofStore{stored: true})
	var before, after ledger.Aging
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/receivables/summary", nil, nil, &before)))
	assert.Equal(t, before.Total, sumText(t, before.Current, before.Late1To30, before.Late31To60, before.LateOver60))

	list := func(query string) []ledger.Receivable {
		var rows []ledger.Receivable
		require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/receivables?q="+no+query, nil, nil, &rows)))
		return rows
	}
	rows := list("&late=1&state=unpaid&sortBy=amount")
	require.Len(t, rows, 1)
	assert.Equal(t, int32(10), rows[0].DaysLate)
	assert.Equal(t, "1110000.00", rows[0].Due)
	assert.Empty(t, list("&state=partial"))

	path := fmt.Sprintf("/receivables/%d/payments", id)
	in := ledger.InvoicePaymentInput{EntryDate: day(0), Amount: "110000", PphAmount: "20000", PphDocNo: p("BP-9")}
	_, prob := call(t, srv, http.MethodPost, path, in, &rows[0].RowVersion, nil)
	assert.Equal(t, map[string]string{"paymentProofKey": "Lampirkan bukti pembayaran untuk mencatat pembayaran invoice."}, prob.Fields)
	in.PaymentProofKey = p(fmt.Sprintf("invoices/%d/payment/1700000000-bukti.pdf", id))
	require.Equal(t, http.StatusNoContent, first(call(t, srv, http.MethodPost, path, in, &rows[0].RowVersion, nil)))
	assert.Equal(t, http.StatusConflict, first(call(t, srv, http.MethodPost, path, in, &rows[0].RowVersion, nil)))
	rows = list("&state=partial")
	require.Len(t, rows, 1)
	assert.Equal(t, "130000.00", rows[0].Paid)
	var pays []ledger.Payment
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, path, nil, nil, &pays)))
	require.Len(t, pays, 1)
	assert.True(t, pays[0].HasProof)
	assert.Equal(t, "20000.00", pays[0].PphAmount)
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/receivables/summary", nil, nil, &after)))
	assert.Equal(t, before.Total, sumText(t, after.Total, "130000"))
	assert.Equal(t, 404, first(call(t, srv, http.MethodGet, "/receivables/999999999/payments", nil, nil, nil)))
}

// sumText adds decimals exactly.
func sumText(t testing.TB, parts ...string) string {
	t.Helper()
	var sum decimal.Decimal
	for _, p := range parts {
		d, err := decimal.NewFromString(p)
		require.NoError(t, err)
		sum = sum.Add(d)
	}
	return sum.StringFixed(2)
}

// Hutang lists, pays and files the faktur.
func TestHandler_Payables(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	id := purchaseFixture(t, ctx, tx, "received")
	_, err := tx.Exec(ctx, `UPDATE purchases SET purchase_date = $2::date, receipt_no = 'NOTA-UJI-HUTANG' WHERE id = $1`, id, day(-75))
	require.NoError(t, err)
	srv := server(t, tx, roles.Finance, nil)
	read := func() ledger.Payable {
		var rows []ledger.Payable
		require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/payables?q=nota-uji-hutang", nil, nil, &rows)))
		require.Len(t, rows, 1)
		return rows[0]
	}
	row := read()
	assert.Equal(t, day(-45), row.DueDate)
	assert.Equal(t, int32(45), row.DaysLate)
	assert.Equal(t, "Diterima", row.StatusLabel)
	assert.Equal(t, ledger.StateUnpaid, row.State)

	path := fmt.Sprintf("/payables/%d", id)
	tax := ledger.PurchaseTaxInput{PpnAmount: "55000", TaxInvoiceNo: p("010"), TaxInvoiceDate: p(day(-70))}
	require.Equal(t, 204, first(call(t, srv, http.MethodPut, path+"/tax", tax, &row.RowVersion, nil)))
	row = read()
	assert.Equal(t, "555000.00", row.Total)
	pay := ledger.PurchasePaymentInput{EntryDate: day(0), Direction: "out", Amount: "555000", Note: p("Lunas")}
	require.Equal(t, 204, first(call(t, srv, http.MethodPost, path+"/payments", pay, &row.RowVersion, nil)))
	row = read()
	assert.Equal(t, ledger.StatePaid, row.State)
	assert.Zero(t, row.DaysLate)

	// A smaller PPN leaves the vendor owing.
	tax.PpnAmount = "50000"
	require.Equal(t, 204, first(call(t, srv, http.MethodPut, path+"/tax", tax, &row.RowVersion, nil)))
	row = read()
	assert.Equal(t, ledger.StateOverpaid, row.State)
	assert.Equal(t, "-5000.00", row.Due)
	var aging ledger.Aging
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/payables/summary", nil, nil, &aging)))
	assert.NotEqual(t, "0", aging.Overpaid)
	var pays []ledger.Payment
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, path+"/payments", nil, nil, &pays)))
	require.Len(t, pays, 1)
	assert.Equal(t, "Lunas", pays[0].Description)
	assert.Equal(t, 404, first(call(t, srv, http.MethodGet, "/payables/999999999/payments", nil, nil, nil)))
}

// The recap pairs every kind with its total.
func TestHandler_TaxRecap(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.Finance, nil)
	from, to := day(-40), day(0)
	query := "?dateFrom=" + from + "&dateTo=" + to
	var before, got ledger.TaxRecap
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/tax-recap"+query, nil, nil, &before)))
	inv := invoiceFixture(t, ctx, tx)
	_, err := tx.Exec(ctx, payInvoice, inv, version(t, ctx, tx, "invoices", inv), day(0), "1000", "20000", nil)
	require.NoError(t, err)
	purchase := purchaseFixture(t, ctx, tx, "received")
	_, err = tx.Exec(ctx, `UPDATE purchases SET ppn_amount = 55000 WHERE id = $1`, purchase)
	require.NoError(t, err)
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/tax-recap"+query, nil, nil, &got)))
	assert.Equal(t, before.MissingTaxInvoices+1, got.MissingTaxInvoices)
	assert.Equal(t, before.MissingWithholdingSlips+1, got.MissingWithholdingSlips)
	assert.Equal(t, before.InputVat, got.InputVat, "no faktur, no credit")
	_, err = tx.Exec(ctx, `UPDATE purchases SET tax_invoice_no = '010', tax_invoice_date = CURRENT_DATE WHERE id = $1`, purchase)
	require.NoError(t, err)

	require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/tax-recap"+query, nil, nil, &got)))
	assert.Equal(t, sumText(t, before.OutputVat, "110000"), got.OutputVat)
	assert.Equal(t, sumText(t, before.InputVat, "55000"), got.InputVat)
	assert.Equal(t, sumText(t, before.Withheld, "20000"), got.Withheld)
	assert.Equal(t, sumText(t, before.NetVat, "55000"), sumText(t, got.NetVat, "0"))
	sums := map[ledger.TaxKind][]string{}
	for _, d := range got.Documents {
		sums[d.Kind] = append(sums[d.Kind], d.Amount)
	}
	assert.Equal(t, sumText(t, got.OutputVat, "0"), sumText(t, sums[ledger.TaxKindOutput]...))
	assert.Equal(t, sumText(t, got.InputVat, "0"), sumText(t, sums[ledger.TaxKindInput]...))
	assert.Equal(t, sumText(t, got.Withheld, "0"), sumText(t, sums[ledger.TaxKindWithheld]...))

	res := testutil.DoJSON(t, srv, http.MethodGet, "/tax-recap/export.xlsx"+query, nil, nil)
	defer func() { _ = res.Body.Close() }()
	assert.Equal(t, `attachment; filename="tax-recap-`+from+`-`+to+`.xlsx"`, res.Header.Get("Content-Disposition"))
	var buf bytes.Buffer
	_, err = buf.ReadFrom(res.Body)
	require.NoError(t, err)
	f, err := excelize.OpenReader(&buf)
	require.NoError(t, err)
	cells, err := f.GetRows("Rekap Pajak")
	require.NoError(t, err)
	assert.Len(t, cells, len(got.Documents)+1)
	// No dates is this month.
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/tax-recap", nil, nil, &got)))
}

// Bad input answers per field.
func TestHandler_FieldErrors(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.Superadmin, proofStore{err: errors.New("down")})
	long := strings.Repeat("a", 501)
	v := p(int32(0))
	for _, c := range []struct {
		name, method, path string
		body               any
		want               []string
	}{
		{"account", http.MethodPost, "/bank-accounts",
			ledger.AccountInput{AccountNo: &long, OpeningBalance: "x", OpeningDate: "x"},
			[]string{"name", "accountNo", "openingBalance", "openingDate"}},
		{"account name", http.MethodPut, "/bank-accounts/1",
			ledger.AccountInput{Name: long, OpeningDate: "0002-01-01"}, []string{"name", "openingDate"}},
		{"account first day", http.MethodPut, "/bank-accounts/1",
			ledger.AccountInput{OpeningDate: "2000-01-01"}, []string{"name"}},
		{"invoice payment", http.MethodPost, "/receivables/1/payments",
			ledger.InvoicePaymentInput{EntryDate: "x", Amount: "0", PphAmount: "-1", PphDocNo: &long, Note: &long},
			[]string{"entryDate", "amount", "pphAmount", "pphDocNo", "note"}},
		{"no amount at all", http.MethodPost, "/receivables/1/payments",
			ledger.InvoicePaymentInput{EntryDate: day(0), Amount: "0"}, []string{"amount"}},
		{"bad amount beside pph", http.MethodPost, "/receivables/1/payments",
			ledger.InvoicePaymentInput{EntryDate: day(0), Amount: "x", PphAmount: "5"}, []string{"amount"}},
		{"slip", http.MethodPut, "/receivables/1/payments/1/withholding-slip",
			ledger.WithholdingSlipInput{PphDocNo: &long}, []string{"pphDocNo"}},
		{"foreign proof", http.MethodPost, "/receivables/1/payments",
			ledger.InvoicePaymentInput{EntryDate: day(0), Amount: "1", PaymentProofKey: p("invoices/2/payment/a.pdf")},
			[]string{"paymentProofKey"}},
		{"vendor payment", http.MethodPost, "/payables/1/payments",
			ledger.PurchasePaymentInput{EntryDate: "", Direction: "x", Amount: "1.234", Note: &long},
			[]string{"entryDate", "direction", "amount", "note"}},
		{"tax invoice", http.MethodPut, "/payables/1/tax",
			ledger.PurchaseTaxInput{PpnAmount: "x", TaxInvoiceNo: &long, TaxInvoiceDate: p("x")},
			[]string{"ppnAmount", "taxInvoiceNo", "taxInvoiceDate"}},
		{"return note", http.MethodPut, "/payables/1/returns/1/note",
			ledger.ReturnNoteInput{PpnAmount: "x", NoteNo: &long, NoteDate: p("x")},
			[]string{"ppnAmount", "noteNo", "noteDate"}},
	} {
		t.Run(c.name, func(t *testing.T) {
			code, prob := call(t, srv, c.method, c.path, c.body, v, nil)
			assert.Equal(t, http.StatusUnprocessableEntity, code)
			keys := make([]string, 0, len(prob.Fields))
			for k := range prob.Fields {
				keys = append(keys, k)
			}
			assert.ElementsMatch(t, c.want, keys)
		})
	}
}

// Writes need an id, a version and JSON.
func TestHandler_MalformedRequests(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.Superadmin, nil)
	for _, r := range [][2]string{
		{http.MethodPut, "/bank-accounts/%s"}, {http.MethodPost, "/receivables/%s/payments"},
		{http.MethodPost, "/payables/%s/payments"}, {http.MethodPut, "/payables/%s/tax"},
		{http.MethodPut, "/payables/%s/returns/1/note"}, {http.MethodPut, "/payables/1/returns/%s/note"},
		{http.MethodPut, "/receivables/1/payments/%s/withholding-slip"}, {http.MethodPut, "/receivables/%s/payments/1/withholding-slip"},
	} {
		assert.Equal(t, 400, first(call(t, srv, r[0], fmt.Sprintf(r[1], "x"), nil, nil, nil)), r[1])
		assert.Equal(t, 400, first(call(t, srv, r[0], fmt.Sprintf(r[1], "1"), map[string]any{}, nil, nil)), r[1])
		assert.Equal(t, 400, first(call(t, srv, r[0], fmt.Sprintf(r[1], "1"), "bukan objek", p(int32(0)), nil)), r[1])
	}
	assert.Equal(t, 400, first(call(t, srv, http.MethodPost, "/bank-accounts", "bukan objek", nil, nil)))
	assert.Equal(t, 400, first(call(t, srv, http.MethodGet, "/receivables/x/payments", nil, nil, nil)))
}

// Every route answers 500 when down.
func TestHandler_DatabaseDown(t *testing.T) {
	srv := testutil.FaultyServer(t, seedUser, mount)
	v := p(int32(0))
	for _, c := range []struct {
		method, path string
		body         any
	}{
		{http.MethodGet, "/bank-accounts", nil},
		{http.MethodPost, "/bank-accounts", ledger.AccountInput{Name: "Uji", OpeningDate: day(0)}},
		{http.MethodPut, "/bank-accounts/1", ledger.AccountInput{Name: "Uji", OpeningDate: day(0)}},
		{http.MethodGet, "/receivables", nil},
		{http.MethodGet, "/receivables/summary", nil},
		{http.MethodGet, "/receivables/1/payments", nil},
		{http.MethodPost, "/receivables/1/payments", ledger.InvoicePaymentInput{EntryDate: day(0), Amount: "1"}},
		{http.MethodPut, "/receivables/1/payments/1/withholding-slip", ledger.WithholdingSlipInput{}},
		{http.MethodGet, "/payables", nil},
		{http.MethodGet, "/payables/summary", nil},
		{http.MethodGet, "/payables/1/payments", nil},
		{http.MethodPost, "/payables/1/payments", ledger.PurchasePaymentInput{EntryDate: day(0), Direction: "out", Amount: "1"}},
		{http.MethodPut, "/payables/1/tax", ledger.PurchaseTaxInput{}},
		{http.MethodGet, "/payables/1/returns", nil},
		{http.MethodPut, "/payables/1/returns/1/note", ledger.ReturnNoteInput{}},
		{http.MethodGet, "/tax-recap", nil},
		{http.MethodGet, "/tax-recap/export.xlsx", nil},
	} {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			assert.Equal(t, http.StatusInternalServerError, first(call(t, srv, c.method, c.path, c.body, v, nil)))
		})
	}
}

// The second read of a pair fails too.
func TestRepo_LaterReadFaults(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := func() *ledger.Repo {
		return ledger.NewRepo(&testutil.CountingExec{Inner: tx, FailAfter: 1}, testutil.Store(t))
	}
	_, _, err := repo().Receivables(ctx, ledger.BillFilter{})
	require.ErrorIs(t, err, testutil.ErrFake)
	_, err = repo().TaxRecap(ctx, ledger.Period{})
	require.ErrorIs(t, err, testutil.ErrFake)
}

// Month searches read as periods.
func TestHandler_BillSearchReadsPeriods(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.Finance, nil)
	name := func(query string, id int64, no string) {
		_, err := tx.Exec(ctx, query, id, no)
		require.NoError(t, err)
	}
	bills, purchases := make([]int64, 0, 3), make([]int64, 0, 3)
	for i, month := range []string{"I", "II", "XI"} {
		bills, purchases = append(bills, invoiceFixture(t, ctx, tx)), append(purchases, purchaseFixture(t, ctx, tx, "received"))
		name(`UPDATE invoices SET invoice_no = $2 WHERE id = $1`, bills[i], "INV-00071/GNS/"+month+"/1999")
		name(`UPDATE purchases SET purchase_no = $2 WHERE id = $1`, purchases[i], "PB-00071/GNS/"+month+"/1999")
	}
	// Old numbers match as typed.
	name(`UPDATE invoices SET legacy_no = $2 WHERE id = $1`, bills[1], "1999/0099/29")
	name(`UPDATE invoices SET legacy_no = $2 WHERE id = $1`, bills[2], "INV-00009/GNS/I/1999")

	for _, tc := range []struct {
		q         string
		bills     []int64
		purchases []int64
	}{
		{"I/1999", bills[:1], purchases[:1]},
		{"11/1999", bills[2:], purchases[2:]},
		{"xi / 1999", bills[2:], purchases[2:]},
		{"1999/0099/29", bills[1:2], purchases[:0]},
		{"00009/GNS", bills[2:], purchases[:0]},
		{"13/1999", bills[:0], purchases[:0]},
	} {
		var inv []ledger.Receivable
		require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/receivables?q="+url.QueryEscape(tc.q), nil, nil, &inv)))
		var pur []ledger.Payable
		require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/payables?q="+url.QueryEscape(tc.q), nil, nil, &pur)))
		gotBills, gotPurchases := make([]int64, 0, len(inv)), make([]int64, 0, len(pur))
		for _, r := range inv {
			gotBills = append(gotBills, r.InvoiceID)
		}
		for _, r := range pur {
			gotPurchases = append(gotPurchases, r.PurchaseID)
		}
		assert.Equal(t, tc.bills, gotBills, tc.q)
		assert.Equal(t, tc.purchases, gotPurchases, tc.q)
	}
}

// Untaxed shipping leaves the base.
func TestHandler_TaxRecap_BaseMatchesTaxInvoice(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.Finance, nil)
	id := invoiceFixture(t, ctx, tx)
	_, err := tx.Exec(ctx, `UPDATE invoices SET dpp = 750000, ppn_amount = 55000 WHERE id = $1`, id)
	require.NoError(t, err)
	base := func() string {
		var got ledger.TaxRecap
		require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/tax-recap?dateFrom="+day(-40)+"&dateTo="+day(-40), nil, nil, &got)))
		for _, d := range got.Documents {
			if d.InvoiceID != nil && *d.InvoiceID == id {
				return d.Base
			}
		}
		t.Fatal("invoice not in the recap")
		return ""
	}
	assert.Equal(t, "750000.00", base(), "no lines, the invoice's own")
	_, err = tx.Exec(ctx, `
		INSERT INTO invoice_items (invoice_id, line_type, item_name, qty, unit_price, dpp, ppn_rate, created_by)
		VALUES ($1, 'product', 'Antar', 1, 500000, 500000, 12, 1), ($1, 'shipping', 'Ongkir', 1, 250000, 250000, 0, 1)`, id)
	require.NoError(t, err)
	assert.Equal(t, "500000.00", base())
}

// Lateness picks the age group.
func TestSummary_AgesByDaysLate(t *testing.T) {
	for _, c := range []struct {
		late  int
		group func(ledger.Aging) string
	}{
		{0, func(a ledger.Aging) string { return a.Current }},
		{1, func(a ledger.Aging) string { return a.Late1To30 }},
		{30, func(a ledger.Aging) string { return a.Late1To30 }},
		{31, func(a ledger.Aging) string { return a.Late31To60 }},
		{60, func(a ledger.Aging) string { return a.Late31To60 }},
		{61, func(a ledger.Aging) string { return a.LateOver60 }},
	} {
		for side, add := range map[string]func(context.Context, pgx.Tx) string{
			"/receivables": func(ctx context.Context, tx pgx.Tx) string {
				_, err := tx.Exec(ctx, `UPDATE invoices SET due_date = $2::date WHERE id = $1`, invoiceFixture(t, ctx, tx), day(-c.late))
				require.NoError(t, err)
				return "1110000"
			},
			"/payables": func(ctx context.Context, tx pgx.Tx) string {
				// Due after 30 days.
				_, err := tx.Exec(ctx, `UPDATE purchases SET purchase_date = $2::date WHERE id = $1`,
					purchaseFixture(t, ctx, tx, "received"), day(-30-c.late))
				require.NoError(t, err)
				return "500000"
			},
		} {
			t.Run(fmt.Sprintf("%s %d days", side, c.late), func(t *testing.T) {
				ctx, tx := testutil.BeginTx(t)
				srv := server(t, tx, roles.Finance, nil)
				read := func() (a ledger.Aging) {
					require.Equal(t, 200, first(call(t, srv, http.MethodGet, side+"/summary", nil, nil, &a)))
					return a
				}
				before := read()
				amount := add(ctx, tx)
				after := read()
				assert.Equal(t, sumText(t, c.group(before), amount), sumText(t, c.group(after)))
				assert.Equal(t, sumText(t, before.Total, amount), sumText(t, after.Current, after.Late1To30, after.Late31To60, after.LateOver60))
				assert.Equal(t, c.late > 0, after.LateCount == before.LateCount+1)
			})
		}
	}
}

// Cancelled purchases claim no PPN.
func TestTaxRecap_LeavesOutCancelledPurchase(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.Finance, nil)
	read := func() (got ledger.TaxRecap) {
		require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/tax-recap?dateFrom="+day(-1)+"&dateTo="+day(0), nil, nil, &got)))
		return got
	}
	before := read()
	for _, no := range []*string{nil, p("010")} {
		_, err := tx.Exec(ctx, `UPDATE purchases SET purchase_date = CURRENT_DATE, ppn_amount = 55000, tax_invoice_no = $2::text,
			tax_invoice_date = CASE WHEN $2::text IS NOT NULL THEN CURRENT_DATE END WHERE id = $1`,
			purchaseFixture(t, ctx, tx, "cancelled"), no)
		require.NoError(t, err)
	}
	assert.Equal(t, before, read())
}
