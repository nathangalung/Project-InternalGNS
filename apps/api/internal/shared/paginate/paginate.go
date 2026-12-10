package paginate

import (
	"net/http"
	"strconv"
)

// MaxLimit caps limits, matching listq.Page.
const MaxLimit = 200

// Parse reads ?limit (default 50) and ?offset.
func Parse(r *http.Request) (limit, offset int) {
	limit = ParseLimit(r, 50)
	if s := r.URL.Query().Get("offset"); s != "" {
		if v, err := strconv.Atoi(s); err == nil && v >= 0 {
			offset = v
		}
	}
	return
}

// ParseLimit reads ?limit, clamping above MaxLimit.
func ParseLimit(r *http.Request, def int) int {
	if s := r.URL.Query().Get("limit"); s != "" {
		if v, err := strconv.Atoi(s); err == nil {
			return Clamp(v, def)
		}
	}
	return def
}

// Clamp bounds a limit to (0, MaxLimit].
func Clamp(v, def int) int {
	if v <= 0 {
		return def
	}
	return min(v, MaxLimit)
}
