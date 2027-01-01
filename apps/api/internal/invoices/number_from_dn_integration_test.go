package invoices_test

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// currentDN matches the note format.
const currentDN = `^DN-[0-9]{5,}/GNS/[IVX]+/[0-9]{4}$`

// deliveryNoteOf reads a PO's note number.
func deliveryNoteOf(t *testing.T, ctx context.Context, tx pgx.Tx, poID int64) string {
	t.Helper()
	var dn string
	require.NoError(t, tx.QueryRow(ctx,
		`SELECT delivery_note_number FROM purchase_orders WHERE id = $1`, poID).Scan(&dn))
	return dn
}

// Invoice takes its delivery note's number.
func TestRepo_InvoiceNumberFollowsDeliveryNote(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, poID, invID := deliveredPOWithInvoice(t, tx)
	repo := invoices.NewRepo(tx, testutil.Store(t))

	dn := deliveryNoteOf(t, ctx, tx, poID)
	require.Regexp(t, currentDN, dn)
	base := "INV" + dn[2:]

	first, err := repo.GetDetail(ctx, invID)
	require.NoError(t, err)
	assert.Equal(t, base, first.InvoiceNo)

	id := invID
	for _, want := range []string{base + " Rev.1", base + " Rev.2"} {
		require.NoError(t, repo.ChangeStatus(ctx, id, move(invoices.StatusCancelled), seedUserID))
		det, err := repo.Replace(ctx, id, seedUserID)
		require.NoError(t, err)
		assert.Equal(t, want, det.InvoiceNo)
		require.NotNil(t, det.ReplacesInvoiceNo)
		id = det.ID
	}
	// The note itself never changes.
	assert.Equal(t, dn, deliveryNoteOf(t, ctx, tx, poID))
}

// Older notes bill from the DN counter.
func TestRepo_InvoiceNumberForOlderNote(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	qid, poID := uploadedPO(t, tx, singleLineQuotation())
	const older = "0042/DO-GNS/X/2025"
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET delivery_note_number = $2 WHERE id = $1`, poID, older)
	require.NoError(t, err)

	porepo := purchaseorders.NewRepo(tx, testutil.Store(t))
	require.NoError(t, porepo.Transition(ctx, poID, purchaseorders.StatusOnProgress, "", seedUserID))
	require.NoError(t, porepo.Transition(ctx, poID, purchaseorders.StatusDelivered, "", seedUserID))
	inv, err := invoices.NewRepo(tx, testutil.Store(t)).GetDetailByQuotation(ctx, qid)
	require.NoError(t, err)

	assert.Equal(t, older, deliveryNoteOf(t, ctx, tx, poID), "a stamped note keeps its number")
	var next string
	require.NoError(t, tx.QueryRow(ctx, `SELECT fn_next_doc_no('DN')`).Scan(&next))
	require.Regexp(t, currentDN, next)
	var took, following int
	require.NoError(t, tx.QueryRow(ctx,
		`SELECT substring($1 FROM '^INV-([0-9]+)/')::int, substring($2 FROM '^DN-([0-9]+)/')::int`,
		inv.InvoiceNo, next).Scan(&took, &following))
	assert.Equal(t, following-1, took, "%s took the DN counter's number before %s", inv.InvoiceNo, next)
}

// A PO without a note is refused.
func TestFnCreateInvoice_RefusesPOWithoutNote(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, poID := uploadedPO(t, tx, singleLineQuotation())

	var id int64
	err := tx.QueryRow(ctx, `SELECT fn_create_invoice($1, $2)`, poID, seedUserID).Scan(&id)
	require.ErrorContains(t, err, "belum memiliki nomor surat jalan")
}

// Delivered in January, billed under December.
func TestRepo_InvoiceNumberKeepsNoteYear(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	store := testutil.Store(t)
	porepo, repo := purchaseorders.NewRepo(tx, store), invoices.NewRepo(tx, store)
	counters := func() (sum int) {
		require.NoError(t, tx.QueryRow(ctx,
			`SELECT COALESCE(SUM(last_seq), 0) FROM doc_counters WHERE doc_type = 'DN'`).Scan(&sum))
		return sum
	}
	before := counters()
	// Both years reach the same number.
	for _, period := range []string{"XII/2026", "I/2027"} {
		qid, poID := uploadedPO(t, tx, singleLineQuotation())
		require.NoError(t, porepo.Transition(ctx, poID, purchaseorders.StatusOnProgress, "", seedUserID))
		_, err := tx.Exec(ctx, `UPDATE purchase_orders SET delivery_note_number = 'DN-90071/GNS/' || $2::text,
			delivery_note_date = '2026-12-31' WHERE id = $1`, poID, period)
		require.NoError(t, err)
		require.NoError(t, porepo.Transition(ctx, poID, purchaseorders.StatusDelivered, "", seedUserID))

		inv, err := repo.GetDetailByQuotation(ctx, qid)
		require.NoError(t, err)
		assert.Equal(t, "INV-90071/GNS/"+period, inv.InvoiceNo)
		var today bool
		require.NoError(t, tx.QueryRow(ctx,
			`SELECT invoice_date = CURRENT_DATE FROM invoices WHERE id = $1`, inv.ID).Scan(&today))
		assert.True(t, today, "the invoice is dated the day it is made")

		_, err = tx.Exec(ctx, `UPDATE purchase_order_items SET ship_destination = 'Gudang Uji' WHERE po_id = $1`, poID)
		require.NoError(t, err)
		require.NoError(t, repo.ChangeStatus(ctx, inv.ID, move(invoices.StatusCancelled), seedUserID))
		replacement, err := repo.Replace(ctx, inv.ID, seedUserID)
		require.NoError(t, err)
		assert.Equal(t, "INV-90071/GNS/"+period+" Rev.1", replacement.InvoiceNo)
	}
	assert.Equal(t, before, counters(), "no number is drawn")
}
