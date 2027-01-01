package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const lineOrderMigration = "00150_quotation_line_order.sql"

// Old marks stay empty, gaps close.
func TestMigration00150_LineOrder(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, err := tx.Exec(ctx, downSQL(t, moneyMigration))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, lineOrderMigration))
	require.NoError(t, err)

	var budi, quotation int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO users (email, name, password_hash, role, is_active, created_by, updated_by)
		VALUES ('m150@test.local', 'Budi', 'x', 'operational', TRUE, 1, 1) RETURNING id`).Scan(&budi))
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO quotations (quotation_no, company_client_id, company_client_name,
		                        discount_pct, product_total, total, total_discount, created_by, updated_by)
		VALUES ('M150-lama', 1, 'PT Uji', 0, 2000, 2000, 0, 1, 1) RETURNING id`).Scan(&quotation))
	_, err = tx.Exec(ctx, `
		INSERT INTO quotation_items (quotation_id, line_number, item_type, requested_name,
		                             qty, selling_price, created_by, updated_by)
		VALUES ($1, 1, 'product', 'TALI', 1, 1000, 1, 1), ($1, 3, 'product', 'CAT', 1, 1000, 1, $2)`, quotation, budi)
	require.NoError(t, err)
	var before int
	require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM quotations WHERE id = $1`, quotation).Scan(&before))

	_, err = tx.Exec(ctx, upSQL(t, lineOrderMigration))
	require.NoError(t, err)

	rows, err := tx.Query(ctx, `SELECT line_number, edited_by IS NULL AND edited_at IS NULL AND internal_note IS NULL
		FROM quotation_items WHERE quotation_id = $1 ORDER BY line_number`, quotation)
	require.NoError(t, err)
	defer rows.Close()
	var numbers []int
	for rows.Next() {
		var n int
		var unmarked bool
		require.NoError(t, rows.Scan(&n, &unmarked))
		assert.True(t, unmarked)
		numbers = append(numbers, n)
	}
	require.NoError(t, rows.Err())
	assert.Equal(t, []int{1, 2}, numbers)
	var after int
	require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM quotations WHERE id = $1`, quotation).Scan(&after))
	assert.Equal(t, before, after, "no quotation changes version")
}
