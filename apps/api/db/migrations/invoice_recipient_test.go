package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const invoiceRecipientMigration = "00129_invoice_recipient_cash_history.sql"

// Backfill stores the recipient, never another person.
func TestMigration00129_BackfillsRecipient(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, err := tx.Exec(ctx, `UPDATE company_client SET email = 'tagihan@contoh.test' WHERE id = 1`)
	require.NoError(t, err)
	var foreign int64
	require.NoError(t, tx.QueryRow(ctx, `
		WITH c AS (INSERT INTO company_client (name, created_by, updated_by)
		           VALUES ('Migrasi 00129', 1, 1) RETURNING id)
		INSERT INTO company_contacts (company_id, name, country_code, created_by, updated_by)
		SELECT id, 'Orang Asing', 'IDN', 1, 1 FROM c RETURNING id`).Scan(&foreign))

	// invoice bills client 1, quotation names contact.
	invoice := func(no string, contact *int64) int64 {
		var id int64
		require.NoError(t, tx.QueryRow(ctx, `
			WITH q AS (
			  INSERT INTO quotations (quotation_no, company_client_id, company_client_name, contact_id,
			                          discount_pct, product_total, total, total_discount, created_by, updated_by)
			  VALUES ($1, 1, 'PT Uji', $2, 0, 1000, 1000, 0, 1, 1) RETURNING id)
			INSERT INTO invoices (invoice_no, quotation_id, company_client_id, buyer_name,
			                      invoice_date, due_date, status, created_by, updated_by)
			SELECT 'INV-' || $1, q.id, 1, 'PT Uji', CURRENT_DATE, CURRENT_DATE + 30, 'sent', 1, 1 FROM q
			RETURNING id`, "M129-"+no, contact).Scan(&id))
		return id
	}
	own := invoice("own", new(int64(1)))
	none := invoice("none", nil)
	stray := invoice("stray", &foreign)
	// Before 00129 nothing was stored.
	_, err = tx.Exec(ctx, `ALTER TABLE invoices DISABLE TRIGGER trg_invoices_updated_at`)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE invoices SET contact_id = NULL, bill_to_company = FALSE WHERE id = ANY($1)`,
		[]int64{own, none, stray})
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `ALTER TABLE invoices ENABLE TRIGGER trg_invoices_updated_at`)
	require.NoError(t, err)
	var versionBefore int32
	require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM invoices WHERE id = $1`, own).Scan(&versionBefore))

	_, err = tx.Exec(ctx, upSQL(t, invoiceRecipientMigration))
	require.NoError(t, err)

	for _, tc := range []struct {
		name    string
		id      int64
		contact *int64
		company bool
	}{
		{"the quotation's contact", own, new(int64(1)), false},
		{"no contact bills the company", none, nil, true},
		{"another client's contact is dropped", stray, nil, true},
	} {
		var contact *int64
		var company bool
		require.NoError(t, tx.QueryRow(ctx, `SELECT contact_id, bill_to_company FROM invoices WHERE id = $1`, tc.id).
			Scan(&contact, &company))
		assert.Equal(t, tc.contact, contact, tc.name)
		assert.Equal(t, tc.company, company, tc.name)
	}
	var version int32
	require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM invoices WHERE id = $1`, own).Scan(&version))
	assert.Equal(t, versionBefore, version, "backfill keeps row_version")
}
