package quotations_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
)

// saveHeader claims the header, then saves.
func saveHeader(t *testing.T, ctx context.Context, repo *quotations.Repo, id int64, req quotations.HeaderRequest) error {
	t.Helper()
	_, err := repo.Lock(ctx, id, quotations.HeaderPart, seedUserID)
	require.NoError(t, err)
	return repo.UpdateHeader(ctx, id, req, seedUserID)
}

// saveLine claims a line, then saves.
func saveLine(t *testing.T, ctx context.Context, repo *quotations.Repo, id, lineID int64, item quotations.CreateItem) error {
	t.Helper()
	_, err := repo.Lock(ctx, id, part(lineID), seedUserID)
	require.NoError(t, err)
	return repo.UpdateLine(ctx, id, lineID, item, seedUserID)
}

// Header and line saves bump versions.
func TestLiveSaves_BumpTheVersion(t *testing.T) {
	ctx, repo, _ := newRepo(t)
	q := newLiveDraft(t, ctx, repo)
	before := version(t, ctx, repo, q.id)
	require.NoError(t, saveHeader(t, ctx, repo, q.id, quotations.HeaderRequest{DiscountPct: "5"}))
	header := version(t, ctx, repo, q.id)
	assert.Greater(t, header, before)
	line := offered()
	line.Qty = "9"
	require.NoError(t, saveLine(t, ctx, repo, q.id, q.lines[0], line))
	assert.Greater(t, version(t, ctx, repo, q.id), header)
}

// DB refuses out-of-range discounts.
func TestUpdateHeader_DiscountOutOfRangeIsTyped(t *testing.T) {
	cases := []struct {
		name     string
		discount string
	}{
		{"above 100", "150"},
		{"negative", "-5"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx, repo, _ := newRepo(t)
			id, err := repo.Create(ctx, sampleCreate(), seedUserID)
			require.NoError(t, err)
			err = saveHeader(t, ctx, repo, id, quotations.HeaderRequest{DiscountPct: c.discount})

			var pgErr *pgconn.PgError
			require.True(t, errors.As(err, &pgErr), "want a pg error, got %v", err)
			assert.Equal(t, "P0014", pgErr.Code)
			assert.True(t, strings.HasPrefix(pgErr.Message, "Diskon harus antara 0 dan 100"), pgErr.Message)
			e := httperr.FromDBErr(err)
			assert.Equal(t, http.StatusUnprocessableEntity, e.Status)
			assert.Equal(t, pgErr.Message, e.Detail)
		})
	}
}

// matchCount reads a learned count.
func matchCount(t *testing.T, ctx context.Context, tx pgx.Tx, text string) (int, int64) {
	t.Helper()
	var count int
	var itemID int64
	err := tx.QueryRow(ctx, `
		SELECT match_count, matched_item_id FROM item_request_matches
		WHERE LOWER(TRIM(request_text)) = LOWER(TRIM($1))`, text).Scan(&count, &itemID)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, 0
	}
	require.NoError(t, err)
	return count, itemID
}

func learnLine(name string, itemID int64, qty string) quotations.CreateItem {
	return quotations.CreateItem{
		RequestedItemID: new(itemID), RequestedName: name,
		Qty: qty, UnitID: seedUnitID, SellingPrice: "1000",
	}
}

func insertItem(t *testing.T, ctx context.Context, tx pgx.Tx, name string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO items (name, default_unit_id, created_by, updated_by)
		VALUES ($1, $2, $3, $3) RETURNING id`, name, seedUnitID, seedUserID).Scan(&id))
	return id
}

// Only new matches learn.
func TestLiveSaves_LearnOnlyNewMatches(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	stamp := time.Now().UnixNano()
	a := fmt.Sprintf("RESAVE LEARN A %d", stamp)
	b := fmt.Sprintf("RESAVE LEARN B %d", stamp)
	alt := insertItem(t, ctx, tx, a+" ALT")

	id := createWith(t, ctx, repo, learnLine(a, seedItemID, "1"))
	count, _ := matchCount(t, ctx, tx, a)
	require.Equal(t, 1, count)
	d, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)
	first := d.Items[0].ID

	save := func(item quotations.CreateItem) func() error {
		return func() error { return saveLine(t, ctx, repo, id, first, item) }
	}
	add := func(item quotations.CreateItem) func() error {
		return func() error {
			_, err := repo.AddLines(ctx, id, []quotations.CreateItem{item}, nil, seedUserID)
			return err
		}
	}
	steps := []struct {
		name  string
		write func() error
		wantA int
		itemA int64
		wantB int
	}{
		{"unchanged resave", save(learnLine(a, seedItemID, "1")), 1, seedItemID, 0},
		{"quantity edit only", save(learnLine(a, seedItemID, "4")), 1, seedItemID, 0},
		{"case and spacing only", save(learnLine("  "+strings.ToLower(a)+" ", seedItemID, "4")), 1, seedItemID, 0},
		{"header save", func() error {
			return saveHeader(t, ctx, repo, id, quotations.HeaderRequest{DiscountPct: "5"})
		}, 1, seedItemID, 0},
		{"new line learns", add(learnLine(b, seedItemID, "1")), 1, seedItemID, 1},
		{"added duplicate learns", add(learnLine(a, seedItemID, "2")), 2, seedItemID, 1},
		{"remap learns and moves the mapping", save(learnLine(a, alt, "4")), 3, alt, 1},
		{"remapped resave", save(learnLine(a, alt, "4")), 3, alt, 1},
	}
	for _, s := range steps {
		require.NoError(t, s.write(), s.name)
		count, item := matchCount(t, ctx, tx, a)
		assert.Equal(t, s.wantA, count, s.name)
		assert.Equal(t, s.itemA, item, s.name)
		count, _ = matchCount(t, ctx, tx, b)
		assert.Equal(t, s.wantB, count, s.name)
	}
}
