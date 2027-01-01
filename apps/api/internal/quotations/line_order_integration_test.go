package quotations_test

import (
	"context"
	"fmt"
	"math/rand"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// named offers under a request name.
func named(name string) quotations.CreateItem {
	l := offered()
	l.RequestedName = name
	return l
}

// order reads names, checks numbering.
func order(ctx context.Context, repo *quotations.Repo, id int64) ([]string, error) {
	d, err := repo.GetDetail(ctx, id)
	if err != nil {
		return nil, err
	}
	names := []string{}
	for i, it := range d.Items {
		if int(it.LineNumber) != i+1 {
			return nil, fmt.Errorf("line %d is numbered %d", i+1, it.LineNumber)
		}
		if it.ItemType == "shipping" {
			if i != len(d.Items)-1 {
				return nil, fmt.Errorf("shipping sits at %d", i+1)
			}
			continue
		}
		names = append(names, it.RequestedName)
	}
	return names, nil
}

// lineID finds a line by name.
func lineID(t *testing.T, ctx context.Context, repo *quotations.Repo, id int64, name string) int64 {
	t.Helper()
	return lineNamed(t, ctx, repo, id, name).ID
}

func lineNamed(t *testing.T, ctx context.Context, repo *quotations.Repo, id int64, name string) quotations.QuotationItem {
	t.Helper()
	d, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)
	for _, it := range d.Items {
		if it.RequestedName == name {
			return it
		}
	}
	t.Fatalf("no line %s", name)
	return quotations.QuotationItem{}
}

// shippedDraft has lines and shipping.
func shippedDraft(t *testing.T, ctx context.Context, repo *quotations.Repo, names ...string) int64 {
	t.Helper()
	items := make([]quotations.CreateItem, len(names))
	for i, n := range names {
		items[i] = named(n)
	}
	id := createWith(t, ctx, repo, items...)
	d, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)
	require.Equal(t, "shipping", d.Items[len(d.Items)-1].ItemType)
	return id
}

// claimAndSave claims, then saves.
func claimAndSave(ctx context.Context, repo *quotations.Repo, id, line int64, l quotations.CreateItem, user int64) error {
	if _, err := repo.Lock(ctx, id, part(line), user); err != nil {
		return err
	}
	if err := repo.UpdateLine(ctx, id, line, l, user); err != nil {
		return err
	}
	return repo.Unlock(ctx, id, part(line), user)
}

func TestAddLines_BeforeLine(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	id := shippedDraft(t, ctx, repo, "A", "B", "C")
	b := lineID(t, ctx, repo, id, "B")
	_, err := repo.AddLines(ctx, id, []quotations.CreateItem{named("X"), named("Y")}, &b, seedUserID)
	require.NoError(t, err)
	got, err := order(ctx, repo, id)
	require.NoError(t, err)
	assert.Equal(t, []string{"A", "X", "Y", "B", "C"}, got)

	other := shippedDraft(t, ctx, repo, "Z")
	foreign := lineID(t, ctx, repo, other, "Z")
	d, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)
	for name, before := range map[string]int64{
		"another quotation": foreign, "shipping": d.Items[len(d.Items)-1].ID, "missing": 999999999,
	} {
		t.Run(name, func(t *testing.T) {
			sp, err := tx.Begin(ctx)
			require.NoError(t, err)
			defer func() { _ = sp.Rollback(ctx) }()
			_, err = quotations.NewRepo(sp, testutil.Store(t)).AddLines(ctx, id, []quotations.CreateItem{named("N")}, &before, seedUserID)
			status, _, _ := errCode(err)
			assert.Contains(t, []int{404, 422}, status)
		})
	}
}

func TestMoveLine(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	id := shippedDraft(t, ctx, repo, "A", "B", "C", "D")
	for _, tc := range []struct {
		line string
		to   int32
		want string
	}{
		{"D", 2, "A D B C"}, {"A", 4, "D B C A"}, {"B", 2, "D B C A"}, {"C", 1, "C D B A"},
	} {
		require.NoError(t, repo.MoveLine(ctx, id, lineID(t, ctx, repo, id, tc.line), tc.to, seedUserID))
		got, err := order(ctx, repo, id)
		require.NoError(t, err)
		assert.Equal(t, tc.want, strings.Join(got, " "))
	}

	for _, to := range []int32{0, -1, 5} {
		t.Run(fmt.Sprint("refused ", to), func(t *testing.T) {
			sp, err := tx.Begin(ctx)
			require.NoError(t, err)
			defer func() { _ = sp.Rollback(ctx) }()
			err = quotations.NewRepo(sp, testutil.Store(t)).MoveLine(ctx, id, lineID(t, ctx, repo, id, "A"), to, seedUserID)
			assert.Equal(t, "Nomor harus antara 1 dan 4.", detailError(t, err))
		})
	}

	require.NoError(t, repo.ChangeStatus(ctx, id, quotations.StatusSent, nil, seedUserID))
	err := repo.MoveLine(ctx, id, lineID(t, ctx, repo, id, "A"), 1, seedUserID)
	status, _, _ := errCode(err)
	assert.Contains(t, []int{409, 422}, status, "a sent quotation keeps its order")
}

// Random edits match a slice.
func TestProperty_LineOrder(t *testing.T) {
	ctx, repo, _ := newRepo(t)
	rng := rand.New(rand.NewSource(150))
	for run := range 8 {
		want := []string{"A", "B", "C"}
		id := shippedDraft(t, ctx, repo, want...)
		for step := range 15 {
			at := rng.Intn(len(want))
			line := lineID(t, ctx, repo, id, want[at])
			switch op := rng.Intn(4); {
			case op == 0:
				n := fmt.Sprintf("N%d", step)
				_, err := repo.AddLines(ctx, id, []quotations.CreateItem{named(n)}, &line, seedUserID)
				require.NoError(t, err)
				want = slices.Insert(want, at, n)
			case op == 1 && len(want) > 2:
				require.NoError(t, repo.DeleteLine(ctx, id, line, seedUserID))
				want = slices.Delete(want, at, at+1)
			default:
				to, n := rng.Intn(len(want)), want[at]
				require.NoError(t, repo.MoveLine(ctx, id, line, int32(to+1), seedUserID))
				want = slices.Insert(slices.Delete(want, at, at+1), to, n)
			}
			got, err := order(ctx, repo, id)
			require.NoError(t, err)
			require.Equal(t, want, got, "run %d step %d", run, step)
		}
	}
}

func TestMutation_PlaceLines(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	id := shippedDraft(t, ctx, repo, "A", "B", "C", "D")
	c, a := lineID(t, ctx, repo, id, "C"), lineID(t, ctx, repo, id, "A")
	testutil.KillMutants(t, ctx, tx, "fn_quotation_place_lines.sql", []testutil.Mutant{
		{"position off by one", "1:p_position - 1", "1:p_position"},
		{"drops the tail", "v_rest[p_position:]", "v_rest[p_position + 1:]"},
		{"keeps the moved line", "AND id <> ALL (p_ids)", ""},
		{"forgets shipping", "item_type = 'shipping'", "item_type = 'none'"},
	}, func(ctx context.Context, sp pgx.Tx) bool {
		r := quotations.NewRepo(sp, testutil.Store(t))
		if r.MoveLine(ctx, id, c, 2, seedUserID) != nil {
			return true
		}
		// Later steps close a gap.
		if got, err := order(ctx, r, id); err != nil || strings.Join(got, " ") != "A C B D" {
			return true
		}
		if _, err := r.AddLines(ctx, id, []quotations.CreateItem{named("X")}, &a, seedUserID); err != nil {
			return true
		}
		if r.DeleteLine(ctx, id, a, seedUserID) != nil {
			return true
		}
		got, err := order(ctx, r, id)
		return err != nil || strings.Join(got, " ") != "X C B D"
	})
}

// A sent gap ends in the revision.
func TestRevise_ClosesNumberGap(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	id := shippedDraft(t, ctx, repo, "A", "B")
	require.NoError(t, repo.ChangeStatus(ctx, id, quotations.StatusSent, nil, seedUserID))
	_, err := tx.Exec(ctx, `UPDATE quotation_items SET line_number = line_number + 5
		WHERE quotation_id = $1 AND line_number > 1`, id)
	require.NoError(t, err)
	rev, err := repo.Revise(ctx, id, nil, seedUserID)
	require.NoError(t, err)
	got, err := order(ctx, repo, rev)
	require.NoError(t, err)
	assert.Equal(t, []string{"A", "B"}, got)
}

func TestInternalNote(t *testing.T) {
	ctx, repo, _ := newRepo(t)
	note, blank := "Beli di toko langganan", ""
	l := named("A")
	l.InternalNote = &note
	id := createWith(t, ctx, repo, l)
	line := lineNamed(t, ctx, repo, id, "A")
	assert.Equal(t, &note, line.InternalNote)

	require.NoError(t, claimAndSave(ctx, repo, id, line.ID, named("A"), seedUserID))
	assert.Equal(t, &note, lineNamed(t, ctx, repo, id, "A").InternalNote, "absent keeps")

	require.NoError(t, repo.ChangeStatus(ctx, id, quotations.StatusSent, nil, seedUserID))
	rev, err := repo.Revise(ctx, id, nil, seedUserID)
	require.NoError(t, err)
	copied := lineNamed(t, ctx, repo, rev, "A")
	assert.Equal(t, &note, copied.InternalNote, "a revision keeps it")

	l.InternalNote = &blank
	require.NoError(t, claimAndSave(ctx, repo, rev, copied.ID, l, seedUserID))
	assert.Nil(t, lineNamed(t, ctx, repo, rev, "A").InternalNote, "blank clears")
}

// Names follow people, not totals.
func TestLineAuthors(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	budi, siti := newEditor(t, ctx, tx, "Budi"), newEditor(t, ctx, tx, "Siti")
	id := shippedDraft(t, ctx, repo, "A", "B")
	_, err := repo.AddLines(ctx, id, []quotations.CreateItem{named("C")}, nil, budi)
	require.NoError(t, err)

	c := lineNamed(t, ctx, repo, id, "C")
	assert.Equal(t, "Budi", c.CreatedByName)
	assert.Nil(t, c.EditedByName)

	require.NoError(t, claimAndSave(ctx, repo, id, c.ID, named("C"), siti))
	require.NoError(t, repo.SetLineOffer(ctx, id, lineID(t, ctx, repo, id, "A"), false, budi))
	require.NoError(t, repo.SetLineCheck(ctx, id, lineID(t, ctx, repo, id, "B"), false, siti))
	require.NoError(t, repo.MoveLine(ctx, id, c.ID, 1, budi))

	editor := func(q int64, name string) string {
		if by := lineNamed(t, ctx, repo, q, name).EditedByName; by != nil {
			return *by
		}
		return ""
	}
	assert.Equal(t, "Siti", editor(id, "C"), "moving is no edit")
	assert.Equal(t, "Budi", editor(id, "A"))
	assert.Empty(t, editor(id, "B"), "a check is no edit")

	require.NoError(t, repo.SetLineCheck(ctx, id, lineID(t, ctx, repo, id, "B"), true, siti))
	require.NoError(t, repo.ChangeStatus(ctx, id, quotations.StatusSent, nil, seedUserID))
	rev, err := repo.Revise(ctx, id, nil, seedUserID)
	require.NoError(t, err)
	assert.Equal(t, "Budi", lineNamed(t, ctx, repo, rev, "C").CreatedByName)
	assert.Equal(t, "Siti", editor(rev, "C"), "a revision keeps the names")
}
