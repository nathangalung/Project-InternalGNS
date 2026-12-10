package httpx

import (
	"net/url"
	"strings"
	"unicode/utf8"
)

// BadQueryParam names a key Postgres would refuse.
func BadQueryParam(q url.Values) string {
	for key, values := range q {
		for _, v := range values {
			if !utf8.ValidString(v) || strings.ContainsRune(v, 0) {
				return key
			}
		}
	}
	return ""
}
