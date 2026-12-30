package clients

import (
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// trimText trims, SQL BTRIM misses tabs.
func trimText(p *string) {
	if p != nil {
		*p = strings.TrimSpace(*p)
	}
}

// contactFields checks phone and email, nil passes.
func contactFields(phone, email *string) map[string]string {
	errs := validate.Fields{}
	if phone != nil {
		errs.Add("phone", validate.Phone(*phone))
	}
	if email != nil && *email != "" {
		errs.Add("email", validate.Email(*email))
	}
	return errs.Result()
}

// MsgClientNameRequired asks for the client name.
const MsgClientNameRequired = "Nama klien wajib diisi."

// MsgContactNameRequired asks for the narahubung name.
const MsgContactNameRequired = "Nama narahubung wajib diisi."

// MsgContactReach asks for email or phone.
const MsgContactReach = "Isi email atau nomor telepon."

// reachable reports an email or phone.
func reachable(email, phone *string) bool {
	return (email != nil && *email != "") || phone != nil
}

// needReach builds the 422 fields.
func needReach() map[string]string {
	return map[string]string{"email": MsgContactReach, "phone": MsgContactReach}
}

// trimOrNil trims, blank becomes nil.
func trimOrNil(p *string) *string {
	if p == nil || strings.TrimSpace(*p) == "" {
		return nil
	}
	v := strings.TrimSpace(*p)
	return &v
}

// countryCode matches the countries table.
func countryCode(s string) string {
	return strings.ToUpper(strings.TrimSpace(s))
}
