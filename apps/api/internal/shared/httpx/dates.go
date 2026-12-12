package httpx

import (
	"strings"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
)

// ParseDateParam parses YYYY-MM-DD or RFC3339, else nil.
func ParseDateParam(s string) *time.Time {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil
	}
	if t, err := time.Parse("2006-01-02", s); err == nil {
		return &t
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		// An instant counts as its WIB day.
		y, m, d := t.In(tz.Jakarta()).Date()
		day := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
		return &day
	}
	return nil
}
