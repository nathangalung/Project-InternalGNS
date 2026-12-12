package items_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Added rows share keys only.
func TestRepo_MatchRows_AddedRowsAcrossChunks(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	nonce := time.Now().UnixNano()
	seal := fmt.Sprintf("Seal Kit Pompa %d", nonce)
	palu := fmt.Sprintf("Palu Besi Gagang %d", nonce)
	code := uniqueIMPA(t)

	rows := make([]items.MatchRowInput, 260)
	rows[0] = items.MatchRowInput{Name: seal, Qty: 1}
	rows[1] = items.MatchRowInput{Name: palu, IMPACode: code, Qty: 1}
	rows[2] = items.MatchRowInput{Name: palu, Qty: 1}
	rows[150] = items.MatchRowInput{Name: seal + " Lengkap", Qty: 1}
	rows[200] = items.MatchRowInput{Name: "Heaving Line", IMPACode: code, Qty: 1}
	rows[250] = items.MatchRowInput{Name: palu, Qty: 1}

	out, err := repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows, AutoCreate: true}, 0.5, seedUserID)
	require.NoError(t, err)
	for _, i := range []int{0, 1, 2, 150, 200, 250} {
		require.NotNil(t, out[i].Matched, "row %d", i)
		assert.Equal(t, "CREATED", out[i].Source, "row %d", i)
	}
	assert.NotEqual(t, out[0].Matched.ItemID, out[150].Matched.ItemID, "a similar text is its own product")
	for _, i := range []int{2, 200, 250} {
		assert.Equal(t, out[1].Matched.ItemID, out[i].Matched.ItemID, "row %d shares the coded product", i)
	}
}

// Clipped twins share one product.
func TestRepo_MatchRows_ClippedNamesShareOneProduct(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	head := strings.Repeat(fmt.Sprintf("Kawat%d ", time.Now().UnixNano()), 30)
	rows := []items.MatchRowInput{{Name: head + "Ujung Satu", Qty: 1}, {Name: head + "Ujung Dua", Qty: 1}}

	out, err := repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows, AutoCreate: true}, 0.5, seedUserID)
	require.NoError(t, err)
	require.NotNil(t, out[0].Matched)
	require.NotNil(t, out[1].Matched)
	assert.Equal(t, out[0].Matched.ItemID, out[1].Matched.ItemID)
	assert.LessOrEqual(t, len([]rune(out[0].Matched.ItemName)), 500)
}
