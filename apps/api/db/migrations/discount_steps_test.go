package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const discountStepsMigration = "00134_discount_steps.sql"

// Down and Up apply cleanly.
func TestMigration00134_DiscountSteps(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	columns := func() int {
		var n int
		require.NoError(t, tx.QueryRow(ctx, `SELECT count(*) FROM information_schema.columns
			WHERE (column_name = 'discount_steps'
			       AND table_name IN ('quotations', 'purchase_orders', 'invoices'))
			   OR (column_name = 'discount_share'
			       AND table_name IN ('quotation_items', 'purchase_order_items'))`).Scan(&n))
		return n
	}
	require.Equal(t, 5, columns())

	// Migration 00148 dropped functions it replaces.
	_, err := tx.Exec(ctx, downSQL(t, dropWritePathsMigration))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, discountStepsMigration))
	require.NoError(t, err)
	assert.Zero(t, columns())

	_, err = tx.Exec(ctx, upSQL(t, discountStepsMigration))
	require.NoError(t, err)
	assert.Equal(t, 5, columns())

	// Percent rows keep generated net.
	var sub, amt string
	require.NoError(t, tx.QueryRow(ctx, `
		WITH q AS (
		  INSERT INTO quotations (quotation_no, company_client_id, company_client_name,
		                          discount_pct, product_total, total, total_discount, created_by, updated_by)
		  VALUES ('M134-1', 1, 'PT Uji', 10, 0, 0, 0, 1, 1) RETURNING id)
		INSERT INTO quotation_items (quotation_id, line_number, item_type, requested_name,
		                             qty, selling_price, created_by)
		SELECT q.id, 1, 'product', 'Uji', 3, 333.33, 1 FROM q
		RETURNING subtotal::text, discount_amount::text`).Scan(&sub, &amt))
	assert.Equal(t, []string{"899.99", "100.00"}, []string{sub, amt})

	// Steps header needs percent 0.
	_, err = tx.Exec(ctx, `SAVEPOINT s`)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE quotations SET discount_steps = '[{"kind":"nominal","value":5}]' WHERE quotation_no = 'M134-1'`)
	require.ErrorContains(t, err, "chk_quotations_discount_steps")
	_, err = tx.Exec(ctx, `ROLLBACK TO SAVEPOINT s`)
	require.NoError(t, err)
}
