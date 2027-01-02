package vendors_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/vendors"
)

func TestRepo_ErrorPaths(t *testing.T) {
	store := testutil.Store(t)
	r := vendors.NewRepo(testutil.FakeExec{}, store)
	ctx := context.Background()

	_, err := r.List(ctx, vendors.ListFilter{Limit: 10})
	assert.ErrorIs(t, err, testutil.ErrFake)

	_, err = r.GetByID(ctx, 1)
	assert.ErrorIs(t, err, testutil.ErrFake)

	_, err = r.Create(ctx, vendors.CreateVendorRequest{StoreURL: storeLink, Name: "x"}, 1)
	assert.ErrorIs(t, err, testutil.ErrFake)

	_, err = r.ListItems(ctx, 1, vendors.ItemPage{Limit: 5})
	assert.ErrorIs(t, err, testutil.ErrFake)
}
