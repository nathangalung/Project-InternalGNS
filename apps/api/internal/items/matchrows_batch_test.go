package items_test

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// countingTx counts Query statements.
type countingTx struct {
	pgx.Tx
	n *int
}

func (c countingTx) Begin(ctx context.Context) (pgx.Tx, error) {
	tx, err := c.Tx.Begin(ctx)
	if err != nil {
		return nil, err
	}
	return countingTx{Tx: tx, n: c.n}, nil
}

func (c countingTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	*c.n++
	return c.Tx.Query(ctx, sql, args...)
}

// brokenTx breaks later result streams.
type brokenTx struct {
	pgx.Tx
	b *testutil.BrokenStreamExec
}

func (b brokenTx) Begin(ctx context.Context) (pgx.Tx, error) {
	tx, err := b.Tx.Begin(ctx)
	if err != nil {
		return nil, err
	}
	b.b.Inner = tx
	return brokenTx{Tx: tx, b: b.b}, nil
}

func (b brokenTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	return b.b.Query(ctx, sql, args...)
}

// txVendor inserts a vendor inside tx.
func txVendor(t *testing.T, ctx context.Context, tx pgx.Tx, active bool) int64 {
	t.Helper()
	var id int64
	err := tx.QueryRow(ctx, `
		INSERT INTO vendors (name, is_active, created_by, updated_by)
		VALUES ($1, $2, $3, $3) RETURNING id`,
		fmt.Sprintf("Vendor Batch %d", time.Now().UnixNano()), active, seedUserID,
	).Scan(&id)
	require.NoError(t, err)
	return id
}

// A mixed batch keeps per-row results.
func TestRepo_MatchRows_MixedBatchKeepsRowResults(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	nonce := time.Now().UnixNano()

	var unitID int16
	var unitCode string
	require.NoError(t, tx.QueryRow(ctx, `SELECT id, code FROM units ORDER BY id LIMIT 1`).Scan(&unitID, &unitCode))

	codeA, codeOld, codeBare, codeMiss, codeNew := uniqueIMPA(t), uniqueIMPA(t), uniqueIMPA(t), uniqueIMPA(t), uniqueIMPA(t)
	priced, err := repo.Create(ctx, items.CreateItemRequest{
		Name: uniqueItemName("BATCH PRICED"), IMPACode: &codeA, DefaultUnitID: &unitID,
	}, seedUserID)
	require.NoError(t, err)
	cheap, dear, gone := txVendor(t, ctx, tx, true), txVendor(t, ctx, tx, true), txVendor(t, ctx, tx, true)
	for _, v := range []struct {
		id   int64
		cost string
	}{{dear, "300"}, {cheap, "200"}, {gone, "100"}} {
		_, err := repo.AddVendor(ctx, priced.ID, items.AddVendorToItemRequest{VendorID: v.id, CostPrice: &v.cost}, seedUserID)
		require.NoError(t, err)
	}
	// The cheapest vendor leaves, next prices.
	_, err = tx.Exec(ctx, `UPDATE vendors SET is_active = FALSE WHERE id = $1`, gone)
	require.NoError(t, err)

	retired, err := repo.Create(ctx, items.CreateItemRequest{
		Name: fmt.Sprintf("Barang Pensiun QQZX%dRET", nonce), IMPACode: &codeOld,
	}, seedUserID)
	require.NoError(t, err)
	_, err = repo.Update(ctx, retired.ID, items.UpdateItemRequest{Name: retired.Name, IMPACode: &codeOld, IsActive: false}, seedUserID)
	require.NoError(t, err)

	bare, err := repo.Create(ctx, items.CreateItemRequest{Name: uniqueItemName("BATCH BARE"), IMPACode: &codeBare}, seedUserID)
	require.NoError(t, err)
	byName, err := repo.Create(ctx, items.CreateItemRequest{Name: fmt.Sprintf("Kunci Pas QQZX%sNAME", testutil.LetterTag(nonce))}, seedUserID)
	require.NoError(t, err)

	rows := []items.MatchRowInput{
		{IMPACode: "  " + strings.ToUpper(codeA) + " ", Name: byName.Name, Qty: 1},
		{IMPACode: codeA, Name: "apa saja", Qty: 2},
		{IMPACode: codeOld, Name: fmt.Sprintf("ZZQV%dKOSONG", nonce), Qty: 3},
		{Name: byName.Name, Qty: 4},
		{Name: "  " + strings.ToLower(byName.Name), Qty: 5},
		{Name: fmt.Sprintf("ZZQV%dTIDAKADA", nonce), Qty: 6},
		{IMPACode: codeBare, Qty: 7},
		{Name: retired.Name, Qty: 8},
		{IMPACode: codeMiss, Qty: 9},
		// An unknown code never falls back.
		{IMPACode: codeNew, Name: byName.Name, Qty: 10},
	}

	n := 0
	counted := items.NewRepo(countingTx{Tx: tx, n: &n}, testutil.Store(t))
	out, err := counted.MatchRows(ctx, items.MatchRowsRequest{Rows: rows}, 0.5, seedUserID)
	require.NoError(t, err)
	assert.Equal(t, 6, n, "a single split, history, IMPA, catalog, name and price statement")
	require.Len(t, out, len(rows))

	cost := "200.00"
	pricedMatch := &items.MatchedItemWithVendor{
		ItemID: priced.ID, ItemName: priced.Name, IMPACode: priced.IMPACode,
		DefaultUnitID: &unitID, DefaultUnitCode: &unitCode,
		VendorID: &cheap, CostPrice: &cost,
	}
	for i := range 2 {
		require.NotNil(t, out[i].Matched, "row %d", i)
		got := *out[i].Matched
		assert.NotNil(t, got.VendorProductID, "row %d link", i)
		assert.NotNil(t, got.VendorName, "row %d vendor name", i)
		got.VendorProductID, got.VendorName = nil, nil
		assert.Equal(t, *pricedMatch, got, "row %d", i)
		assert.Equal(t, float32(1), out[i].Confidence, "row %d", i)
		assert.Equal(t, "IMPA_EXACT", out[i].Source, "row %d", i)
	}
	assert.Equal(t, out[0].Matched.VendorProductID, out[1].Matched.VendorProductID)

	for _, i := range []int{3, 4} {
		require.NotNil(t, out[i].Matched, "row %d", i)
		assert.Equal(t, byName.ID, out[i].Matched.ItemID, "row %d", i)
		assert.Nil(t, out[i].Matched.VendorID, "row %d has no vendor", i)
		assert.NotEqual(t, "NONE", out[i].Source, "row %d", i)
		assert.Positive(t, out[i].Confidence, "row %d", i)
	}
	assert.Equal(t, out[3].Confidence, out[4].Confidence)
	assert.Equal(t, out[3].Source, out[4].Source)

	require.NotNil(t, out[6].Matched)
	assert.Equal(t, items.MatchedItemWithVendor{ItemID: bare.ID, ItemName: bare.Name, IMPACode: bare.IMPACode}, *out[6].Matched)
	assert.Equal(t, "IMPA_EXACT", out[6].Source)

	// Echo is the stored 6-digit form.
	echo := append([]items.MatchRowInput(nil), rows...)
	echo[0].IMPACode = codeA
	for _, i := range []int{2, 5, 7, 8, 9} {
		// An unmatched row names its product.
		assert.Equal(t, items.MatchRowResult{Index: i, Requested: echo[i], Source: "NONE", NewName: echo[i].Name}, out[i], "row %d", i)
	}
	for i, r := range out {
		assert.Equal(t, i, r.Index)
		assert.Equal(t, echo[i], r.Requested)
	}
}

// A repeated new code creates a single item.
func TestRepo_MatchRows_NewIMPACreatedOnce(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	repo := items.NewRepo(tx, testutil.Store(t))
	code := uniqueIMPA(t)
	rows := []items.MatchRowInput{
		{IMPACode: code, Name: uniqueItemName("BATCH NEW CODE"), Qty: 1},
		{IMPACode: " " + strings.ToUpper(code), Name: "nama lain", Qty: 2},
	}
	out, err := repo.MatchRows(ctx, items.MatchRowsRequest{Rows: rows, AutoCreate: true}, 0.99, seedUserID)
	require.NoError(t, err)
	require.Len(t, out, 2)
	for i, r := range out {
		require.NotNil(t, r.Matched, "row %d", i)
		assert.Equal(t, "CREATED", r.Source, "row %d", i)
		require.NotNil(t, r.Matched.IMPACode, "row %d", i)
		assert.True(t, strings.EqualFold(code, *r.Matched.IMPACode), "row %d code", i)
	}
	assert.Equal(t, out[0].Matched.ItemID, out[1].Matched.ItemID)
	assert.Equal(t, rows[0].Name, out[1].Matched.ItemName, "the first row names the item")
}

// Statements stay per chunk.
func TestRepo_MatchRows_StatementsPerChunk(t *testing.T) {
	nonce := time.Now().UnixNano()
	misses := func(n int) []items.MatchRowInput {
		rows := make([]items.MatchRowInput, n)
		for i := range rows {
			rows[i] = items.MatchRowInput{IMPACode: uniqueIMPA(t), Name: fmt.Sprintf("ZZQV%03dX%dMISS", i, nonce), Qty: 1}
		}
		return rows
	}
	cases := []struct {
		name string
		rows []items.MatchRowInput
		want int
	}{
		// Coded misses skip the name statement.
		{"single chunk of misses", misses(3), 3},
		// A single catalog read per import.
		{"no codes", []items.MatchRowInput{{Name: fmt.Sprintf("ZZQV%dSOLO", nonce)}}, 4},
		// Nameless rows skip the history statement.
		{"nameless codes", []items.MatchRowInput{{IMPACode: uniqueIMPA(t)}}, 2},
		{"misses over 5 chunks", misses(items.MaxMatchRows), 15},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			n := 0
			repo := items.NewRepo(countingTx{Tx: tx, n: &n}, testutil.Store(t))
			out, err := repo.MatchRows(ctx, items.MatchRowsRequest{Rows: c.rows}, 0.99, seedUserID)
			require.NoError(t, err)
			require.Len(t, out, len(c.rows))
			assert.Equal(t, c.want, n)
		})
	}
}

// A broken stream errors, never misses.
func TestRepo_MatchRows_BrokenStreamIsAnError(t *testing.T) {
	// Split, history, IMPA, catalog, name, create, price.
	cases := []struct {
		name string
		skip int
		want string
	}{
		{"split stream", 0, "split rows 0-1"},
		{"history stream", 1, "match rows 0-1 by history"},
		{"IMPA stream", 2, "match rows 0-1 by IMPA"},
		{"catalog stream", 3, "match rows 0-1 by name"},
		{"name stream", 4, "match rows 0-1 by name"},
		{"create stream", 5, "create row 1"},
		{"price stream", 6, "price rows 0-1"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			store := testutil.Store(t)
			code := uniqueIMPA(t)
			_, err := items.NewRepo(tx, store).Create(ctx,
				items.CreateItemRequest{Name: uniqueItemName("BROKEN"), IMPACode: &code}, seedUserID)
			require.NoError(t, err)

			b := &testutil.BrokenStreamExec{Inner: tx, Skip: c.skip}
			repo := items.NewRepo(brokenTx{Tx: tx, b: b}, store)
			req := items.MatchRowsRequest{AutoCreate: true, Rows: []items.MatchRowInput{
				{IMPACode: code, Name: "apa saja", Qty: 1},
				{Name: uniqueItemName("BROKEN NEW"), Qty: 1},
			}}
			_, err = repo.MatchRows(ctx, req, 0.99, seedUserID)
			require.ErrorIs(t, err, testutil.ErrFake)
			assert.NotErrorIs(t, err, items.ErrNotFound)
			assert.Contains(t, err.Error(), c.want)
		})
	}
}
