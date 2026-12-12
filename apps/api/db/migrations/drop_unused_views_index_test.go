package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const dropUnusedMigration = "00141_drop_unused_views_index.sql"

// Down restores both views and the index.
func TestMigration00141_DropUnusedViewsIndex(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	const count = `SELECT
		(SELECT COUNT(*) FROM pg_views WHERE schemaname = 'public'
		   AND viewname IN ('v_items_with_cheapest_vendor', 'v_quotation_request_audit'))
		+ (SELECT COUNT(*) FROM pg_indexes WHERE schemaname = 'public'
		   AND indexname = 'idx_vendor_products_vendor')`
	var n int
	require.NoError(t, tx.QueryRow(ctx, count).Scan(&n))
	assert.Zero(t, n, "up drops all three")

	_, err := tx.Exec(ctx, downSQL(t, dropUnusedMigration))
	require.NoError(t, err)
	require.NoError(t, tx.QueryRow(ctx, count).Scan(&n))
	assert.Equal(t, 3, n, "down restores all three")
	_, err = tx.Exec(ctx, `SELECT * FROM v_items_with_cheapest_vendor, v_quotation_request_audit LIMIT 1`)
	require.NoError(t, err)

	_, err = tx.Exec(ctx, upSQL(t, dropUnusedMigration))
	require.NoError(t, err)
	require.NoError(t, tx.QueryRow(ctx, count).Scan(&n))
	assert.Zero(t, n, "up drops them again")
}
