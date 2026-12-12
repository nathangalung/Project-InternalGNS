package clients_test

import (
	"context"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/nathangalung/internalgns/apps/api/internal/clients"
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
		{"summary", http.MethodGet, "/clients/summary", nil},
		{"update", http.MethodPut, "/clients/1",
			clients.UpdateClientRequest{Name: "PT Gagal", CountryCode: "IDN", IsActive: true}},
		{"update stored country", http.MethodPut, "/clients/1",
			clients.UpdateClientRequest{Name: "PT Gagal", NPWP: new("T08GB0001A"), IsActive: true}},
		{"update contact", http.MethodPatch, "/clients/1/contacts/1", map[string]any{"name": "Gagal"}},
		{"delete contact", http.MethodDelete, "/clients/1/contacts/1", nil},
		{"logo upload url", http.MethodGet, "/clients/1/logo/upload-url?fileName=a.png", nil},
		{"logo download url", http.MethodGet, "/clients/1/logo/download-url", nil},
		{"logo attach", http.MethodPatch, "/clients/1/logo", assetproxy.KeyRequest{ObjectKey: "clients/1/a.png"}},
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
	id := strconv.FormatInt(newClient(t), 10)
	cases := []struct {
		name   string
		method string
		path   string
		body   any
	}{
		{"list data after count", http.MethodGet, "/clients/?q=PT", nil},
		{"contacts after parent", http.MethodGet, "/clients/" + id + "/contacts", nil},
		{"logo key after parent", http.MethodPatch, "/clients/" + id + "/logo",
			assetproxy.KeyRequest{ObjectKey: "clients/" + id + "/a.png"}},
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

// Repo surfaces executor failures.
func TestRepo_MoreErrorPaths(t *testing.T) {
	r := clients.NewRepo(testutil.FakeExec{}, testutil.Store(t))
	ctx := context.Background()
	cases := []struct {
		name string
		call func() error
	}{
		{"update", func() error {
			_, err := r.Update(ctx, 1, clients.UpdateClientRequest{Name: "x"}, 1)
			return err
		}},
		{"summary", func() error { _, err := r.Summary(ctx); return err }},
		{"get by ids", func() error { _, err := r.GetByIDs(ctx, []int64{1}); return err }},
		{"update logo", func() error { return r.UpdateLogo(ctx, 1, "clients/1/a.png", 1) }},
		{"update contact", func() error {
			_, err := r.UpdateContact(ctx, 1, 1, clients.UpdateContactRequest{Name: "x"}, 1)
			return err
		}},
		{"deactivate contact", func() error { return r.DeactivateContact(ctx, 1, 1, 1) }},
		{"get contact", func() error { _, err := r.GetContact(ctx, 1, 1); return err }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			assert.ErrorIs(t, c.call(), testutil.ErrFake)
		})
	}
}
