package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const lineCheckMigration = "00137_quotation_line_check.sql"

// Existing lines stay checked, down reverses.
func TestMigration00137_LineCheck(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, err := tx.Exec(ctx, downSQL(t, lineCheckMigration))
	require.NoError(t, err)

	var line int64
	require.NoError(t, tx.QueryRow(ctx, `
		WITH q AS (
		  INSERT INTO quotations (quotation_no, company_client_id, company_client_name,
		                          discount_pct, product_total, total, total_discount, created_by, updated_by)
		  VALUES ('M137-lama', 1, 'PT Uji', 0, 1000, 1000, 0, 1, 1) RETURNING id)
		INSERT INTO quotation_items (quotation_id, line_number, item_type, requested_name,
		                             qty, selling_price, created_by, updated_by)
		SELECT q.id, 1, 'product', 'TALI', 1, 1000, 1, 1 FROM q
		RETURNING id`).Scan(&line))

	var exists bool
	require.NoError(t, tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_proc
		WHERE proname = 'fn_quotation_set_line_check')`).Scan(&exists))
	assert.False(t, exists, "down drops the toggle")

	_, err = tx.Exec(ctx, upSQL(t, lineCheckMigration))
	require.NoError(t, err)
	var checked bool
	require.NoError(t, tx.QueryRow(ctx, `SELECT is_checked FROM quotation_items WHERE id = $1`, line).Scan(&checked))
	assert.True(t, checked, "a line before 00137 counts as checked")
}
