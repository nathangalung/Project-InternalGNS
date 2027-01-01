package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const shippingPPNMigration = "00130_shipping_ppn.sql"

// Down and Up both apply cleanly.
func TestMigration00130_ShippingPPN(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	columns := func() int {
		var n int
		require.NoError(t, tx.QueryRow(ctx, `SELECT count(*) FROM information_schema.columns
			WHERE column_name = 'shipping_ppn'
			  AND table_name IN ('quotations', 'purchase_orders', 'invoices')`).Scan(&n))
		return n
	}
	require.Equal(t, 3, columns())

	// Migration 00148 dropped functions it replaces.
	_, err := tx.Exec(ctx, downSQL(t, dropWritePathsMigration))
	require.NoError(t, err)
	// Migrations 00131 and 00134 replaced its PO functions.
	_, err = tx.Exec(ctx, downSQL(t, discountStepsMigration))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, poTermsRefMigration))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, shippingPPNMigration))
	require.NoError(t, err)
	assert.Zero(t, columns())

	_, err = tx.Exec(ctx, upSQL(t, shippingPPNMigration))
	require.NoError(t, err)
	assert.Equal(t, 3, columns())
}
