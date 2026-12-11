package vendors_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/vendors"
)

// Link Toko is stored trimmed.
func TestHandler_StoreURL_Saved(t *testing.T) {
	srv := newSrv(t)
	sent, want := "  https://toko.example/maju  ", ptr("https://toko.example/maju")
	t.Run("create", func(t *testing.T) {
		res := doJSON(t, srv, http.MethodPost, "/vendors/", vendors.CreateVendorRequest{
			Name: "CV Toko Daring", StoreURL: sent,
		})
		defer res.Body.Close()
		require.Equal(t, http.StatusCreated, res.StatusCode)
		var v vendors.Vendor
		require.NoError(t, json.NewDecoder(res.Body).Decode(&v))
		assert.Equal(t, want, v.StoreURL)
		assert.Equal(t, want, getVendor(t, srv, v.ID).StoreURL)
	})
	t.Run("update", func(t *testing.T) {
		id := insertVendor(t, "CV Toko Ganti", "Jakarta", true)
		res := doJSON(t, srv, http.MethodPut, vendorPath(id, ""), vendors.UpdateVendorRequest{
			Name: "CV Toko Ganti", StoreURL: sent, IsActive: true,
		})
		defer res.Body.Close()
		require.Equal(t, http.StatusOK, res.StatusCode)
		var v vendors.Vendor
		require.NoError(t, json.NewDecoder(res.Body).Decode(&v))
		assert.Equal(t, want, v.StoreURL)
		assert.Equal(t, want, getVendor(t, srv, id).StoreURL)
	})
}

// reachRefused is the 422 without any reach.
var reachRefused = map[string]string{
	"storeUrl": vendors.MsgVendorReach, "phone": vendors.MsgVendorReach,
	"email": vendors.MsgVendorReach, "location": vendors.MsgVendorReach,
}

// An active vendor needs a way to reach it.
func TestHandler_VendorReach_Required(t *testing.T) {
	srv := newSrv(t)
	// Unreachable vendor stays valid until saved.
	id := insertVendor(t, "CV Toko Lama", "", true)
	cases := []struct {
		name, method, path string
		body               any
	}{
		{"create absent", http.MethodPost, "/vendors/", map[string]any{"name": "CV Toko Baru"}},
		{"create blank", http.MethodPost, "/vendors/", vendors.CreateVendorRequest{Name: "CV Toko Baru", StoreURL: "  ", Location: ptr("  ")}},
		{"update absent", http.MethodPut, vendorPath(id, ""), map[string]any{"name": "CV Toko Lama", "isActive": true}},
		{"update blank", http.MethodPut, vendorPath(id, ""), vendors.UpdateVendorRequest{Name: "CV Toko Lama", IsActive: true}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			res := doJSON(t, srv, c.method, c.path, c.body)
			defer res.Body.Close()
			require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
			var p httperr.Error
			require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
			assert.Equal(t, reachRefused, p.Fields)
		})
	}
	assert.Nil(t, getVendor(t, srv, id).StoreURL)

	// Retiring needs no new data.
	off := doJSON(t, srv, http.MethodPut, vendorPath(id, ""), vendors.UpdateVendorRequest{Name: "CV Toko Lama"})
	defer off.Body.Close()
	require.Equal(t, http.StatusOK, off.StatusCode)
	retired := getVendor(t, srv, id)
	assert.False(t, retired.IsActive)
	assert.Nil(t, retired.StoreURL)

	// Activating asks for it again.
	on := doJSON(t, srv, http.MethodPut, vendorPath(id, ""), vendors.UpdateVendorRequest{
		Name: "CV Toko Lama", StoreURL: " ", IsActive: true,
	})
	defer on.Body.Close()
	require.Equal(t, http.StatusUnprocessableEntity, on.StatusCode)
	var p httperr.Error
	require.NoError(t, json.NewDecoder(on.Body).Decode(&p))
	assert.Equal(t, reachRefused, p.Fields)
	assert.False(t, getVendor(t, srv, id).IsActive)

	// Any one of the four is enough.
	res := doJSON(t, srv, http.MethodPost, "/vendors/", vendors.CreateVendorRequest{
		Name: "CV Toko Minimal", StoreURL: "https://minimal.example",
	})
	defer res.Body.Close()
	require.Equal(t, http.StatusCreated, res.StatusCode)
	var v vendors.Vendor
	require.NoError(t, json.NewDecoder(res.Body).Decode(&v))
	assert.Nil(t, v.Location)
	assert.Nil(t, v.Phone)
	assert.Nil(t, v.Email)
	for _, req := range []vendors.CreateVendorRequest{
		{Name: "CV Toko Kontak", Phone: " 081234567890 "},
		{Name: "CV Toko Kontak", Email: "beli@toko.example", ContactName: " Budi "},
		{Name: "CV Toko Kontak", Location: ptr(" Jl. Pluit Raya 1 ")},
	} {
		res := doJSON(t, srv, http.MethodPost, "/vendors/", req)
		defer res.Body.Close()
		require.Equal(t, http.StatusCreated, res.StatusCode)
		var got vendors.Vendor
		require.NoError(t, json.NewDecoder(res.Body).Decode(&got))
		assert.Nil(t, got.StoreURL)
		assert.Equal(t, trimmed(req.Phone), got.Phone, "stored trimmed")
		assert.Equal(t, trimmed(req.ContactName), got.ContactName, "narahubung kept")
		if req.Location != nil {
			assert.Equal(t, "Jl. Pluit Raya 1", *got.Location, "stored trimmed")
		}
	}
}

// A non-http store link is a 422.
func TestHandler_StoreURL_Refused(t *testing.T) {
	srv := newSrv(t)
	id := insertVendor(t, "CV Toko Tetap", "Jakarta", true)
	keep := doJSON(t, srv, http.MethodPut, vendorPath(id, ""), vendors.UpdateVendorRequest{
		Name: "CV Toko Tetap", StoreURL: "https://tetap.example", IsActive: true,
	})
	keep.Body.Close()
	require.Equal(t, http.StatusOK, keep.StatusCode)

	cases := []struct {
		name, method, path, url string
	}{
		{"create script link", http.MethodPost, "/vendors/", "javascript:alert(1)"},
		{"create no scheme", http.MethodPost, "/vendors/", "tokopedia.com/maju"},
		{"update script link", http.MethodPut, vendorPath(id, ""), "javascript:alert(1)"},
		{"update spaces", http.MethodPut, vendorPath(id, ""), "https://toko.example/a b"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			res := doJSON(t, srv, c.method, c.path, vendors.UpdateVendorRequest{
				Name: "CV Toko Tetap", StoreURL: c.url, IsActive: true,
			})
			defer res.Body.Close()
			require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
			var p httperr.Error
			require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
			assert.Equal(t, map[string]string{"storeUrl": validate.StoreURLMessage}, p.Fields)
		})
	}
	both := doJSON(t, srv, http.MethodPut, vendorPath(id, ""), vendors.UpdateVendorRequest{
		Name: "CV Toko Tetap", Email: "toko@maju",
		StoreURL: "ftp://toko.example", IsActive: true,
	})
	defer both.Body.Close()
	require.Equal(t, http.StatusUnprocessableEntity, both.StatusCode)
	var p httperr.Error
	require.NoError(t, json.NewDecoder(both.Body).Decode(&p))
	assert.Equal(t, map[string]string{
		"email":    validate.EmailMessage,
		"storeUrl": validate.StoreURLMessage,
	}, p.Fields, "one answer names every bad field")

	assert.Equal(t, ptr("https://tetap.example"), getVendor(t, srv, id).StoreURL)
}

// trimmed is nil for blank text.
func trimmed(s string) *string {
	if s = strings.TrimSpace(s); s == "" {
		return nil
	}
	return &s
}
