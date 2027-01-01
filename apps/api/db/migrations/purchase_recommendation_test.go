package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const recommendationMigration = "00146_purchase_recommendation.sql"

// Down restores the old shapes.
func TestMigration00146_PurchaseRecommendation(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	shape := func() (int, bool) {
		var cols int
		require.NoError(t, tx.QueryRow(ctx, `
			SELECT cardinality(proallargtypes) - pronargs FROM pg_proc WHERE proname = 'fn_recommend_lines'`).Scan(&cols))
		var series bool
		require.NoError(t, tx.QueryRow(ctx,
			`SELECT to_regproc('fn_profit_by_period') IS NOT NULL AND to_regproc('fn_quotation_cost') IS NOT NULL`).Scan(&series))
		return cols, series
	}
	cols, series := shape()
	require.Equal(t, 9, cols)
	require.True(t, series)

	// Migration 00148 dropped functions it replaces.
	_, err := tx.Exec(ctx, downSQL(t, dropWritePathsMigration))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, recommendationMigration))
	require.NoError(t, err)
	cols, series = shape()
	assert.Equal(t, 6, cols, "the old recommendation is back")
	assert.False(t, series)

	_, err = tx.Exec(ctx, upSQL(t, recommendationMigration))
	require.NoError(t, err)
	cols, series = shape()
	assert.Equal(t, 9, cols)
	assert.True(t, series)
}
