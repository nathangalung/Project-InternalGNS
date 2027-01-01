package pdfgen

import (
	"strings"

	"github.com/shopspring/decimal"
)

// blankAs0 maps "" to "0".
func blankAs0(s string) string {
	if s == "" {
		return "0"
	}
	return s
}

// decFromStr parses, malformed input is 0.
func decFromStr(s string) decimal.Decimal {
	d, err := decimal.NewFromString(blankAs0(s))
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

// Is0 reads malformed input as 0.
func Is0(numericStr string) bool {
	return decFromStr(numericStr).IsZero()
}

// BigAdd adds numeric strings.
func BigAdd(a, b string) string {
	return decToStr(decFromStr(a).Add(decFromStr(b)))
}
