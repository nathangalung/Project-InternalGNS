package pdfgen

import "strings"

// InternationalPhone swaps trunk 0 for dial code.
func InternationalPhone(dialCode, phone string) string {
	p := strings.TrimSpace(phone)
	if p == "" || dialCode == "" || strings.HasPrefix(p, "+") {
		return p
	}
	return dialCode + " " + strings.TrimPrefix(p, "0")
}
