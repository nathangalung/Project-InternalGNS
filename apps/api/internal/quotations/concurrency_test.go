package quotations_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/items"
	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Parallel creates get distinct numbers.
func TestRepo_ConcurrentCreatesGetDistinctNumbers(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	require.NoError(t, testutil.ResetQuotationDomain(ctx, pool))
	t.Cleanup(func() { _ = testutil.ResetQuotationDomain(ctx, pool) })
	repo := quotations.NewRepo(pool, testutil.Store(t))

	const n = 8
	ids := make([]int64, n)
	errs := make([]error, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			ids[i], errs[i] = repo.Create(ctx, sampleCreate(), seedUserID)
		})
	}
	wg.Wait()

	seen := map[string]int64{}
	for i := range n {
		require.NoError(t, errs[i])
		d, err := repo.GetDetail(ctx, ids[i])
		require.NoError(t, err)
		if prev, dup := seen[d.QuotationNo]; dup {
			t.Fatalf("quotations %d and %d share number %s", prev, ids[i], d.QuotationNo)
		}
		seen[d.QuotationNo] = ids[i]
	}
	assert.Len(t, seen, n)
}

// A contact change waits for send.
func TestRepo_UpdateContactRacingSend(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	require.NoError(t, testutil.ResetQuotationDomain(ctx, pool))
	t.Cleanup(func() { _ = testutil.ResetQuotationDomain(ctx, pool) })
	repo := quotations.NewRepo(pool, testutil.Store(t))
	id, err := repo.Create(ctx, sampleCreate(), seedUserID)
	require.NoError(t, err)

	sender, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = sender.Rollback(ctx) }()
	_, err = sender.Exec(ctx, `UPDATE quotations SET status = 'sent' WHERE id = $1`, id)
	require.NoError(t, err)

	done := make(chan error, 1)
	go func() { done <- repo.UpdateContact(ctx, id, seedContactID, seedUserID) }()
	err = commitOnceBlocking(t, ctx, sender, done)
	assert.ErrorIs(t, err, quotations.ErrContactLocked)
}

// commitOnceBlocking commits once done waits.
func commitOnceBlocking(t *testing.T, ctx context.Context, tx pgx.Tx, done <-chan error) error {
	t.Helper()
	var pid int32
	require.NoError(t, tx.QueryRow(ctx, "SELECT pg_backend_pid()").Scan(&pid))
	require.Eventually(t, func() bool {
		var waiting bool
		_ = testutil.Pool(t).QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
		return waiting
	}, 5*time.Second, 10*time.Millisecond, "the second write waits for the first")
	require.NoError(t, tx.Commit(ctx))
	select {
	case err := <-done:
		return err
	case <-time.After(5 * time.Second):
		t.Fatal("the second write never finished")
		return nil
	}
}

// committedOffer is a draft others see.
func committedOffer(t *testing.T, ctx context.Context, name string) (item, id int64, version int32) {
	t.Helper()
	pool := testutil.Pool(t)
	clean := testutil.NewCleaner(t)
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	item, id, version = draftOffering(t, ctx, tx, name)
	require.NoError(t, tx.Commit(ctx))
	clean.Item(item)
	clean.Quotation(id)
	return item, id, version
}

// A send and a rename queue.
func TestSend_RacingRename(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	store := testutil.Store(t)
	send := func(r *quotations.Repo, id int64, seen int32) error {
		return r.AtVersion(ctx, id, seen, func(r *quotations.Repo) error {
			return r.ChangeStatus(ctx, id, quotations.StatusSent, nil, seedUserID)
		})
	}

	t.Run("a rename under way makes the send stale", func(t *testing.T) {
		item, id, seen := committedOffer(t, ctx, "Tali Uji Serentak")
		rename, err := pool.Begin(ctx)
		require.NoError(t, err)
		defer func() { _ = rename.Rollback(ctx) }()
		_, err = items.NewRepo(rename, store).Rename(ctx, item, "Rantai Uji Serentak", seedUserID)
		require.NoError(t, err)

		done := make(chan error, 1)
		go func() { done <- send(quotations.NewRepo(pool, store), id, seen) }()
		assert.ErrorIs(t, commitOnceBlocking(t, ctx, rename, done), quotations.ErrVersionMismatch)
		d, err := quotations.NewRepo(pool, store).GetDetail(ctx, id)
		require.NoError(t, err)
		assert.Equal(t, quotations.StatusDraft, d.Status)
	})

	t.Run("a send under way keeps the name and version", func(t *testing.T) {
		item, id, seen := committedOffer(t, ctx, "Tali Uji Dikirim")
		sender, err := pool.Begin(ctx)
		require.NoError(t, err)
		defer func() { _ = sender.Rollback(ctx) }()
		inSend := quotations.NewRepo(sender, store)
		require.NoError(t, send(inSend, id, seen))
		sent, err := inSend.RowVersion(ctx, id)
		require.NoError(t, err)

		done := make(chan error, 1)
		go func() {
			_, err := items.NewRepo(pool, store).Rename(ctx, item, "Rantai Uji Dikirim", seedUserID)
			done <- err
		}()
		require.NoError(t, commitOnceBlocking(t, ctx, sender, done))
		d, err := quotations.NewRepo(pool, store).GetDetail(ctx, id)
		require.NoError(t, err)
		assert.Equal(t, sent, d.RowVersion, "the sent quotation is not touched")
		require.NotNil(t, d.Items[0].OfferedName)
		assert.Equal(t, "Tali Uji Dikirim", *d.Items[0].OfferedName)
	})
}

// The first claim wins.
func TestLock_RacingUsers(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	repo := quotations.NewRepo(pool, testutil.Store(t))
	budi := committedEditor(t, "Budi")
	cases := []struct {
		name   string
		before func(t *testing.T, id int64)
		second func(ctx context.Context, id int64, part string, userID int64) (time.Time, error)
	}{
		{"2 claims", func(*testing.T, int64) {}, repo.Lock},
		{"a claim and the renewal of a lapsed claim", func(t *testing.T, id int64) {
			_, err := repo.Lock(ctx, id, "header", seedUserID)
			require.NoError(t, err)
			_, err = pool.Exec(ctx, `UPDATE quotation_edit_locks SET expires_at = NOW() - interval '1 second'
				WHERE quotation_id = $1`, id)
			require.NoError(t, err)
		}, repo.RenewLock},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, id, _ := committedOffer(t, ctx, "Tali Uji Klaim")
			tc.before(t, id)
			first, err := pool.Begin(ctx)
			require.NoError(t, err)
			defer func() { _ = first.Rollback(ctx) }()
			_, err = quotations.NewRepo(first, testutil.Store(t)).Lock(ctx, id, "header", budi)
			require.NoError(t, err)

			done := make(chan error, 1)
			go func() {
				_, err := tc.second(ctx, id, "header", seedUserID)
				done <- err
			}()
			status, code, detail := errCode(commitOnceBlocking(t, ctx, first, done))
			assert.Equal(t, 409, status)
			assert.Equal(t, httperr.EditLockedCode, code)
			assert.Equal(t, "Sedang diubah oleh Budi.", detail)
			locks, err := repo.EditLocks(ctx, id)
			require.NoError(t, err)
			require.Len(t, locks, 1)
			assert.Equal(t, budi, locks[0].UserID)
		})
	}
}
