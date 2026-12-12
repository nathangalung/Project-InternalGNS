package vendors

import (
	"strings"
	"unicode/utf8"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// MsgVendorReach sits on all four fields.
const MsgVendorReach = "Isi nomor telepon, email, Link Toko atau alamat."

// MsgNameRequired asks for the vendor name.
const MsgNameRequired = "Nama vendor wajib diisi."

// MsgContactNameLong caps the narahubung name.
const MsgContactNameLong = "Nama narahubung maksimal 255 karakter."

// contactFields points at the request text.
type contactFields struct {
	contactName, phone, email, storeURL *string
	location                            **string
}

func (r *CreateVendorRequest) contact() contactFields {
	return contactFields{&r.ContactName, &r.Phone, &r.Email, &r.StoreURL, &r.Location}
}

func (r *UpdateVendorRequest) contact() contactFields {
	return contactFields{&r.ContactName, &r.Phone, &r.Email, &r.StoreURL, &r.Location}
}

// requestFields trims, then checks, nil passes.
func requestFields(c contactFields, active bool) map[string]string {
	for _, p := range []*string{c.contactName, c.phone, c.email, c.storeURL} {
		*p = strings.TrimSpace(*p)
	}
	location := blankToNil(*c.location)
	*c.location = location
	errs := validate.Fields{}
	if utf8.RuneCountInString(*c.contactName) > 255 {
		errs["contactName"] = MsgContactNameLong
	}
	if *c.phone != "" {
		errs.Add("phone", validate.Phone(*c.phone))
	}
	if *c.email != "" {
		errs.Add("email", validate.Email(*c.email))
	}
	if *c.storeURL != "" {
		errs.Add("storeUrl", validate.StoreURL(*c.storeURL))
	}
	// Only an active vendor needs reach.
	if active && *c.phone == "" && *c.email == "" && *c.storeURL == "" && location == nil {
		for _, k := range []string{"phone", "email", "storeUrl", "location"} {
			errs[k] = MsgVendorReach
		}
	}
	return errs.Result()
}

// blankToNil trims, blank becomes nil.
func blankToNil(s *string) *string {
	if s == nil {
		return nil
	}
	t := strings.TrimSpace(*s)
	if t == "" {
		return nil
	}
	return &t
}
