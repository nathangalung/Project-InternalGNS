package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const invoiceClientRefMigration = "00133_invoice_client_ref.sql"

// Backfill copies the PO's, else the quotation's.
func TestMigration00133_BackfillsInvoiceClientRef(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	invoice := func(no string, withPO bool) int64 {
		var id int64
		require.NoError(t, tx.QueryRow(ctx, `
			WITH q AS (
			  INSERT INTO quotations (quotation_no, company_client_id, company_client_name, client_ref_no,
			                          discount_pct, product_total, total, total_discount, created_by, updated_by)
			  VALUES ('M133-' || $1, 1, 'PT Uji', 'Q-REF', 0, 1000, 1000, 0, 1, 1) RETURNING id),
			po AS (
			  INSERT INTO purchase_orders (quotation_id, company_client_id, po_date, status, client_ref_no,
			                               created_by, updated_by)
			  SELECT q.id, 1, CURRENT_DATE, 'PENDING', 'PO-REF', 1, 1 FROM q WHERE $2
			  RETURNING id)
			INSERT INTO invoices (invoice_no, quotation_id, po_id, company_client_id, buyer_name, invoice_date,
			                      created_by, updated_by)
			SELECT 'INV-M133-' || $1, q.id, (SELECT id FROM po), 1, 'PT Uji', CURRENT_DATE, 1, 1 FROM q
			RETURNING id`, no, withPO).Scan(&id))
		return id
	}
	withPO := invoice("po", true)
	noPO := invoice("nopo", false)

	_, err := tx.Exec(ctx, downSQL(t, invoiceClientRefMigration))
	require.NoError(t, err)
	var versionBefore int32
	require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM invoices WHERE id = $1`, withPO).
		Scan(&versionBefore))

	_, err = tx.Exec(ctx, upSQL(t, invoiceClientRefMigration))
	require.NoError(t, err)

	for _, tc := range []struct {
		name string
		id   int64
		want string
	}{
		{"from the PO", withPO, "PO-REF"},
		{"from the quotation", noPO, "Q-REF"},
	} {
		var ref string
		require.NoError(t, tx.QueryRow(ctx, `SELECT client_ref_no FROM invoices WHERE id = $1`, tc.id).Scan(&ref))
		assert.Equal(t, tc.want, ref, tc.name)
	}
	var version int32
	require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM invoices WHERE id = $1`, withPO).Scan(&version))
	assert.Equal(t, versionBefore, version, "backfill keeps row_version")
}
