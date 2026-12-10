package vendors_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/vendors"
)

// PUT replaces, an absent field clears.
func TestHandler_Update_ReplacesContact(t *testing.T) {
	cases := []struct {
		name                 string
		req                  vendors.UpdateVendorRequest
		wantPhone, wantEmail *string
	}{
		{"phone only drops email", vendors.UpdateVendorRequest{Phone: "0822222222", Location: ptr("Surabaya")},
			ptr("0822222222"), nil},
		{"email only drops phone", vendors.UpdateVendorRequest{Email: "baru@vendor.local"},
			nil, ptr("baru@vendor.local")},
		{"link only clears both", vendors.UpdateVendorRequest{StoreURL: storeLink}, nil, nil},
	}
	srv := newSrv(t)
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			id := insertVendor(t, "CV Kontak Ganti", "Jakarta", true)
			c.req.Name, c.req.IsActive = "CV Kontak Ganti", true
			res := doJSON(t, srv, http.MethodPut, vendorPath(id, ""), c.req)
			res.Body.Close()
			require.Equal(t, http.StatusOK, res.StatusCode)

			got := getVendor(t, srv, id)
			assert.Equal(t, c.req.Location, got.Location)
			assert.Equal(t, c.wantPhone, got.Phone)
			assert.Equal(t, c.wantEmail, got.Email)
			assert.Nil(t, got.ContactName)
		})
	}
}

// Deactivation shows on read.
func TestHandler_Update_Deactivates(t *testing.T) {
	srv := newSrv(t)
	id := insertVendor(t, "CV Tutup Buku", "Medan", true)

	res := doJSON(t, srv, http.MethodPut, vendorPath(id, ""), vendors.UpdateVendorRequest{
		StoreURL: storeLink,
		Name:     "  CV Tutup Buku  ", Location: ptr("Medan"), IsActive: false,
	})
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var put vendors.Vendor
	require.NoError(t, json.NewDecoder(res.Body).Decode(&put))
	assert.Equal(t, "CV Tutup Buku", put.Name, "name stored trimmed")
	assert.False(t, put.IsActive)

	got := getVendor(t, srv, id)
	assert.False(t, got.IsActive)
	assert.Equal(t, "CV Tutup Buku", got.Name)
}

func getVendor(t *testing.T, srv *httptest.Server, id int64) vendors.Vendor {
	t.Helper()
	res := doJSON(t, srv, http.MethodGet, vendorPath(id, ""), nil)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var v vendors.Vendor
	require.NoError(t, json.NewDecoder(res.Body).Decode(&v))
	return v
}
