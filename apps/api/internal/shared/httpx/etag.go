package httpx

import (
	"errors"
	"strconv"
	"strings"
)

// ParseIfMatch reads an optionally quoted integer version.
func ParseIfMatch(raw string) (*int32, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	raw = strings.Trim(raw, `"`)
	v, err := strconv.ParseInt(raw, 10, 32)
	if err != nil {
		return nil, errors.New("invalid If-Match header")
	}
	r32 := int32(v)
	return &r32, nil
}
