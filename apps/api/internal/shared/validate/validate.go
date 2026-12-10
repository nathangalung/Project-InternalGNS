// Package validate checks input the web mirrors.
package validate

import "regexp"

// Field messages, shown inline.
const (
	PhoneMessage = "Nomor telepon harus 9 sampai 15 digit angka."
	EmailMessage = "Format email tidak valid."
)

// Phone digit bounds match company_contacts_phone_check.
const (
	phoneMinDigits = 9
	phoneMaxDigits = 15
)

// emailPattern is stricter than net/mail.
var emailPattern = regexp.MustCompile(
	"^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*" +
		"@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\\.)+[A-Za-z]{2,}$",
)

// Phone checks the ASCII digit count.
func Phone(s string) string {
	n := 0
	for i := 0; i < len(s); i++ {
		if s[i] >= '0' && s[i] <= '9' {
			n++
		}
	}
	if n < phoneMinDigits || n > phoneMaxDigits {
		return PhoneMessage
	}
	return ""
}

// Email checks one plain, trimmed mailbox.
func Email(s string) string {
	if !emailPattern.MatchString(s) {
		return EmailMessage
	}
	return ""
}
