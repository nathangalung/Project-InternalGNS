package validate

import "strings"

// NPWPDigits is Coretax's NPWP length.
const NPWPDigits = 16

// TKUDigits is NPWP plus branch.
const TKUDigits = 22

// NPWP strips separators and checks the length.
func NPWP(raw string) (string, bool) {
	out, ok := taxDigits(raw)
	return out, ok && len(out) == NPWPDigits
}

// taxDigits strips separators only.
func taxDigits(raw string) (string, bool) {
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
	return b.String(), true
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

// ClientTKU checks an Indonesian TKU.
func ClientTKU(countryCode string, npwp, tku *string) string {
	if tku == nil || strings.TrimSpace(*tku) == "" || !Indonesian(countryCode) {
		return ""
	}
	tin := ""
	if npwp != nil {
		tin, _ = NPWP(*npwp)
	}
	digits, ok := taxDigits(*tku)
	if ok && len(digits) == TKUDigits && strings.HasPrefix(digits, tin) {
		return ""
	}
	return "Nomor TKU harus 22 digit angka dan diawali NPWP klien."
}

// StoredTKU keeps Indonesian digits only.
func StoredTKU(countryCode string, tku *string) *string {
	if tku == nil || !Indonesian(countryCode) {
		return tku
	}
	if digits, ok := taxDigits(*tku); ok && len(digits) == TKUDigits {
		return &digits
	}
	return tku
}
