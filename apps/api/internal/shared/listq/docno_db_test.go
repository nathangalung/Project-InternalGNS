package listq_test

import (
	"slices"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Numbers sort by value, Rev included.
func TestDocNoOrder_SortsByValue(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	want := []string{
		"INV-MIG-00109",
		"Q-00500/GNS/XII/2025",
		"Q-00002/GNS/I/2026",
		"Q-00002/GNS/I/2026 Rev.2",
		"Q-00002/GNS/I/2026 Rev.10",
		"Q-00010/GNS/I/2026",
		"Q-99999/GNS/X/2026",
		"Q-100000/GNS/X/2026",
		"Q-26090193/GNS/IX/2026",
		"Q-26400393/GNS/IV/2026",
	}
	_, err := tx.Exec(ctx, `CREATE TEMP TABLE docs (no TEXT) ON COMMIT DROP`)
	require.NoError(t, err)
	shuffled := slices.Clone(want)
	slices.Reverse(shuffled)
	shuffled[0], shuffled[4] = shuffled[4], shuffled[0]
	for _, no := range shuffled {
		_, err := tx.Exec(ctx, `INSERT INTO docs (no) VALUES ($1)`, no)
		require.NoError(t, err)
	}
	w := listq.Whitelist{Default: "no", Columns: map[string]listq.Column{
		"no": {Expr: listq.DocNoOrder("d.no"), Dir: listq.Desc},
	}}
	for _, dir := range []string{"asc", "desc"} {
		order := listq.OrderBy(w, "no", dir, listq.Column{})
		sql, args := listq.New().Select(`SELECT d.no FROM docs d WHERE TRUE`, order, listq.All())
		rows, err := tx.Query(ctx, sql, args...)
		require.NoError(t, err)
		var got []string
		for rows.Next() {
			var no string
			require.NoError(t, rows.Scan(&no))
			got = append(got, no)
		}
		require.NoError(t, rows.Err())
		expect := slices.Clone(want)
		if dir == "desc" {
			slices.Reverse(expect)
		}
		require.Equal(t, expect, got, dir)
	}
}
