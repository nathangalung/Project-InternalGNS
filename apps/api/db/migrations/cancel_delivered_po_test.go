package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Migration 00154 goes down and up again.
func TestMigration00154_RoundTrip(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	has := func(want bool) {
		var got bool
		require.NoError(t, tx.QueryRow(ctx, `SELECT to_regclass('purchase_returns') IS NOT NULL
			AND to_regproc('fn_cancel_delivered_po') IS NOT NULL
			AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'rounding')`).Scan(&got))
		assert.Equal(t, want, got)
	}
	has(true)
	_, err := tx.Exec(ctx, downSQL(t, "00154_owner_answers.sql"))
	require.NoError(t, err)
	has(false)
	_, err = tx.Exec(ctx, upSQL(t, "00154_owner_answers.sql"))
	require.NoError(t, err)
	has(true)
}
