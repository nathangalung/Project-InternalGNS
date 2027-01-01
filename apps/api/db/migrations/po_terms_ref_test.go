package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const poTermsRefMigration = "00131_po_terms_ref_ppn.sql"

// Backfill copies the quotation's, keeping row_version.
func TestMigration00131_BackfillsPOTermsRef(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	po := func(no string, terms, ref *string) int64 {
		var id int64
		require.NoError(t, tx.QueryRow(ctx, `
			WITH q AS (
			  INSERT INTO quotations (quotation_no, company_client_id, company_client_name,
			                          payment_terms, client_ref_no,
			                          discount_pct, product_total, total, total_discount, created_by, updated_by)
			  VALUES ($1, 1, 'PT Uji', $2, $3, 0, 1000, 1000, 0, 1, 1) RETURNING id)
			INSERT INTO purchase_orders (quotation_id, company_client_id, po_date, status, created_by, updated_by)
			SELECT q.id, 1, CURRENT_DATE, 'PENDING', 1, 1 FROM q
			RETURNING id`, "M131-"+no, terms, ref).Scan(&id))
		return id
	}
	str := func(s string) *string { return &s }
	both := po("both", str(" 14 days "), str("RFQ-9"))
	blank := po("blank", str("  "), nil)

	// Migration 00148 dropped functions it replaces.
	_, err := tx.Exec(ctx, downSQL(t, dropWritePathsMigration))
	require.NoError(t, err)
	// Migration 00134 replaced its PO functions.
	_, err = tx.Exec(ctx, downSQL(t, discountStepsMigration))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, poTermsRefMigration))
	require.NoError(t, err)
	var versionBefore int32
	require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM purchase_orders WHERE id = $1`, both).
		Scan(&versionBefore))

	_, err = tx.Exec(ctx, upSQL(t, poTermsRefMigration))
	require.NoError(t, err)

	for _, tc := range []struct {
		name       string
		id         int64
		terms, ref *string
	}{
		{"copied and trimmed", both, str("14 days"), str("RFQ-9")},
		{"blank stays none", blank, nil, nil},
	} {
		var terms, ref *string
		require.NoError(t, tx.QueryRow(ctx, `SELECT payment_terms, client_ref_no FROM purchase_orders WHERE id = $1`,
			tc.id).Scan(&terms, &ref))
		assert.Equal(t, tc.terms, terms, tc.name)
		assert.Equal(t, tc.ref, ref, tc.name)
	}
	var version int32
	require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM purchase_orders WHERE id = $1`, both).Scan(&version))
	assert.Equal(t, versionBefore, version, "backfill keeps row_version")
}
