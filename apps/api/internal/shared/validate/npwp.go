package validate

import "strings"

// NPWPDigits is Coretax's NPWP length.
const NPWPDigits = 16

// NPWP strips separators and checks the length.
func NPWP(raw string) (string, bool) {
	var b strings.Builder
	for _, r := range strings.TrimSpace(raw) {
		switch {
		case r >= '0' && r <= '9':
			b.WriteRune(r)
		case r == '.' || r == '-' || r == ' ':
		default:
			return "", false
		}
	}
	out := b.String()
	return out, len(out) == NPWPDigits
}

// Indonesian reads blank as IDN.
func Indonesian(countryCode string) bool {
	return countryCode == "" || strings.EqualFold(countryCode, "IDN")
}

// ClientNPWP needs 16 digits for Indonesian clients.
func ClientNPWP(countryCode string, npwp *string) string {
	if npwp == nil || strings.TrimSpace(*npwp) == "" || !Indonesian(countryCode) {
		return ""
	}
	if _, ok := NPWP(*npwp); ok {
		return ""
	}
	return "NPWP harus 16 digit angka."
}

// StoredNPWP keeps only digits for Indonesian clients.
func StoredNPWP(countryCode string, npwp *string) *string {
	if npwp == nil || !Indonesian(countryCode) {
		return npwp
	}
	if digits, ok := NPWP(*npwp); ok {
		return &digits
	}
	return npwp
}
