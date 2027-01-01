package migrations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Stored lines lose their gaps.
func TestPOLineNumbers_BackfillClosesGaps(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	offer := []testutil.POLine{
		{Name: "Tali Nomor Lama", Qty: "1", Price: "9000", Cost: "5000"},
		{Name: "Cat Nomor Lama", Qty: "1", Price: "9000", Cost: "5000"},
		{Name: "Mur Nomor Lama", Qty: "1", Price: "9000", Cost: "5000"}}
	gapped, lines := testutil.AcceptedPO(t, ctx, tx, offer, "1000")
	whole, _ := testutil.AcceptedPO(t, ctx, tx, offer[:1], "1000")
	_, err := tx.Exec(ctx, `DELETE FROM purchase_order_items WHERE id = $1`, lines[1])
	require.NoError(t, err)

	_, err = tx.Exec(ctx, upSQL(t, "00162_po_line_numbers.sql"))
	require.NoError(t, err)
	for po, want := range map[int64][]string{
		gapped: {"1 Tali Nomor Lama", "2 Mur Nomor Lama", "3 SHIPPING - Gudang Uji"},
		whole:  {"1 Tali Nomor Lama", "2 SHIPPING - Gudang Uji"},
	} {
		var got []string
		require.NoError(t, tx.QueryRow(ctx, `SELECT array_agg(line_number || ' ' || item_name ORDER BY line_number)
			FROM purchase_order_items WHERE po_id = $1`, po).Scan(&got))
		assert.Equal(t, want, got)
	}
}
