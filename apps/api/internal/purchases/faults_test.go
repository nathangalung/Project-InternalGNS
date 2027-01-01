package purchases_test

import (
	"context"
	"net/http"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Every route answers 500.
func TestHandler_DatabaseDown(t *testing.T) {
	srv := testutil.FaultyServer(t, seedUser, func(r chi.Router, d deps.Deps) {
		r.Mount("/purchases", purchases.Routes(d))
	})
	v := int32(1)
	valid := purchaseInput(1, "2026-12-01", "0", line(1, "1", "1", 0))
	reason := "Uji"
	for _, c := range []struct {
		method, path string
		body         any
		ifMatch      *int32
	}{
		{http.MethodGet, "/purchases", nil, nil},
		{http.MethodGet, "/purchases/needs", nil, nil},
		{http.MethodGet, "/purchases/by-po/1", nil, nil},
		{http.MethodGet, "/purchases/by-po", nil, nil},
		{http.MethodGet, "/purchases/1", nil, nil},
		{http.MethodGet, "/purchases/1/history", nil, nil},
		{http.MethodPost, "/purchases", valid, nil},
		{http.MethodPut, "/purchases/1", valid, &v},
		{http.MethodPatch, "/purchases/1/status", purchases.StatusInput{To: purchases.StatusCancelled, Reason: &reason}, &v},
		{http.MethodPost, "/purchases/1/lines/1/to-stock", purchases.MoveToStockInput{Qty: "1"}, &v},
	} {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			code, p := call(t, srv, c.method, c.path, c.body, c.ifMatch, nil)
			assert.Equal(t, http.StatusInternalServerError, code)
			assert.Equal(t, "Server sedang bermasalah. Coba lagi sebentar lagi.", p.Detail)
		})
	}
}

// Read steps report failures.
func TestRepo_ReadFaults(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Gagal Uji", Qty: "2", Price: "2000", Cost: "1000"})
	id, err := repoOf(t, tx).Save(ctx, 0, 0, purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(f.items[0], "1", "1", f.lines[0])), seedUser)
	require.NoError(t, err)
	reads := map[string]func(*purchases.Repo) error{
		"list": func(r *purchases.Repo) error {
			_, _, err := r.List(ctx, purchases.ListFilter{})
			return err
		},
		"needs": func(r *purchases.Repo) error {
			_, _, err := r.Needs(ctx, purchases.NeedFilter{PoID: &f.po})
			return err
		},
		"get": func(r *purchases.Repo) error {
			_, err := r.Get(ctx, id)
			return err
		},
		"history": func(r *purchases.Repo) error {
			_, err := r.History(ctx, id)
			return err
		},
		"orders": func(r *purchases.Repo) error {
			_, _, err := r.ListByPO(ctx, purchases.PoProgressFilter{})
			return err
		},
		"by po": func(r *purchases.Repo) error {
			_, err := r.ByPO(ctx, f.po)
			return err
		},
	}
	for name, read := range reads {
		t.Run(name, func(t *testing.T) {
			require.NoError(t, read(repoOf(t, tx)), "the real read passes")
			for calls := 0; calls < 2; calls++ {
				exec := &testutil.CountingExec{Inner: tx, FailAfter: calls}
				assert.Error(t, read(repoOf(t, exec)), "fail after %d", calls)
			}
			// Only get streams 2 queries.
			streams := 1
			if name == "get" {
				streams = 2
			}
			for skip := range streams {
				exec := &testutil.BrokenStreamExec{Inner: tx, Skip: skip, RowsBefore: 1}
				assert.Error(t, read(repoOf(t, exec)), "broken stream after %d", skip)
			}
		})
	}
}

// Writes report a failed call.
func TestRepo_WriteFaults(t *testing.T) {
	r := repoOf(t, testutil.FakeExec{})
	ctx := context.Background()
	_, err := r.Save(ctx, 1, 0, purchases.Input{}, seedUser)
	assert.ErrorIs(t, err, testutil.ErrFake)
	err = r.ChangeStatus(ctx, 1, 0, purchases.StatusInput{}, seedUser)
	assert.ErrorIs(t, err, testutil.ErrFake)
	err = r.MoveToStock(ctx, 1, 1, 0, "1", seedUser)
	assert.ErrorIs(t, err, testutil.ErrFake)
}
