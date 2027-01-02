package items_test

import (
	"context"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/assetproxy"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// DB failures stay generic.
func TestHandler_DBFailureIsGenericProblem(t *testing.T) {
	srv := mountedSrv(t, testutil.FakeExec{})
	cases := []struct {
		name   string
		method string
		path   string
		body   any
	}{
		{"update", http.MethodPut, "/items/1", items.UpdateItemRequest{Name: "Gagal", IsActive: true}},
		{"add vendor", http.MethodPost, "/items/1/vendors", map[string]any{"vendorId": 1}},
		{"image upload url", http.MethodGet, "/items/1/image/upload-url?fileName=a.jpg", nil},
		{"image download url", http.MethodGet, "/items/1/image/download-url", nil},
		{"image add", http.MethodPost, "/items/1/images", assetproxy.KeyRequest{ObjectKey: "items/1/a.jpg"}},
		{"photo list", http.MethodGet, "/items/1/images", nil},
		// Import refuses to run without a tx.
		{"match rows without tx", http.MethodPost, "/items/match-rows",
			items.MatchRowsRequest{Rows: []items.MatchRowInput{{Name: "Baut"}}}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			res := doJSON(t, srv, c.method, c.path, c.body)
			defer res.Body.Close()
			testutil.AssertInternalProblem(t, res)
		})
	}
}

// Read fails after parent.
func TestHandler_SecondQueryFailure(t *testing.T) {
	it := createItem(t, items.CreateItemRequest{Name: uniqueItemName("FAULT")})
	id := itoa(it.ID)
	cases := []struct {
		name   string
		method string
		path   string
		body   any
	}{
		{"list data after count", http.MethodGet, "/items/?q=a", nil},
		{"vendors after parent", http.MethodGet, "/items/" + id + "/vendors", nil},
		{"price history after parent", http.MethodGet, "/items/" + id + "/price-history", nil},
		{"image add after parent", http.MethodPost, "/items/" + id + "/images",
			assetproxy.KeyRequest{ObjectKey: "items/" + id + "/a.jpg"}},
		{"photo list after parent", http.MethodGet, "/items/" + id + "/images", nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			exec := &testutil.CountingExec{Inner: testutil.Pool(t), FailAfter: 1}
			res := doJSON(t, mountedSrv(t, exec), c.method, c.path, c.body)
			defer res.Body.Close()
			testutil.AssertInternalProblem(t, res)
		})
	}
}

// Recheck failure is not inactive.
func TestRepo_AddVendor_RecheckFailureIsNotInactive(t *testing.T) {
	it := createItem(t, items.CreateItemRequest{Name: uniqueItemName("RECHECK")})
	vendorID := createVendor(t, false)
	exec := &testutil.CountingExec{Inner: testutil.Pool(t), FailAfter: 1}
	repo := items.NewRepo(exec, testutil.Store(t))

	_, err := repo.AddVendor(context.Background(), it.ID, items.AddVendorToItemRequest{VendorID: vendorID}, seedUserID)
	require.ErrorIs(t, err, testutil.ErrFake)
	assert.NotErrorIs(t, err, items.ErrVendorInactive)
	assert.NotErrorIs(t, err, items.ErrVendorNotFound)
}

// Import errors name their stage.
func TestRepo_MatchRows_FailureNamesStage(t *testing.T) {
	cases := []struct {
		budget int
		want   string
	}{
		{0, "lock product names"},
		{1, "split rows 0-1"},
		{2, "match rows 0-1 by history"},
		{3, "match rows 0-1 by IMPA"},
		{4, "match rows 0-1 by name"}, // catalog read
		{5, "match rows 0-1 by name"},
		{6, "create row 1"},
		{7, "price rows 0-1"},
	}
	for _, c := range cases {
		t.Run(c.want, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			store := testutil.Store(t)
			impa := uniqueIMPA(t)
			_, err := items.NewRepo(tx, store).Create(ctx,
				items.CreateItemRequest{Name: uniqueItemName("STAGE"), IMPACode: &impa}, seedUserID)
			require.NoError(t, err)

			left := c.budget
			repo := items.NewRepo(flakyTx{Tx: tx, left: &left}, store)
			req := items.MatchRowsRequest{AutoCreate: true, Rows: []items.MatchRowInput{
				{IMPACode: impa, Name: "apa saja", Qty: 1},
				{Name: uniqueItemName("STAGE NEW"), Qty: 1},
			}}
			_, err = repo.MatchRows(ctx, req, 0.99, seedUserID)
			require.ErrorIs(t, err, errFlaky)
			assert.Contains(t, err.Error(), c.want)
		})
	}
}

// Repo surfaces executor failures.
func TestRepo_WriteErrorPaths(t *testing.T) {
	r := items.NewRepo(testutil.FakeExec{}, testutil.Store(t))
	ctx := context.Background()
	cases := []struct {
		name string
		want error
		call func() error
	}{
		{"update", testutil.ErrFake, func() error {
			_, err := r.Update(ctx, 1, items.UpdateItemRequest{Name: "x"}, 1)
			return err
		}},
		{"add image", testutil.ErrFake, func() error { _, err := r.AddImage(ctx, 1, "items/1/a.jpg", 1); return err }},
		{"add vendor", testutil.ErrFake, func() error {
			_, err := r.AddVendor(ctx, 1, items.AddVendorToItemRequest{VendorID: 1}, 1)
			return err
		}},
		{"item meta", testutil.ErrFake, func() error { _, err := r.CatalogEntriesByIDs(ctx, []int64{1}, "", ""); return err }},
		{"match rows without tx", items.ErrNoTx, func() error {
			_, err := r.MatchRows(ctx, items.MatchRowsRequest{}, 0.5, 1)
			return err
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			assert.ErrorIs(t, c.call(), c.want)
		})
	}
}
