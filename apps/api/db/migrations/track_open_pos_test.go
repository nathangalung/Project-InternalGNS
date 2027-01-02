package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Open POs become buyable, closed stay.
func TestMigration00170_TrackOpenPOs(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	const migration = "00170_track_open_pos.sql"
	want := map[string]bool{
		"PENDING": true, "UPLOADED": true, "ON_PROGRESS": true, "DELIVERED": false, "CANCELLED": false,
	}
	ids := map[string]int64{}
	for status := range want {
		ids[status], _ = testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
			{Name: "Migrasi 00170 " + status, Qty: "2", Price: "2000", Cost: "1000"},
		}, "")
		_, err := tx.Exec(ctx, `UPDATE purchase_orders SET status = $2, file_object_key = 'x', purchase_tracked = FALSE WHERE id = $1`, ids[status], status)
		require.NoError(t, err)
	}
	_, err := tx.Exec(ctx, downSQL(t, migration))
	require.NoError(t, err)
	_, err = tx.Exec(ctx, upSQL(t, migration))
	require.NoError(t, err)
	for status, tracked := range want {
		var got, listed bool
		require.NoError(t, tx.QueryRow(ctx, `SELECT purchase_tracked,
			EXISTS (SELECT 1 FROM v_po_purchasing v WHERE v.po_id = purchase_orders.id AND v.state = 'need')
			FROM purchase_orders WHERE id = $1`, ids[status]).Scan(&got, &listed))
		assert.Equal(t, tracked, got, status)
		assert.Equal(t, tracked, listed, status)
	}
}
