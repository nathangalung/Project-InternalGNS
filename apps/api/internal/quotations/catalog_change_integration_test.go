package quotations_test

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/live"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// The owner sends what was read.
func TestSend_RefusedOnceOfferedProductChanged(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	store := testutil.Store(t)
	repo, catalog := quotations.NewRepo(tx, store), items.NewRepo(tx, store)
	code := testutil.UniqueIMPA(t)
	unit := testutil.FixtureUnitID
	save := func(r items.UpdateItemRequest) func(int64) error {
		return func(id int64) error {
			r.DefaultUnitID, r.IsActive = &unit, true
			_, err := catalog.Update(ctx, id, r, seedUserID)
			return err
		}
	}
	cases := []struct {
		name   string
		change func(itemID int64) error
		want   error
	}{
		{"renamed", func(id int64) error {
			_, err := catalog.Rename(ctx, id, "Rantai Uji Kirim", seedUserID)
			return err
		}, quotations.ErrVersionMismatch},
		{"another code", save(items.UpdateItemRequest{Name: "Tali Uji Kirim", IMPACode: &code}), quotations.ErrVersionMismatch},
		{"only the description", save(items.UpdateItemRequest{Name: "Tali Uji Kirim", Description: new("Panjang 10 meter")}), nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			item, id, seen := draftOffering(t, ctx, tx, "Tali Uji Kirim")
			require.NoError(t, tc.change(item))
			err := repo.AtVersion(ctx, id, seen, func(r *quotations.Repo) error {
				return r.ChangeStatus(ctx, id, quotations.StatusSent, nil, seedUserID)
			})
			assert.ErrorIs(t, err, tc.want)
		})
	}

	t.Run("a sent quotation stays", func(t *testing.T) {
		item, id, _ := draftOffering(t, ctx, tx, "Tali Uji Terkirim")
		require.NoError(t, repo.ChangeStatus(ctx, id, quotations.StatusSent, nil, seedUserID))
		before, err := repo.RowVersion(ctx, id)
		require.NoError(t, err)
		_, err = catalog.Rename(ctx, item, "Rantai Uji Terkirim", seedUserID)
		require.NoError(t, err)
		after, err := repo.RowVersion(ctx, id)
		require.NoError(t, err)
		assert.Equal(t, before, after)
	})
}

// draftOffering offers a new product.
func draftOffering(t *testing.T, ctx context.Context, tx pgx.Tx, name string) (item, id int64, version int32) {
	t.Helper()
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO items (name, default_unit_id, created_by, updated_by)
		VALUES ($1, $2, 1, 1) RETURNING id`, name, testutil.FixtureUnitID).Scan(&item))
	line := quotations.CreateItem{
		RequestedName: name, Qty: "1", UnitID: testutil.FixtureUnitID,
		SellingPrice: "10000", OfferedItemID: &item, CostPrice: new("6000"),
	}
	req := sampleCreate()
	req.ValidityDays = testutil.Validity()
	// 2 lines bump it once.
	req.Items = testutil.OfferLines(t, ctx, tx, []quotations.CreateItem{line, line})
	repo := quotations.NewRepo(tx, testutil.Store(t))
	id, err := repo.Create(ctx, req, seedUserID)
	require.NoError(t, err)
	version, err = repo.RowVersion(ctx, id)
	require.NoError(t, err)
	return item, id, version
}

// Open drafts read the catalog live.
func TestRename_ReachesOpenDraft(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	pool := testutil.Pool(t)
	item, id, _ := committedOffer(t, ctx, "Tali Uji Terbuka")
	conn, err := pool.Acquire(ctx)
	require.NoError(t, err)
	defer conn.Release()
	_, err = conn.Exec(ctx, "LISTEN "+live.Channel)
	require.NoError(t, err)
	defer func() { _, _ = conn.Exec(context.Background(), "UNLISTEN *") }()

	_, err = items.NewRepo(pool, testutil.Store(t)).Rename(ctx, item, "Rantai Uji Terbuka", seedUserID)
	require.NoError(t, err)
	n, err := conn.Conn().WaitForNotification(ctx)
	require.NoError(t, err)
	ev, ok := live.Parse(n.Payload)
	require.True(t, ok)
	assert.Equal(t, live.Event{QuotationID: id, Kind: "lines", UserID: seedUserID}, ev)
}
