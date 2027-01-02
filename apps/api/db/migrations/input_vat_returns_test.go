package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// A return made before 00169 finds its PO.
func TestMigration00169_NamesTheCancelledPO(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, err := tx.Exec(ctx, downSQL(t, "00169_input_vat_returns.sql"))
	require.NoError(t, err)
	var item, line int64
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
		VALUES ('Barang Retur Lama', $1, 'goods', 1, 1) RETURNING id`, testutil.FixtureUnitID).Scan(&item))
	purchase := testutil.RecordPurchase(t, ctx, tx, "received", []testutil.PurchaseLine{{ItemID: item, Qty: "5", Price: "100000"}})
	po, _ := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{{Name: "Retur Lama", Qty: "5", Price: "200000", Cost: "100000"}}, "")
	require.NoError(t, tx.QueryRow(ctx, `SELECT id FROM purchase_lines WHERE purchase_id = $1`, purchase).Scan(&line))
	_, err = tx.Exec(ctx, `INSERT INTO purchase_returns (purchase_line_id, qty, refund_amount, created_by) VALUES ($1, 5, 500000, 1)`, line)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `INSERT INTO po_status_history (po_id, from_status, to_status, changed_by) VALUES ($1, 'DELIVERED', 'CANCELLED', 1)`, po)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, upSQL(t, "00169_input_vat_returns.sql"))
	require.NoError(t, err)
	var got int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT po_id FROM purchase_returns WHERE purchase_line_id = $1`, line).Scan(&got))
	assert.Equal(t, po, got)
}
