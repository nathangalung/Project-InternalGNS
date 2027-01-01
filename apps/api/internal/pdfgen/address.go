package pdfgen

import (
	"regexp"
	"strings"
)

var (
	addrSpace       = regexp.MustCompile(`\s+`)
	addrSpacedComma = regexp.MustCompile(`\s*,\s*`)
	addrCommas      = regexp.MustCompile(`(,\s*)+,`)
	digitCommas     = regexp.MustCompile(`\d+(?:,\d+)+`)
)

// tiedWords stay with the next word.
var tiedWords = map[string]bool{
	"jl": true, "jln": true, "jalan": true, "lt": true, "no": true, "kav": true,
	"blok": true, "rt": true, "rw": true, "km": true, "gd": true, "gedung": true,
}

// NormalizeAddress joins address parts with ", ".
func NormalizeAddress(s string) string {
	// Decimal commas are no part separators.
	s = digitCommas.ReplaceAllStringFunc(s, func(m string) string { return strings.ReplaceAll(m, ",", "\x00") })
	s = strings.NewReplacer("\r\n", ",", "\n", ",", "\r", ",").Replace(s)
	s = addrSpace.ReplaceAllString(s, " ")
	s = addrCommas.ReplaceAllString(s, ",")
	var b strings.Builder
	parts := addrSpacedComma.Split(s, -1)
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if b.Len() > 0 {
			prev := b.String()
			// A house number list keeps its commas.
			if isDigit(prev[len(prev)-1]) && allDigits(p) {
				b.WriteString(",")
			} else {
				b.WriteString(", ")
			}
		}
		b.WriteString(p)
	}
	return strings.ReplaceAll(b.String(), "\x00", ",")
}

func isDigit(c byte) bool { return c >= '0' && c <= '9' }

func allDigits(s string) bool {
	for i := 0; i < len(s); i++ {
		if !isDigit(s[i]) {
			return false
		}
	}
	return true
}

// LatexAddress prefers breaking at the commas.
func LatexAddress(s string, keep int) string {
	parts := strings.Split(NormalizeAddress(s), ", ")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		words := strings.Fields(p)
		var b strings.Builder
		whole := len([]rune(p)) <= keep
		for i, w := range words {
			if i > 0 {
				prev := strings.ToLower(strings.TrimSuffix(words[i-1], "."))
				if whole || tiedWords[prev] || strings.HasSuffix(words[i-1], ".") && len(words[i-1]) <= 5 {
					b.WriteString("~")
				} else {
					b.WriteString(" ")
				}
			}
			b.WriteString(LatexBreakable(w))
		}
		out = append(out, b.String())
	}
	return strings.Join(out, ", ")
}

// Part lengths kept whole, party and cell.
const (
	PartyKeep = 40
	CellKeep  = 24
)
