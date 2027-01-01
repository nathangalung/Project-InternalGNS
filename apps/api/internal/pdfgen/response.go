package pdfgen

import (
	"fmt"
	"net/http"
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
