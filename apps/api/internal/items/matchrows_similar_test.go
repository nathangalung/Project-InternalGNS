package items_test

import (
	"fmt"
	"math/rand/v2"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// An RFQ reuses look-alikes and adds the rest.
func TestRepo_MatchRows_SimilarThenCreate(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	tag := testutil.LetterTag(time.Now().UnixNano())
	// Part numbers no other fixture holds.
	n := rand.IntN(80000) + 10000
	stocked, other, fresh := n, n+1, n+2
	brand := "SKF" + tag

	stockedID, _ := txPricedItem(t, ctx, tx, repo, fmt.Sprintf("BALL BEARING %d ZZ %s", stocked, brand))
	_, _ = txPricedItem(t, ctx, tx, repo, fmt.Sprintf("BALL BEARING %d ZZ %s", other, brand))

	rfq := func(part int) string {
		return fmt.Sprintf("Series 6200ZZ\nBALL BEARING SINGLE ROW, DEEP GROOVE NO.%dZZ C3\nBEARING %s %dZZ C3", part, brand, part)
	}
	rows := []items.MatchRowInput{
		{Name: rfq(stocked), Qty: 1},
		{Name: rfq(fresh), Qty: 2},
		{Name: rfq(fresh), Qty: 3},
	}
	out, err := repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows, AutoCreate: true}, 0.5, seedUserID)
	require.NoError(t, err)
	require.Len(t, out, 3)

	require.NotNil(t, out[0].Matched)
	assert.Equal(t, stockedID, out[0].Matched.ItemID, "the stocked bearing, not a copy")
	assert.Equal(t, "CATALOG_SIMILAR", out[0].Source)
	assert.Equal(t, "Kode C3 di request tidak ada di nama offer. Periksa lagi sebelum dikirim.", out[0].Review, "the header number is skipped")

	// Another part number is a new product.
	require.NotNil(t, out[1].Matched)
	assert.Equal(t, "CREATED", out[1].Source)
	assert.NotEqual(t, stockedID, out[1].Matched.ItemID)
	assert.Equal(t, out[1].Matched.ItemID, out[2].Matched.ItemID, "a single product per new request")
	created, err := repo.GetByID(ctx, out[1].Matched.ItemID)
	require.NoError(t, err)
	assert.Equal(t, fmt.Sprintf("BALL BEARING SINGLE ROW, DEEP GROOVE NO.%dZZ C3 BEARING %s %dZZ C3", fresh, brand, fresh), created.Name,
		"a single line, without the group header")
}

// A trigram hit keeps the number rules.
func TestRepo_MatchRows_TrigramFallbackKeepsNumbers(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	tag := testutil.LetterTag(time.Now().UnixNano())
	typoID, _ := txPricedItem(t, ctx, tx, repo, fmt.Sprintf("QQZX%sAB Fitting", tag))
	ring := "ORING" + testutil.LetterTag(time.Now().UnixNano()+1)
	_, _ = txPricedItem(t, ctx, tx, repo, fmt.Sprintf("%s JIS P-46", ring))

	rows := []items.MatchRowInput{
		// A typo shares no rare token.
		{Name: fmt.Sprintf("QQZX%sAC Fitting", tag)},
		{Name: fmt.Sprintf("%s JIS P-9", ring)},
	}
	out, err := repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows}, 0.5, seedUserID)
	require.NoError(t, err)
	require.NotNil(t, out[0].Matched)
	assert.Equal(t, typoID, out[0].Matched.ItemID)
	assert.NotEqual(t, "CATALOG_SIMILAR", out[0].Source)
	assert.Nil(t, out[1].Matched, "P-9 never takes P-46")
}
