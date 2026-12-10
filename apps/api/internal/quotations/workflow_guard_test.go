package quotations_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/live"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// saveLineAs claims and saves one line.
func saveLineAs(t *testing.T, srv *httptest.Server, role string, id, lineID int64, item quotations.CreateItem) *http.Response {
	t.Helper()
	base := idPath(id, "")
	res := doJSONWithHeaders(t, srv, http.MethodPost, base+"/locks",
		quotations.LockRequest{Part: quotations.LinePart(lineID)}, asRole(role))
	res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	return doJSONWithHeaders(t, srv, http.MethodPut, base+"/lines/"+strconv.FormatInt(lineID, 10), item, asRole(role))
}

// otherItem adds a catalog item.
func otherItem(t *testing.T) int64 {
	t.Helper()
	var id int64
	require.NoError(t, testutil.Pool(t).QueryRow(context.Background(), `
		INSERT INTO items (name, default_unit_id, created_by, updated_by)
		VALUES ('Produk Pengganti Uji', 19, 1, 1) RETURNING id`).Scan(&id))
	return id
}

// otherVendor adds an active vendor.
func otherVendor(t *testing.T) int64 {
	t.Helper()
	var id int64
	require.NoError(t, testutil.Pool(t).QueryRow(context.Background(), `
		INSERT INTO vendors (name, location, created_by, updated_by)
		VALUES ('Vendor Pengganti Uji', 'Jakarta', 1, 1) RETURNING id`).Scan(&id))
	return id
}

// Input keeps a head's price, product aside.
func TestHandler_InputLineSaveKeepsHeadPrice(t *testing.T) {
	srv := liveServer(t, live.NewHub())
	cases := []struct {
		name      string
		role      string
		edit      func(*testing.T, *quotations.CreateItem)
		wantPrice string
	}{
		{"input changes the product", roles.OperationalInput, func(t *testing.T, it *quotations.CreateItem) {
			it.OfferedItemID, it.VendorProductID = int64Ptr(otherItem(t)), nil
		}, "0.00"},
		{"input clears the product", roles.OperationalInput, func(t *testing.T, it *quotations.CreateItem) {
			it.OfferedItemID, it.VendorProductID = nil, nil
		}, "0.00"},
		{"input changes harga beli", roles.OperationalInput, func(t *testing.T, it *quotations.CreateItem) {
			it.CostPrice = strPtr("900000")
		}, "1500000.00"},
		{"input changes the vendor", roles.OperationalInput, func(t *testing.T, it *quotations.CreateItem) {
			it.VendorProductID, it.VendorID = nil, int64Ptr(otherVendor(t))
		}, "1500000.00"},
		{"operational changes the product", roles.Operational, func(t *testing.T, it *quotations.CreateItem) {
			it.OfferedItemID, it.VendorProductID = int64Ptr(otherItem(t)), nil
		}, "1500000.00"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			id, priced, _ := guardDraft(t, srv)
			item := offered()
			c.edit(t, &item)
			res := saveLineAs(t, srv, c.role, id, priced, item)
			res.Body.Close()
			require.Equal(t, http.StatusNoContent, res.StatusCode)
			_, price := lineState(t, srv, id, priced)
			assert.Equal(t, c.wantPrice, price)
		})
	}
}

// Input cannot delete a priced line.
func TestHandler_InputDeleteGuard(t *testing.T) {
	srv := liveServer(t, live.NewHub())
	cases := []struct {
		name       string
		role       string
		priced     bool
		wantStatus int
	}{
		{"input on a priced line", roles.OperationalInput, true, http.StatusForbidden},
		{"input on an unpriced line", roles.OperationalInput, false, http.StatusNoContent},
		{"operational on a priced line", roles.Operational, true, http.StatusNoContent},
		{"superadmin on a priced line", roles.Superadmin, true, http.StatusNoContent},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			id, priced, unpriced := guardDraft(t, srv)
			line := unpriced
			if c.priced {
				line = priced
			}
			res := doJSONWithHeaders(t, srv, http.MethodDelete,
				idPath(id, "/lines/"+strconv.FormatInt(line, 10)), nil, asRole(c.role))
			if c.wantStatus == http.StatusForbidden {
				p := problemOf(t, res)
				assert.Equal(t, http.StatusForbidden, p.Status)
				assert.Equal(t, quotations.MsgPricedDelete, p.Detail)
				_, price := lineState(t, srv, id, line)
				assert.Equal(t, "1500000.00", price, "the line stays")
				return
			}
			res.Body.Close()
			require.Equal(t, c.wantStatus, res.StatusCode)
			for _, it := range readDetail(t, srv, id).Items {
				assert.NotEqual(t, line, it.ID, "the line is gone")
			}
		})
	}
}

// acceptedQuotation sends and accepts a draft.
func acceptedQuotation(t *testing.T, srv *httptest.Server) int64 {
	t.Helper()
	id := mustCreate(t, srv)
	res := doJSONWithHeaders(t, srv, http.MethodPost, idPath(id, "/send"), nil, seen(t, srv, id))
	res.Body.Close()
	require.Equal(t, http.StatusNoContent, res.StatusCode)
	res = doJSONWithHeaders(t, srv, http.MethodPatch, idPath(id, "/status"),
		quotations.ChangeStatusRequest{Status: quotations.StatusAccepted}, seen(t, srv, id))
	res.Body.Close()
	require.Equal(t, http.StatusNoContent, res.StatusCode)
	return id
}

// poContact reads the PO's own narahubung.
func poContact(t *testing.T, quotationID int64) *int64 {
	t.Helper()
	var contact *int64
	require.NoError(t, testutil.Pool(t).QueryRow(context.Background(),
		`SELECT contact_id FROM purchase_orders WHERE quotation_id = $1`, quotationID).Scan(&contact))
	return contact
}

// The PO keeps its narahubung, heads only.
func TestHandler_AcceptedContactChange(t *testing.T) {
	srv := liveServer(t, live.NewHub())
	cases := []struct {
		name       string
		role       string
		accepted   bool
		wantStatus int
	}{
		{"input on accepted", roles.OperationalInput, true, http.StatusForbidden},
		{"operational on accepted", roles.Operational, true, http.StatusNoContent},
		{"superadmin on accepted", roles.Superadmin, true, http.StatusNoContent},
		{"input on draft", roles.OperationalInput, false, http.StatusNoContent},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			id := mustCreate(t, srv)
			if c.accepted {
				id = acceptedQuotation(t, srv)
			}
			before := readDetail(t, srv, id).ContactID
			other := insertContact(t, seedCompanyID, "Narahubung Lain "+c.role)
			res := doJSONWithHeaders(t, srv, http.MethodPatch, idPath(id, "/contact"),
				quotations.ChangeContactRequest{ContactID: other}, asRole(c.role))
			if c.wantStatus == http.StatusForbidden {
				p := problemOf(t, res)
				assert.Equal(t, http.StatusForbidden, p.Status)
				assert.Equal(t, quotations.MsgContactRole, p.Detail)
				assert.Equal(t, before, readDetail(t, srv, id).ContactID)
				return
			}
			res.Body.Close()
			require.Equal(t, c.wantStatus, res.StatusCode)
			require.NotNil(t, readDetail(t, srv, id).ContactID)
			assert.Equal(t, other, *readDetail(t, srv, id).ContactID)
			if c.accepted {
				assert.Equal(t, before, poContact(t, id), "the PO keeps its narahubung")
			}
		})
	}
}

// Moves carry the version the user saw.
func TestHandler_MovesNeedTheSeenVersion(t *testing.T) {
	srv, _ := resetServer(t)
	cancel := "Klien membatalkan"
	cases := []struct {
		name   string
		method string
		suffix string
		body   any
		sent   bool
	}{
		{"send", http.MethodPost, "/send", nil, false},
		{"status", http.MethodPatch, "/status", quotations.ChangeStatusRequest{Status: quotations.StatusCancelled, Note: &cancel}, false},
		{"revise", http.MethodPost, "/revise", quotations.ReviseRequest{}, true},
	}
	for _, c := range cases {
		t.Run(c.name+" without If-Match", func(t *testing.T) {
			id := mustCreate(t, srv)
			res := doJSON(t, srv, c.method, idPath(id, c.suffix), c.body)
			defer res.Body.Close()
			p := problemOf(t, res)
			assert.Equal(t, http.StatusBadRequest, p.Status)
			assert.Equal(t, "If-Match header required", p.Detail)
		})
		t.Run(c.name+" with a malformed If-Match", func(t *testing.T) {
			id := mustCreate(t, srv)
			res := doJSONWithHeaders(t, srv, c.method, idPath(id, c.suffix), c.body,
				map[string]string{"If-Match": `"v1"`})
			defer res.Body.Close()
			p := problemOf(t, res)
			assert.Equal(t, http.StatusBadRequest, p.Status)
			assert.Equal(t, "invalid If-Match header", p.Detail)
		})
		t.Run(c.name+" with a stale version", func(t *testing.T) {
			id := mustCreate(t, srv)
			if c.sent {
				res := doJSONWithHeaders(t, srv, http.MethodPost, idPath(id, "/send"), nil, seen(t, srv, id))
				res.Body.Close()
				require.Equal(t, http.StatusNoContent, res.StatusCode)
			}
			stale := seen(t, srv, id)
			// Another user edits meanwhile.
			_, err := testutil.Pool(t).Exec(context.Background(),
				`UPDATE quotations SET notes = 'diubah' WHERE id = $1`, id)
			require.NoError(t, err)
			want := readDetail(t, srv, id).Status

			res := doJSONWithHeaders(t, srv, c.method, idPath(id, c.suffix), c.body, stale)
			defer res.Body.Close()
			p := problemOf(t, res)
			assert.Equal(t, http.StatusConflict, p.Status)
			assert.Equal(t, httperr.VersionConflictCode, p.Code)
			assert.Equal(t, want, readDetail(t, srv, id).Status, "nothing moved")
		})
	}
}

// revisionOf sends id and revises it.
func revisionOf(t *testing.T, ctx context.Context, repo *quotations.Repo, id int64) int64 {
	t.Helper()
	if d, err := repo.GetDetail(ctx, id); err == nil && d.Status == quotations.StatusDraft {
		require.NoError(t, repo.ChangeStatus(ctx, id, quotations.StatusSent, nil, seedUserID))
	}
	child, err := repo.Revise(ctx, id, nil, seedUserID)
	require.NoError(t, err)
	return child
}

// A cancelled revision returns its parent.
func TestRepo_CancelledRevisionReturnsParent(t *testing.T) {
	reason := "Klien batal revisi"
	ctx, repo, tx := newRepo(t)
	status := func(id int64) (quotations.Status, string) {
		d, err := repo.GetDetail(ctx, id)
		require.NoError(t, err)
		return d.Status, d.QuotationNo
	}

	t.Run("the parent is sent again and the next revision is Rev.2", func(t *testing.T) {
		base, err := repo.Create(ctx, sampleCreate(), seedUserID)
		require.NoError(t, err)
		first := revisionOf(t, ctx, repo, base)
		_, firstNo := status(first)
		assert.Regexp(t, ` Rev\.1$`, firstNo)

		require.NoError(t, repo.ChangeStatus(ctx, first, quotations.StatusCancelled, &reason, seedUserID))
		got, baseNo := status(base)
		assert.Equal(t, quotations.StatusSent, got)
		d, err := repo.GetDetail(ctx, base)
		require.NoError(t, err)
		last := d.History[len(d.History)-1]
		require.NotNil(t, last.FromStatus)
		assert.Equal(t, quotations.StatusRevision, *last.FromStatus)
		assert.Equal(t, quotations.StatusSent, last.ToStatus)
		require.NotNil(t, last.Note)
		assert.Equal(t, "Revisi dibatalkan. Quotation kembali berstatus Dikirim.", *last.Note)

		second, err := repo.Revise(ctx, base, nil, seedUserID)
		require.NoError(t, err)
		_, secondNo := status(second)
		assert.Equal(t, baseNo+" Rev.2", secondNo, "a cancelled number is never reused")
	})

	t.Run("a revision of a revision counts from the base", func(t *testing.T) {
		base, err := repo.Create(ctx, sampleCreate(), seedUserID)
		require.NoError(t, err)
		_, baseNo := status(base)
		first := revisionOf(t, ctx, repo, base)
		second := revisionOf(t, ctx, repo, first)
		require.NoError(t, repo.ChangeStatus(ctx, second, quotations.StatusCancelled, &reason, seedUserID))
		got, _ := status(first)
		assert.Equal(t, quotations.StatusSent, got)
		got, _ = status(base)
		assert.Equal(t, quotations.StatusRevision, got, "the base keeps its live revision")
		third, err := repo.Revise(ctx, first, nil, seedUserID)
		require.NoError(t, err)
		_, thirdNo := status(third)
		assert.Equal(t, baseNo+" Rev.3", thirdNo)
	})

	t.Run("another live revision keeps the parent", func(t *testing.T) {
		base, err := repo.Create(ctx, sampleCreate(), seedUserID)
		require.NoError(t, err)
		first := revisionOf(t, ctx, repo, base)
		sibling, err := repo.Create(ctx, sampleCreate(), seedUserID)
		require.NoError(t, err)
		_, err = tx.Exec(ctx, `UPDATE quotations SET parent_id = $1 WHERE id = $2`, base, sibling)
		require.NoError(t, err)

		require.NoError(t, repo.ChangeStatus(ctx, first, quotations.StatusCancelled, &reason, seedUserID))
		got, _ := status(base)
		assert.Equal(t, quotations.StatusRevision, got)
	})

	t.Run("cancelling a draft with no parent moves nothing else", func(t *testing.T) {
		base, err := repo.Create(ctx, sampleCreate(), seedUserID)
		require.NoError(t, err)
		require.NoError(t, repo.ChangeStatus(ctx, base, quotations.StatusCancelled, &reason, seedUserID))
		got, _ := status(base)
		assert.Equal(t, quotations.StatusCancelled, got)
	})
}

// Locked moves surface their failures.
func TestRepo_LockedFaults(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	store := testutil.Store(t)
	noop := func(*quotations.Repo) error { return nil }
	calls := map[string]func(*quotations.Repo) error{
		"version": func(r *quotations.Repo) error { return r.AtVersion(ctx, 1, 1, noop) },
		"contact": func(r *quotations.Repo) error { return r.UpdateContactAs(ctx, 1, 1, seedUserID, true) },
		"delete": func(r *quotations.Repo) error {
			return r.DeleteLineKeepingPrice(ctx, 1, 1, seedUserID)
		},
	}
	execs := []struct {
		name string
		db   quotations.Executor
		want error
	}{
		{"no transaction", testutil.FakeExec{}, quotations.ErrNoTx},
		{"begin fails", testutil.FailBegin{}, testutil.ErrFake},
		{"lock fails", testutil.FailAtTx{Inner: tx, FailAt: 1}, testutil.ErrFake},
	}
	for name, call := range calls {
		for _, e := range execs {
			t.Run(name+" "+e.name, func(t *testing.T) {
				assert.ErrorIs(t, call(quotations.NewRepo(e.db, store)), e.want)
			})
		}
	}
	t.Run("a missing quotation", func(t *testing.T) {
		repo := quotations.NewRepo(tx, store)
		assert.ErrorIs(t, repo.AtVersion(ctx, 999999999, 1, noop), quotations.ErrNotFound)
	})
}
