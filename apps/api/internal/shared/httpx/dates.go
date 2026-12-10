package httpx

import (
	"strings"
	"time"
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
		return &t
	}
	return nil
}
