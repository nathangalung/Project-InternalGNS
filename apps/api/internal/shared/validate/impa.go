package validate

import (
	"regexp"
	"strings"
)

// IMPAMessage sits on impaCode.
const IMPAMessage = "Kode IMPA harus 6 digit angka, misalnya 190105. Kosongkan bila tidak ada."

// IMPA code patterns.
var (
	impaNone = regexp.MustCompile(`^[-\x{2013}\x{2014}]*$`)
	impaMark = regexp.MustCompile(`^IMPA\s*[:.#]?\s*`)
	impaBody = regexp.MustCompile(`^[0-9][0-9 .-]*[0-9]$`)
)

// IMPA normalises a code, mirrored by fn_impa_code.
func IMPA(raw string) (code, msg string) {
	t := strings.TrimSpace(raw)
	if impaNone.MatchString(t) {
		return "", ""
	}
	u := strings.ToUpper(t)
	if strings.HasPrefix(u, "(") && strings.HasSuffix(u, ")") {
		u = strings.TrimSpace(u[1 : len(u)-1])
	}
	u = impaMark.ReplaceAllString(u, "")
	if impaBody.MatchString(u) {
		digits := strings.Map(func(r rune) rune {
			if r >= '0' && r <= '9' {
				return r
			}
			return -1
		}, u)
		if len(digits) == 6 {
			return digits, ""
		}
	}
	return "", IMPAMessage
}

// impaInText is a code marked IMPA.
var impaInText = regexp.MustCompile(`(?i)\bIMPA\s*[:.#]?\s*([0-9]{6})(?:$|[^0-9A-Za-z./-]|[./-](?:$|[^0-9A-Za-z]))`)

// IMPAInText finds the only code marked IMPA.
func IMPAInText(s string) string {
	code := ""
	for _, m := range impaInText.FindAllStringSubmatch(s, -1) {
		if code != "" && code != m[1] {
			return ""
		}
		code = m[1]
	}
	return code
}

// OptionalIMPA normalises a field in place.
func OptionalIMPA(p **string) string {
	if *p == nil {
		return ""
	}
	code, msg := IMPA(**p)
	switch {
	case msg != "":
		return msg
	case code == "":
		*p = nil
	default:
		*p = &code
	}
	return ""
}
