package quotations_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
)

// unchecked is an imported line.
func unchecked(line quotations.CreateItem) quotations.CreateItem {
	line.IsChecked = new(false)
	return line
}

// checkedOf reads each line's flag.
func checkedOf(t *testing.T, d quotations.QuotationDetail) map[int64]bool {
	t.Helper()
	out := map[int64]bool{}
	for _, it := range d.Items {
		if it.ItemType == "shipping" {
			assert.True(t, it.IsChecked, "shipping is always checked")
			continue
		}
		out[it.ID] = it.IsChecked
	}
	return out
}

// Absent means checked, false waits.
func TestLineCheck_InsertDefaults(t *testing.T) {
	ctx, repo, _ := newRepo(t)
	id := createWith(t, ctx, repo, offered(), unchecked(offered()))
	d, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)
	assert.Equal(t, []bool{true, false}, []bool{d.Items[0].IsChecked, d.Items[1].IsChecked})

	ids, err := repo.AddLines(ctx, id, []quotations.CreateItem{offered(), unchecked(offered())}, nil, seedUserID)
	require.NoError(t, err)
	d, err = repo.GetDetail(ctx, id)
	require.NoError(t, err)
	got := checkedOf(t, d)
	assert.True(t, got[ids[0]], "an added line is checked by default")
	assert.False(t, got[ids[1]])
}

// Sending waits for every check.
func TestLineCheck_SendGate(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	id := createWith(t, ctx, repo, offered(), unchecked(offered()), unchecked(noOffer()))
	d, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)

	err = attempt(t, ctx, tx, func() error {
		return repo.ChangeStatus(ctx, id, quotations.StatusSent, nil, seedUserID)
	})
	assert.Equal(t, "Ada 2 produk belum dicek. Tandai Sudah Dicek di setiap produk sebelum quotation dikirim.",
		detailError(t, err), "a line not offered counts too")

	for _, it := range d.Items[1:3] {
		require.NoError(t, repo.SetLineCheck(ctx, id, it.ID, true, seedUserID))
	}
	require.NoError(t, repo.ChangeStatus(ctx, id, quotations.StatusSent, nil, seedUserID))
}

// The toggle follows the offer toggle.
func TestSetLineCheck(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	q := newLiveDraft(t, ctx, repo)
	before := version(t, ctx, repo, q.id)

	require.NoError(t, repo.SetLineCheck(ctx, q.id, q.lines[1], false, seedUserID))
	d, err := repo.GetDetail(ctx, q.id)
	require.NoError(t, err)
	assert.Equal(t, map[int64]bool{q.lines[0]: true, q.lines[1]: false, q.lines[2]: true}, checkedOf(t, d))
	assert.Greater(t, d.RowVersion, before, "the owner's send sees the change")

	budi := newEditor(t, ctx, tx, "Budi")
	_, err = repo.Lock(ctx, q.id, part(q.lines[1]), budi)
	require.NoError(t, err)
	err = attempt(t, ctx, tx, func() error { return repo.SetLineCheck(ctx, q.id, q.lines[1], true, seedUserID) })
	_, code, _ := errCode(err)
	assert.Equal(t, httperr.EditLockedCode, code, "a line someone is editing cannot be checked")

	shipping := d.Items[len(d.Items)-1]
	require.Equal(t, "shipping", shipping.ItemType)
	err = attempt(t, ctx, tx, func() error { return repo.SetLineCheck(ctx, q.id, shipping.ID, false, seedUserID) })
	status, _, _ := errCode(err)
	assert.Equal(t, 404, status, "only product lines")

	forceStatus(t, ctx, tx, q.id, quotations.StatusSent)
	err = attempt(t, ctx, tx, func() error { return repo.SetLineCheck(ctx, q.id, q.lines[0], false, seedUserID) })
	status, _, _ = errCode(err)
	assert.Equal(t, 409, status, "only a draft")
}

// A line save keeps or sets it.
func TestLineCheck_UpdateLine(t *testing.T) {
	ctx, repo, _ := newRepo(t)
	q := newLiveDraft(t, ctx, repo)
	require.NoError(t, repo.SetLineCheck(ctx, q.id, q.lines[0], false, seedUserID))
	_, err := repo.Lock(ctx, q.id, part(q.lines[0]), seedUserID)
	require.NoError(t, err)

	read := func() bool {
		d, err := repo.GetDetail(ctx, q.id)
		require.NoError(t, err)
		return checkedOf(t, d)[q.lines[0]]
	}
	require.NoError(t, repo.UpdateLine(ctx, q.id, q.lines[0], offered(), seedUserID))
	assert.False(t, read(), "absent keeps the stored flag")

	line := offered()
	line.IsChecked = new(true)
	require.NoError(t, repo.UpdateLine(ctx, q.id, q.lines[0], line, seedUserID))
	assert.True(t, read())
}

// Buat Revisi copies the flags.
func TestLineCheck_ReviseCopies(t *testing.T) {
	ctx, repo, tx := newRepo(t)
	id := createWith(t, ctx, repo, offered(), unchecked(offered()))
	forceStatus(t, ctx, tx, id, quotations.StatusSent)
	rev, err := repo.Revise(ctx, id, nil, seedUserID)
	require.NoError(t, err)
	d, err := repo.GetDetail(ctx, rev)
	require.NoError(t, err)
	assert.Equal(t, []bool{true, false}, []bool{d.Items[0].IsChecked, d.Items[1].IsChecked})
}
