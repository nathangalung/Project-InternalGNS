package ledger_test

import (
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/ledger"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// returnFixture sends part of a nota back.
func returnFixture(t testing.TB, ctx context.Context, exec db.Executor, purchase int64, qty, refund string) int64 {
	t.Helper()
	po, _ := testutil.AcceptedPO(t, ctx, exec, []testutil.POLine{
		{Name: fmt.Sprintf("Retur %d", time.Now().UnixNano()), Qty: "5", Price: "200000", Cost: "100000"},
	}, "")
	_, err := exec.Exec(ctx, `INSERT INTO purchase_returns (purchase_line_id, po_id, qty, refund_amount, created_by)
		SELECT id, $2, $3::numeric, $4::numeric, 1 FROM purchase_lines WHERE purchase_id = $1`, purchase, po, qty, refund)
	require.NoError(t, err)
	return po
}

// taxedPurchase has PPN 55.000 and a faktur.
func taxedPurchase(t testing.TB, ctx context.Context, exec db.Executor) int64 {
	t.Helper()
	id := purchaseFixture(t, ctx, exec, "received")
	_, err := exec.Exec(ctx, `UPDATE purchases SET purchase_date = $2::date, ppn_amount = 55000, tax_invoice_no = '010',
		tax_invoice_date = $2::date WHERE id = $1`, id, day(-40))
	require.NoError(t, err)
	return id
}

const setReturnNote = `SELECT fn_purchase_set_return_note($1, $2, $3, $4::numeric, $5, $6::date, 1)`

// The credit falls when the note is made.
func TestHandler_ReturnNote(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx, roles.Finance, nil)
	recap := func(from, to string) (got ledger.TaxRecap) {
		require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/tax-recap?dateFrom="+from+"&dateTo="+to, nil, nil, &got)))
		return got
	}
	id := purchaseFixture(t, ctx, tx, "received")
	path := fmt.Sprintf("/payables/%d", id)
	oldBefore, nowBefore := recap(day(-40), day(-40)), recap(day(0), day(0))
	po := returnFixture(t, ctx, tx, id, "2", "222000")
	assert.Equal(t, nowBefore.MissingReturnNotes, recap(day(0), day(0)).MissingReturnNotes, "no faktur, nothing credited")
	_, err := tx.Exec(ctx, `UPDATE purchases SET ppn_amount = 55000, tax_invoice_no = '010', tax_invoice_date = $2::date WHERE id = $1`, id, day(-40))
	require.NoError(t, err)

	var list []ledger.PurchaseReturn
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, path+"/returns", nil, nil, &list)))
	require.Len(t, list, 1)
	assert.Equal(t, ledger.PurchaseReturn{PoID: po, PoNumber: list[0].PoNumber, ReturnedOn: day(0),
		RefundAmount: "222000.00", SuggestedPpn: "22000"}, list[0])
	waiting := recap(day(0), day(0))
	assert.Equal(t, nowBefore.MissingReturnNotes+1, waiting.MissingReturnNotes)
	assert.Equal(t, nowBefore.InputVat, waiting.InputVat, "no nota retur, no reduction")
	assert.Equal(t, oldBefore.MissingReturnNotes, recap(day(-40), day(-40)).MissingReturnNotes, "returned after that period")

	v := version(t, ctx, tx, "purchases", id)
	note := ledger.ReturnNoteInput{PpnAmount: "22000", NoteNo: p(" NR-1 "), NoteDate: p(day(0))}
	require.Equal(t, 204, first(call(t, srv, http.MethodPut, fmt.Sprintf("%s/returns/%d/note", path, po), note, &v, nil)))
	assert.Equal(t, 409, first(call(t, srv, http.MethodPut, fmt.Sprintf("%s/returns/%d/note", path, po), note, &v, nil)), "a second click")
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, path+"/returns", nil, nil, &list)))
	assert.Equal(t, []string{"NR-1", day(0), "22000.00"}, []string{*list[0].NoteNo, *list[0].NoteDate, *list[0].PpnAmount})

	got := recap(day(0), day(0))
	assert.Equal(t, nowBefore.MissingReturnNotes, got.MissingReturnNotes)
	assert.Equal(t, sumText(t, nowBefore.InputVat, "-22000"), sumText(t, got.InputVat))
	assert.Equal(t, sumText(t, nowBefore.NetVat, "22000"), sumText(t, got.NetVat))
	old := recap(day(-40), day(-40))
	assert.Equal(t, sumText(t, oldBefore.InputVat, "55000"), sumText(t, old.InputVat), "the filed month stays")
	rows := map[ledger.TaxKind][2]string{}
	for _, d := range append(old.Documents, got.Documents...) {
		if d.PurchaseID != nil && *d.PurchaseID == id {
			rows[d.Kind] = [2]string{d.Base, d.Amount}
		}
	}
	assert.Equal(t, map[ledger.TaxKind][2]string{
		ledger.TaxKindInput: {"500000.00", "55000.00"}, ledger.TaxKindInputReturn: {"-200000.00", "-22000.00"},
	}, rows)

	// Blank clears it.
	v = version(t, ctx, tx, "purchases", id)
	require.Equal(t, 204, first(call(t, srv, http.MethodPut, fmt.Sprintf("%s/returns/%d/note", path, po), ledger.ReturnNoteInput{}, &v, nil)))
	assert.Equal(t, waiting, recap(day(0), day(0)))

	var bills []ledger.Payable
	require.Equal(t, 200, first(call(t, srv, http.MethodGet, "/payables?limit=200", nil, nil, &bills)))
	for _, b := range bills {
		if b.PurchaseID == id {
			assert.True(t, b.HasReturns)
		}
	}
	assert.Equal(t, 404, first(call(t, srv, http.MethodGet, "/payables/999999999/returns", nil, nil, nil)))
	assert.Equal(t, 400, first(call(t, srv, http.MethodGet, "/payables/x/returns", nil, nil, nil)))
}

// returnNoteRules tries every refusal.
func returnNoteRules(t testing.TB, ctx context.Context, tx pgx.Tx) map[string]string {
	t.Helper()
	id := taxedPurchase(t, ctx, tx)
	poA, poB := returnFixture(t, ctx, tx, id, "2", "0"), returnFixture(t, ctx, tx, id, "1", "0")
	_, err := tx.Exec(ctx, setReturnNote, id, version(t, ctx, tx, "purchases", id), poB, "11000", "NR-B", day(-5))
	require.NoError(t, err)
	out := map[string]string{}
	try := func(name string, po int64, ppn string, no, on any) {
		savepoint(t, ctx, tx, func(sp pgx.Tx) {
			_, err := sp.Exec(ctx, setReturnNote, id, version(t, ctx, sp, "purchases", id), po, ppn, no, on)
			out[name] = problem(err)
		})
	}
	try("the rest of the PPN", poA, "44000", "NR-A", day(0))
	try("above the rest", poA, "44000.01", "NR-A", day(0))
	try("own PPN again", poB, "55000", "NR-B", day(-5))
	try("no PPN", poA, "0", "NR-A", day(0))
	try("number only", poA, "1", "NR-A", nil)
	try("date only", poA, "1", nil, day(0))
	try("tomorrow", poA, "1", "NR-A", day(1))
	try("faktur day", poA, "1", "NR-A", day(-40))
	try("before the faktur", poA, "1", "NR-A", day(-41))
	try("another PO", 999999999, "1", "NR-A", day(0))
	set := func(name, ppn string, no, on any) {
		savepoint(t, ctx, tx, func(sp pgx.Tx) {
			_, err := sp.Exec(ctx, `SELECT fn_purchase_set_tax($1, $2, $3::numeric, $4, $5::date, 1)`,
				id, version(t, ctx, sp, "purchases", id), ppn, no, on)
			out[name] = problem(err)
		})
	}
	set("faktur cleared", "55000", nil, nil)
	set("faktur PPN under the note", "10999", "010", day(-40))
	set("faktur PPN down to the note", "11000", "010", day(-40))
	set("faktur after the note", "55000", "010", day(-4))
	set("faktur on the note day", "55000", "010", day(-5))
	savepoint(t, ctx, tx, func(sp pgx.Tx) {
		_, err := sp.Exec(ctx, `UPDATE purchases SET tax_invoice_no = NULL, tax_invoice_date = NULL WHERE id = $1`, id)
		require.NoError(t, err)
		_, err = sp.Exec(ctx, setReturnNote, id, version(t, ctx, sp, "purchases", id), poA, "1", "NR-A", day(0))
		out["no faktur"] = problem(err)
	})
	savepoint(t, ctx, tx, func(sp pgx.Tx) {
		_, err := sp.Exec(ctx, `UPDATE purchases SET status = 'cancelled', cancel_reason = 'Uji', received_at = NULL WHERE id = $1`, id)
		require.NoError(t, err)
		_, err = sp.Exec(ctx, setReturnNote, id, version(t, ctx, sp, "purchases", id), poA, "1", "NR-A", day(0))
		out["cancelled purchase"] = problem(err)
	})
	savepoint(t, ctx, tx, func(sp pgx.Tx) {
		_, err := sp.Exec(ctx, setReturnNote, id, version(t, ctx, sp, "purchases", id)-1, poA, "1", "NR-A", day(0))
		out["stale version"] = problem(err)
	})
	return out
}

var wantReturnNoteRules = map[string]string{
	"the rest of the PPN": "", "above the rest": "P0014 ppnAmount", "own PPN again": "", "no PPN": "P0014 ppnAmount",
	"number only": "P0014 noteNo", "date only": "P0014 noteNo", "tomorrow": "P0014 noteDate", "faktur day": "",
	"before the faktur": "P0014 noteDate", "another PO": "P0011 ",
	"faktur cleared": "P0014 taxInvoiceNo", "faktur PPN under the note": "P0014 ppnAmount", "faktur PPN down to the note": "",
	"faktur after the note": "P0014 taxInvoiceDate", "faktur on the note day": "",
	"no faktur": "P0014 noteNo", "cancelled purchase": "P0013 ", "stale version": "P0010 ",
}

func TestReturnNote_Rules(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	assert.Equal(t, wantReturnNoteRules, returnNoteRules(t, ctx, tx))
}

// Each broken return rule is caught.
func TestMutation_ReturnNoteRules(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	caught := func(ctx context.Context, sp pgx.Tx) bool {
		return !assert.ObjectsAreEqual(wantReturnNoteRules, returnNoteRules(t, ctx, sp))
	}
	testutil.KillMutants(t, ctx, tx, "fn_purchase_set_return_note.sql", []testutil.Mutant{
		{"forgets other notes", "AND po_id <> p_po_id), 0)", "AND FALSE), 0)"},
		{"counts its own note", "AND po_id <> p_po_id), 0)", "), 0)"},
		{"refuses the exact rest", "IF p_ppn > v_left", "IF p_ppn >= v_left"},
		{"refuses the faktur day", "p_note_date < v_p.tax_invoice_date", "p_note_date <= v_p.tax_invoice_date"},
		{"allows tomorrow", "p_note_date > CURRENT_DATE", "FALSE"},
		{"needs no faktur", "v_p.tax_invoice_no IS NULL", "FALSE"},
		{"ignores the version", "v_p.row_version <> p_if_match", "FALSE"},
	}, caught)
	testutil.KillMutants(t, ctx, tx, "fn_purchase_set_tax.sql", []testutil.Mutant{
		{"drops a noted faktur", "v_returned IS NOT NULL AND v_no IS NULL", "FALSE"},
		{"refuses the noted PPN", "p_ppn < v_returned", "p_ppn <= v_returned"},
		{"refuses the note day", "p_tax_invoice_date > v_first", "p_tax_invoice_date >= v_first"},
	}, caught)
}
