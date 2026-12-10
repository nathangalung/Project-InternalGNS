package pdfgen

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/shopspring/decimal"
)

// StrDeref dereferences, nil as "".
func StrDeref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// SanitizeFilename keeps ASCII alphanumerics, dash, underscore, dot.
func SanitizeFilename(s string) string {
	out := make([]rune, 0, len(s))
	for _, r := range s {
		switch {
		case r >= 'a' && r <= 'z',
			r >= 'A' && r <= 'Z',
			r >= '0' && r <= '9',
			r == '-' || r == '_' || r == '.':
			out = append(out, r)
		default:
			out = append(out, '_')
		}
	}
	if len(out) == 0 {
		return "document"
	}
	return string(out)
}

// WritePDFResponse writes a PDF download.
func WritePDFResponse(w http.ResponseWriter, nameBase string, pdfBytes []byte) error {
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.pdf"`, SanitizeFilename(nameBase)))
	_, err := w.Write(pdfBytes)
	return err
}

// zero maps "" to "0".
func zero(s string) string {
	if s == "" {
		return "0"
	}
	return s
}

// decFromStr parses, malformed input is zero.
func decFromStr(s string) decimal.Decimal {
	d, err := decimal.NewFromString(zero(s))
	if err != nil {
		return decimal.Zero
	}
	return d
}

// decToStr rounds like Postgres ROUND.
func decToStr(d decimal.Decimal) string {
	return d.Round(2).StringFixed(2)
}

// BigMul multiplies exactly, then rounds to sen.
func BigMul(a, b string) string {
	return decToStr(decFromStr(a).Mul(decFromStr(b)))
}

// FormatPct prints "2,5" without the sign.
func FormatPct(numericStr string) string {
	d, err := decimal.NewFromString(strings.TrimSpace(numericStr))
	if err != nil {
		return ""
	}
	return strings.Replace(d.Round(2).String(), ".", ",", 1)
}

// IsZero reads malformed input as zero.
func IsZero(numericStr string) bool {
	return decFromStr(numericStr).IsZero()
}

// BigAdd adds numeric strings.
func BigAdd(a, b string) string {
	return decToStr(decFromStr(a).Add(decFromStr(b)))
}
