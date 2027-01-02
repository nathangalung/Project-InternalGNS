package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const purchasingMigration = "00143_purchasing_schema.sql"

// Old POs stay untracked.
func TestMigration00143_PurchasingSchema(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	po, _ := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
		{Name: "Migrasi 00143", Qty: "1", Price: "2000", Cost: "1000"},
	}, "")
	tables := func() int {
		var n int
		require.NoError(t, tx.QueryRow(ctx, `SELECT count(*) FROM pg_tables WHERE schemaname = 'public'
			AND tablename IN ('purchases', 'purchase_lines', 'purchase_status_history', 'stock_movements')`).Scan(&n))
		return n
	}
	require.Equal(t, 4, tables())

	// Later migrations replace its functions.
	_, err := tx.Exec(ctx, downSQL(t, "00169_input_vat_returns.sql"))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, "00154_owner_answers.sql"))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, moneyMigration))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, "00150_quotation_line_order.sql"))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, "00149_purchase_monitoring.sql"))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, downSQL(t, purchasingMigration))
	require.NoError(t, err)
	assert.Zero(t, tables())
	var shares []string
	require.NoError(t, tx.QueryRow(ctx, `SELECT fn_discount_shares(1, ARRAY[1, 3]::numeric[])::text[]`).Scan(&shares))
	assert.Equal(t, []string{"0.25", "0.75"}, shares, "the old body is back")

	_, err = tx.Exec(ctx, upSQL(t, purchasingMigration))
	require.NoError(t, err)
	assert.Equal(t, 4, tables())
	var tracked bool
	require.NoError(t, tx.QueryRow(ctx, `SELECT purchase_tracked FROM purchase_orders WHERE id = $1`, po).Scan(&tracked))
	assert.False(t, tracked, "a PO from before stays untracked")
}
