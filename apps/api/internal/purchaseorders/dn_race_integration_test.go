package purchaseorders_test

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const (
	issueSQL   = `SELECT fn_issue_delivery_note($1, $2)`
	deliverSQL = `SELECT fn_change_po_status($1, 'DELIVERED', $2, NULL)`
)

// dnCounter reads this year's DN counter.
func dnCounter(t *testing.T, q interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}) int {
	t.Helper()
	var n int
	require.NoError(t, q.QueryRow(context.Background(), `
		SELECT COALESCE((SELECT last_seq FROM doc_counters
		  WHERE doc_type = 'DN' AND year = EXTRACT(YEAR FROM CURRENT_DATE)), 0)`).Scan(&n))
	return n
}

// raceOnPO runs second behind first's lock.
func raceOnPO(t *testing.T, pool *pgxpool.Pool, poID int64, first, second string) {
	t.Helper()
	ctx := context.Background()
	held, pid := holder(t, pool)
	_, err := held.Exec(ctx, first, poID, seedUserID)
	require.NoError(t, err)

	done := make(chan error, 1)
	go func() {
		_, err := pool.Exec(ctx, second, poID, seedUserID)
		done <- err
	}()
	require.Eventually(t, func() bool {
		var waiting bool
		_ = pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
		return waiting
	}, 5*time.Second, 10*time.Millisecond, "the second call waits on the PO lock")
	require.NoError(t, held.Commit(ctx))
	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(10 * time.Second):
		t.Fatal("the second call never finished")
	}
}

// A single note however the calls interleave.
func TestDeliveryNote_ConcurrentCallsIssueSameNumber(t *testing.T) {
	cases := []struct {
		name          string
		first, second string
		delivered     bool
	}{
		{"concurrent downloads", issueSQL, issueSQL, false},
		{"download then delivery", issueSQL, deliverSQL, true},
		{"delivery then download", deliverSQL, issueSQL, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			pool := testutil.Pool(t)
			ctx := context.Background()
			poID := committedPO(t, pool, func(tx pgx.Tx) int64 {
				// Own client, since cleanup deletes it.
				clientID, _ := probeClient(t, tx, "PT Balapan Surat Jalan")
				_, poID := createQuotation(t, tx, quotations.CreateRequest{
					ValidityDays:    testutil.Validity(),
					CompanyClientID: clientID,
					DiscountPct:     "0",
					Items: []quotations.CreateItem{{
						RequestedName: "Tali Tambang Nilon", Qty: "4", UnitID: seedUnitID, SellingPrice: "100000",
					}},
				})
				reachStatus(t, tx, poID, purchaseorders.StatusOnProgress)
				return poID
			})
			before := dnCounter(t, pool)

			raceOnPO(t, pool, poID, tc.first, tc.second)

			var dn string
			require.NoError(t, pool.QueryRow(ctx,
				`SELECT delivery_note_number FROM purchase_orders WHERE id = $1`, poID).Scan(&dn))
			assert.Equal(t, before+1, dnCounter(t, pool), "the counter moves once")
			assert.Equal(t, dnSeq(t, dn), before+1)

			var notes int
			require.NoError(t, pool.QueryRow(ctx, `
				SELECT count(*) FROM po_status_history
				WHERE po_id = $1 AND note LIKE 'Nomor Surat Jalan %'`, poID).Scan(&notes))
			if !tc.delivered {
				assert.Equal(t, 1, notes, "a single issue in the history")
				return
			}
			var invoiceNo string
			require.NoError(t, pool.QueryRow(ctx,
				`SELECT invoice_no FROM invoices WHERE po_id = $1`, poID).Scan(&invoiceNo))
			assert.Equal(t, "INV"+dn[2:], invoiceNo)
		})
	}
}

// An older note's Pengganti keeps its base.
func TestReplaceInvoice_OlderNoteKeepsBase(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	poID := workingPO(t, tx, purchaseorders.StatusOnProgress)
	_, err := tx.Exec(ctx, `UPDATE purchase_orders
		SET delivery_note_number = 'DN-26264141/GNS/IX/2026', delivery_note_date = CURRENT_DATE
		WHERE id = $1`, poID)
	require.NoError(t, err)
	reachStatus(t, tx, poID, purchaseorders.StatusDelivered)

	var firstID int64
	var firstNo string
	require.NoError(t, tx.QueryRow(ctx,
		`SELECT id, invoice_no FROM invoices WHERE po_id = $1`, poID).Scan(&firstID, &firstNo))
	assert.Regexp(t, `^INV-[0-9]{5,}/GNS/[IVX]+/[0-9]{4}$`, firstNo, "the first invoice draws a new number")
	drawn := dnCounter(t, tx)

	_, err = tx.Exec(ctx, `UPDATE invoices SET status = 'cancelled' WHERE id = $1`, firstID)
	require.NoError(t, err)
	var newID int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT fn_replace_invoice($1, $2)`, firstID, seedUserID).Scan(&newID))
	var replacement string
	require.NoError(t, tx.QueryRow(ctx, `SELECT invoice_no FROM invoices WHERE id = $1`, newID).Scan(&replacement))
	assert.Equal(t, firstNo+" Rev.1", replacement)
	assert.Equal(t, drawn, dnCounter(t, tx), "the Pengganti draws no number")
}
