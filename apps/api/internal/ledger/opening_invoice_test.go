package ledger_test

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/ledger"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

func oldBill(no string) ledger.OpeningInvoiceInput {
	return ledger.OpeningInvoiceInput{ClientID: 1, InvoiceNo: no, InvoiceDate: day(-60), Total: "2500000.50"}
}

// billOf reads a listed bill.
func billOf(t *testing.T, ctx context.Context, exec db.Executor, id int64) (state, due string, late int) {
	t.Helper()
	require.NoError(t, exec.QueryRow(ctx, `SELECT state, due::text, days_late FROM v_receivables WHERE invoice_id = $1`, id).
		Scan(&state, &due, &late))
	return state, due, late
}

// An old bill is paid, never taxed.
func TestOpeningInvoice_IsBilledOnly(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.Finance, proofStore{stored: true})
	figures := func() (out string) {
		require.NoError(t, tx.QueryRow(ctx, `
			SELECT concat_ws(' ', (SELECT COALESCE(SUM(dpp), 0)::numeric(15,2) FROM invoices),
			  (SELECT COALESCE(SUM(ppn_amount), 0)::numeric(15,2) FROM invoices),
			  (SELECT COUNT(*) FROM invoices WHERE ppn_enabled))`).Scan(&out))
		return out
	}
	_, err := tx.Exec(ctx, `INSERT INTO doc_counters (doc_type, year, last_seq) VALUES ('DN', EXTRACT(YEAR FROM CURRENT_DATE), 90000)
		ON CONFLICT (doc_type, year) DO UPDATE SET last_seq = 90000`)
	require.NoError(t, err)
	before := figures()
	var made ledger.OpeningInvoiceCreated
	code, prob := call(t, srv, http.MethodPost, "/receivables", oldBill("  INV-00062/GNS/X/2026   Rev.1 "), nil, &made)
	require.Equal(t, http.StatusCreated, code, prob)
	assert.Equal(t, before, figures(), "no revenue, no PPN")

	var no, status, due string
	require.NoError(t, tx.QueryRow(ctx, `SELECT invoice_no, status, due_date::text FROM invoices WHERE id = $1`, made.ID).
		Scan(&no, &status, &due))
	assert.Equal(t, "INV-00062/GNS/X/2026 Rev.1", no)
	assert.Equal(t, "sent", status)
	assert.Equal(t, day(-30), due, "due in 30 days when none is given")
	state, left, late := billOf(t, ctx, tx, made.ID)
	assert.Equal(t, []any{"unpaid", "2500000.50", 30}, []any{state, left, late})

	pay := fmt.Sprintf("/receivables/%d/payments", made.ID)
	in := ledger.InvoicePaymentInput{EntryDate: day(-20), Amount: "500000", PphAmount: "0"}
	require.Equal(t, http.StatusNoContent, first(call(t, srv, http.MethodPost, pay, in, p(version(t, ctx, tx, "invoices", made.ID)), nil)))
	state, left, _ = billOf(t, ctx, tx, made.ID)
	assert.Equal(t, []string{"partial", "2000000.50"}, []string{state, left})
	path := fmt.Sprintf("/receivables/%d", made.ID)
	code, prob = call(t, srv, http.MethodDelete, path, nil, nil, nil)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	assert.Contains(t, prob.Detail, "Hapus pembayarannya dulu")

	_, err = tx.Exec(ctx, `DELETE FROM cash_entries WHERE invoice_id = $1`, made.ID)
	require.NoError(t, err)
	require.Equal(t, http.StatusNoContent, first(call(t, srv, http.MethodDelete, path, nil, nil, nil)))
	assert.Equal(t, http.StatusNotFound, first(call(t, srv, http.MethodDelete, path, nil, nil, nil)))
	assert.Equal(t, http.StatusBadRequest, first(call(t, srv, http.MethodDelete, "/receivables/x", nil, nil, nil)))
	system := invoiceFixture(t, ctx, tx)
	_, prob = call(t, srv, http.MethodDelete, fmt.Sprintf("/receivables/%d", system), nil, nil, nil)
	assert.Contains(t, prob.Detail, "Hanya invoice lama")
}

// A number names a single bill for good.
func TestOpeningInvoice_NumberIsFree(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	id := invoiceFixture(t, ctx, tx)
	_, err := tx.Exec(ctx, `UPDATE invoices SET invoice_no = 'INV-UJI-SISTEM', legacy_no = '2026-LAMA-1, 2026-LAMA-2' WHERE id = $1`, id)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET delivery_note_number = 'DN-00004/GNS/I/2099'
		WHERE id = (SELECT po_id FROM invoices WHERE id = $1)`, id)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `INSERT INTO doc_counters (doc_type, year, last_seq) VALUES ('DN', 2099, 7)`)
	require.NoError(t, err)
	srv := server(t, tx, roles.FinanceInput, nil)
	for no, want := range map[string]string{
		"inv-uji-sistem":             "INV-UJI-SISTEM",
		"2026-lama-2":                "INV-UJI-SISTEM",
		"INV-00004/GNS/I/2099":       "PO yang belum ditagih",
		"INV-00008/GNS/II/2099":      "PO yang belum ditagih",
		"INV-00005/GNS/I/2099 Rev.1": "",
		"INV-99999/GNS/I/2019":       "",
		"001/GNS/2025":               "",
	} {
		var made ledger.OpeningInvoiceCreated
		code, prob := call(t, srv, http.MethodPost, "/receivables", oldBill(no), nil, &made)
		if want == "" {
			assert.Equal(t, http.StatusCreated, code, "%s: %s", no, prob.Detail)
			continue
		}
		assert.Contains(t, prob.Fields["invoiceNo"], want, no)
	}
}

// Every refused field names itself.
func TestOpeningInvoice_Refusals(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.FinanceInput, nil)
	long := make([]byte, 51)
	for i := range long {
		long[i] = '1'
	}
	for name, c := range map[string]struct {
		change func(*ledger.OpeningInvoiceInput)
		field  string
	}{
		"no client":            {func(in *ledger.OpeningInvoiceInput) { in.ClientID = 0 }, "clientId"},
		"unknown client":       {func(in *ledger.OpeningInvoiceInput) { in.ClientID = 999999999 }, "clientId"},
		"no number":            {func(in *ledger.OpeningInvoiceInput) { in.InvoiceNo = " " }, "invoiceNo"},
		"long number":          {func(in *ledger.OpeningInvoiceInput) { in.InvoiceNo = string(long) }, "invoiceNo"},
		"no date":              {func(in *ledger.OpeningInvoiceInput) { in.InvoiceDate = "" }, "invoiceDate"},
		"year typo":            {func(in *ledger.OpeningInvoiceInput) { in.InvoiceDate = "0206-12-01" }, "invoiceDate"},
		"tomorrow":             {func(in *ledger.OpeningInvoiceInput) { in.InvoiceDate = day(1) }, "invoiceDate"},
		"due before invoice":   {func(in *ledger.OpeningInvoiceInput) { in.DueDate = p(day(-61)) }, "dueDate"},
		"due unreadable":       {func(in *ledger.OpeningInvoiceInput) { in.DueDate = p("besok") }, "dueDate"},
		"total 0":              {func(in *ledger.OpeningInvoiceInput) { in.Total = "0" }, "total"},
		"negative":             {func(in *ledger.OpeningInvoiceInput) { in.Total = "-5" }, "total"},
		"more than 2 decimals": {func(in *ledger.OpeningInvoiceInput) { in.Total = "1.005" }, "total"},
	} {
		in := oldBill("LAMA-1")
		c.change(&in)
		code, prob := call(t, srv, http.MethodPost, "/receivables", in, nil, nil)
		assert.Equal(t, http.StatusUnprocessableEntity, code, name)
		assert.Contains(t, prob.Fields, c.field, name)
	}
	longest, _ := call(t, srv, http.MethodPost, "/receivables", oldBill(string(long[:50])), nil, nil)
	assert.Equal(t, http.StatusCreated, longest)
	_, err := tx.Exec(ctx, `UPDATE company_client SET is_active = FALSE WHERE id = 1`)
	require.NoError(t, err)
	_, prob := call(t, srv, http.MethodPost, "/receivables", oldBill("LAMA-1"), nil, nil)
	assert.Contains(t, prob.Fields, "clientId")
	assert.Equal(t, http.StatusForbidden, first(call(t, srv, http.MethodDelete, "/receivables/1", nil, nil, nil)))
}

// cancelledPaid is a called off, paid bill.
func cancelledPaid(t *testing.T, ctx context.Context, tx pgx.Tx) int64 {
	t.Helper()
	id := invoiceFixture(t, ctx, tx)
	_, err := tx.Exec(ctx, payInvoice, id, version(t, ctx, tx, "invoices", id), day(-3), "1090000", "20000", "BP-1")
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE invoices SET status = 'cancelled' WHERE id = $1`, id)
	require.NoError(t, err)
	return id
}

// Money returns to clients, never PPh.
func TestInvoiceRefund(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	id := cancelledPaid(t, ctx, tx)
	srv := server(t, tx, roles.Finance, proofStore{stored: true})
	var before, after ledger.Aging
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/receivables/summary", nil, nil, &before)))
	state, due, late := billOf(t, ctx, tx, id)
	assert.Equal(t, []any{"over", "-1090000.00", 0}, []any{state, due, late})

	path := fmt.Sprintf("/receivables/%d/payments", id)
	in := ledger.InvoicePaymentInput{EntryDate: day(0), Direction: "out", Amount: "1090001", PphAmount: "0"}
	send := func(srvRole string) (int, map[string]string, string) {
		code, prob := call(t, server(t, tx, srvRole, proofStore{stored: true}), http.MethodPost, path, in,
			p(version(t, ctx, tx, "invoices", id)), nil)
		return code, prob.Fields, prob.Detail
	}
	_, fields, _ := send(roles.Finance)
	assert.Contains(t, fields["amount"], "1.090.000")
	in.PphAmount, in.Amount = "5", "1000"
	code, _, _ := send(roles.Finance)
	assert.Equal(t, http.StatusUnprocessableEntity, code, "a refund withholds nothing")
	in.PphAmount, in.Direction = "0", "sideways"
	code, _, _ = send(roles.Finance)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	in.Direction, in.PaymentProofKey = "out", p("invoices/1/payment/lain.pdf")
	if id != 1 {
		code, _, _ = send(roles.Finance)
		assert.Equal(t, http.StatusUnprocessableEntity, code, "another bill's proof")
	}
	in.PaymentProofKey = p(fmt.Sprintf("invoices/%d/payment/1700000000-bukti.pdf", id))
	code, _, _ = send(roles.FinanceInput)
	assert.Equal(t, http.StatusForbidden, code)
	assert.Equal(t, http.StatusConflict, first(call(t, srv, http.MethodPost, path, in, p(int32(-1)), nil)))
	assert.Equal(t, http.StatusNotFound, first(call(t, srv, http.MethodPost, "/receivables/999999999/payments",
		ledger.InvoicePaymentInput{EntryDate: day(0), Direction: "out", Amount: "1", PphAmount: "0"}, p(int32(0)), nil)))

	in.Amount = "1090000"
	code, _, detail := send(roles.Finance)
	require.Equal(t, http.StatusNoContent, code, detail)
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/receivables/summary", nil, nil, &after)))
	assert.Equal(t, before.Overpaid, sumText(t, after.Overpaid, "1090000"))
	assert.Equal(t, before.Total, after.Total)
	var open int
	require.NoError(t, tx.QueryRow(ctx, `SELECT COUNT(*) FROM v_receivables WHERE invoice_id = $1`, id).Scan(&open))
	assert.Zero(t, open, "settled both ways")

	// The payment behind a refund stays.
	var paid int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT id FROM cash_entries WHERE invoice_id = $1 AND direction = 'in'`, id).Scan(&paid))
	savepoint(t, ctx, tx, func(sp pgx.Tx) {
		_, err := sp.Exec(ctx, `SELECT fn_cash_delete($1, 1)`, paid)
		assert.Equal(t, "P0013 ", problem(err))
	})
	live := invoiceFixture(t, ctx, tx)
	_, prob := call(t, srv, http.MethodPost, fmt.Sprintf("/receivables/%d/payments", live),
		ledger.InvoicePaymentInput{EntryDate: day(0), Direction: "out", Amount: "1", PphAmount: "0"}, p(version(t, ctx, tx, "invoices", live)), nil)
	assert.Contains(t, prob.Detail, "invoice yang dibatalkan")
}

// A draft already in Coretax is owed.
func TestTaxRecap_CountsExportedDraft(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.Finance, nil)
	id := invoiceFixture(t, ctx, tx)
	output := func(set string) string {
		_, err := tx.Exec(ctx, `UPDATE invoices SET `+set+` WHERE id = $1`, id)
		require.NoError(t, err)
		var got ledger.TaxRecap
		require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/tax-recap?dateFrom="+day(-40)+"&dateTo="+day(-40), nil, nil, &got)))
		return got.OutputVat
	}
	waiting := output(`status = 'draft', coretax_exported_at = NULL`)
	assert.Equal(t, sumText(t, waiting, "110000"), output(`coretax_exported_at = NOW()`))
	assert.Equal(t, waiting, output(`status = 'cancelled'`))
}

// Cancelled sales file no PPh.
func TestTaxRecap_LeavesOutCancelledSale(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.Finance, nil)
	id := invoiceFixture(t, ctx, tx)
	read := func() (pph string, missing int64, rows int) {
		var got ledger.TaxRecap
		require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/tax-recap?dateFrom="+day(-3)+"&dateTo="+day(-3), nil, nil, &got)))
		for _, d := range got.Documents {
			if d.Kind == ledger.TaxKindWithheld && *d.InvoiceID == id {
				rows++
			}
		}
		return sumText(t, got.Withheld), got.MissingWithholdingSlips, rows
	}
	before, missing, _ := read()
	_, err := tx.Exec(ctx, payInvoice, id, version(t, ctx, tx, "invoices", id), day(-3), "1090000", "20000", nil)
	require.NoError(t, err)
	pph, slips, rows := read()
	assert.Equal(t, []any{sumText(t, before, "20000"), missing + 1, 1}, []any{pph, slips, rows})
	_, err = tx.Exec(ctx, `UPDATE invoices SET status = 'cancelled' WHERE id = $1`, id)
	require.NoError(t, err)
	pph, slips, rows = read()
	assert.Equal(t, []any{before, missing, 0}, []any{pph, slips, rows})
}
