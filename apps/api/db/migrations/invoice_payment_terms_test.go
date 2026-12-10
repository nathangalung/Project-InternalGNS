package migrations_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const paymentTermsMigration = "00110_invoice_payment_terms.sql"

// Filed invoices are not restated.
func TestMigration00110_KeepsExistingInvoices(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	qid, err := quotations.NewRepo(tx, testutil.Store(t)).Create(ctx, quotations.CreateRequest{
		ValidityDays:    testutil.Validity(),
		CompanyClientID: 1,
		DiscountPct:     "0",
		Items: testutil.OfferLines(t, ctx, tx, []quotations.CreateItem{
			{RequestedName: "Migrasi 00110", Qty: "1", UnitID: 19, SellingPrice: "1000"},
		}),
	}, 1)
	require.NoError(t, err)

	_, err = tx.Exec(ctx, downSQL(t, paymentTermsMigration))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE quotations SET payment_terms = '7 days' WHERE id = $1`, qid)
	require.NoError(t, err)
	var invoice int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO invoices (invoice_no, quotation_id, company_client_id, buyer_name, invoice_date, due_date, status, created_by, updated_by)
		VALUES ('INV-MIG-00110', $1, 1, 'PT Pembeli', DATE '2026-03-02', DATE '2026-04-01', 'sent', 1, 1) RETURNING id`, qid).Scan(&invoice))

	_, err = tx.Exec(ctx, upSQL(t, paymentTermsMigration))
	require.NoError(t, err)

	var terms *string
	var due time.Time
	require.NoError(t, tx.QueryRow(ctx,
		`SELECT payment_terms, due_date FROM invoices WHERE id = $1`, invoice).Scan(&terms, &due))
	assert.Nil(t, terms, "an issued invoice gains no terms")
	assert.Equal(t, "2026-04-01", due.Format(time.DateOnly), "its due date stays")
}
