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
	errs := map[string]string{}
	if phone != nil {
		put(errs, "phone", validate.Phone(*phone))
	}
	if email != nil && *email != "" {
		put(errs, "email", validate.Email(*email))
	}
	if len(errs) == 0 {
		return nil
	}
	return errs
}

// put records non-empty messages.
func put(errs map[string]string, field, msg string) {
	if msg != "" {
		errs[field] = msg
	}
}

// MsgContactReach asks for email or phone.
const MsgContactReach = "Isi email atau nomor HP."

// reachable reports an email or phone.
func reachable(email, phone *string) bool {
	return (email != nil && *email != "") || phone != nil
}

// needReach builds the 422 fields.
func needReach() map[string]string {
	return map[string]string{"email": MsgContactReach, "phone": MsgContactReach}
}
