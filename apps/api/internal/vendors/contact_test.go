package vendors_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
	"github.com/nathangalung/internalgns/apps/api/internal/vendors"
)

// Bad contact fields are field 422s.
func TestHandler_Contact_FieldLevel422(t *testing.T) {
	srv := newSrv(t)
	id := insertVendor(t, "CV Kontak Salah", "Jakarta", true)
	cases := []struct {
		name, method, path   string
		contact, phone, mail string
		want                 map[string]string
	}{
		{"create 16 digit phone", http.MethodPost, "/vendors/", "", "8123456789012345", "",
			map[string]string{"phone": validate.PhoneMessage}},
		{"create bad email", http.MethodPost, "/vendors/", "", "", "toko@maju",
			map[string]string{"email": validate.EmailMessage}},
		{"create long contact name", http.MethodPost, "/vendors/", strings.Repeat("a", 256), "", "",
			map[string]string{"contactName": vendors.MsgContactNameLong}},
		{"update 8 digit phone and bad email", http.MethodPut, vendorPath(id, ""), "", "81234567", "toko maju@x.id",
			map[string]string{"phone": validate.PhoneMessage, "email": validate.EmailMessage}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			res := doJSON(t, srv, c.method, c.path, vendors.UpdateVendorRequest{
				Name: "CV Kontak Salah", StoreURL: storeLink, ContactName: c.contact,
				Phone: c.phone, Email: c.mail, IsActive: true,
			})
			defer res.Body.Close()
			require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
			var p httperr.Error
			require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
			assert.Equal(t, c.want, p.Fields)
		})
	}

	got := getVendor(t, srv, id)
	assert.Equal(t, new("awal@vendor.local"), got.Email)
	assert.Equal(t, new("0811111111"), got.Phone)
}

// Valid contact saves trimmed, blanks absent.
func TestHandler_Contact_ValidSaves(t *testing.T) {
	srv := newSrv(t)
	cases := []struct {
		name                              string
		req                               vendors.CreateVendorRequest
		wantContact, wantPhone, wantEmail *string
	}{
		{"every way to reach", vendors.CreateVendorRequest{ContactName: " Budi ", Phone: "812345678", Email: "toko@maju.co.id"},
			new("Budi"), new("812345678"), new("toko@maju.co.id")},
		{"formatted phone only", vendors.CreateVendorRequest{Phone: " 0812-3456-7890 "},
			nil, new("0812-3456-7890"), nil},
		{"email with blank contact name", vendors.CreateVendorRequest{ContactName: "  ", Email: "toko@maju.com"},
			nil, nil, new("toko@maju.com")},
		{"link with contact name", vendors.CreateVendorRequest{ContactName: "Ibu Sari", StoreURL: storeLink},
			new("Ibu Sari"), nil, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			c.req.Name = "CV Kontak Benar"
			res := doJSON(t, srv, http.MethodPost, "/vendors/", c.req)
			defer res.Body.Close()
			require.Equal(t, http.StatusCreated, res.StatusCode)
			var v vendors.Vendor
			require.NoError(t, json.NewDecoder(res.Body).Decode(&v))
			testutil.NewCleaner(t).Vendor(v.ID)
			got := getVendor(t, srv, v.ID)
			assert.Equal(t, c.wantContact, got.ContactName)
			assert.Equal(t, c.wantPhone, got.Phone)
			assert.Equal(t, c.wantEmail, got.Email)
		})
	}
}

// Database refuses a phone outside 9..15 digits.
func TestDB_VendorPhoneCheck(t *testing.T) {
	cases := []struct {
		name    string
		phone   *string
		refused bool
	}{
		{"null", nil, false},
		{"phone of 9 digits", new("812345678"), false},
		{"phone of 15 digits formatted", new("+62 812-3456-7890-12"), false},
		{"phone of 8 digits", new("81234567"), true},
		{"phone of 16 digits", new("8123456789012345"), true},
		{"no digits", new("abc"), true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			_, err := tx.Exec(ctx, `INSERT INTO vendors (name, phone, created_by)
				VALUES ('CV Cek Telepon', $1, $2)`, c.phone, seedUserID)
			if !c.refused {
				require.NoError(t, err)
				return
			}
			var pgErr *pgconn.PgError
			require.ErrorAs(t, err, &pgErr)
			assert.Equal(t, "23514", pgErr.Code)
			assert.Equal(t, "vendors_phone_check", pgErr.ConstraintName)
		})
	}
}
