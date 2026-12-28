package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const dropWritePathsMigration = "00148_drop_unused_write_paths.sql"

// Down restores the functions and view.
func TestMigration00148_DropUnusedWritePaths(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	const count = `SELECT
		(SELECT COUNT(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
		   AND proname IN ('fn_update_quotation', 'fn_update_quotation_versioned', 'fn_update_po_notes'))
		+ (SELECT COUNT(*) FROM pg_views WHERE schemaname = 'public'
		   AND viewname = 'quotation_reconciliation')`
	var n int
	require.NoError(t, tx.QueryRow(ctx, count).Scan(&n))
	assert.Zero(t, n, "up drops all four")

	_, err := tx.Exec(ctx, downSQL(t, dropWritePathsMigration))
	require.NoError(t, err)
	require.NoError(t, tx.QueryRow(ctx, count).Scan(&n))
	assert.Equal(t, 4, n, "down restores all four")
	_, err = tx.Exec(ctx, `SELECT * FROM quotation_reconciliation LIMIT 1`)
	require.NoError(t, err)

	_, err = tx.Exec(ctx, upSQL(t, dropWritePathsMigration))
	require.NoError(t, err)
	require.NoError(t, tx.QueryRow(ctx, count).Scan(&n))
	assert.Zero(t, n, "up drops them again")
}
