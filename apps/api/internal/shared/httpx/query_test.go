package httpx

import (
	"net/url"
	"testing"
)

func TestBadQueryParam(t *testing.T) {
	tests := []struct {
		name string
		q    url.Values
		want string
	}{
		{"clean", url.Values{"q": {"baut"}}, ""},
		{"nul byte", url.Values{"q": {"a\x00b"}}, "q"},
		{"invalid utf8", url.Values{"name": {"\xff"}}, "name"},
		{"empty", url.Values{}, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := BadQueryParam(tt.q); got != tt.want {
				t.Errorf("BadQueryParam = %q, want %q", got, tt.want)
			}
		})
	}
}
