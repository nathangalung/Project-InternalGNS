package httpx

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
)

func TestRequireIfMatch(t *testing.T) {
	tests := []struct {
		name, header string
		want         int32
		ok           bool
		detail       string
	}{
		{"missing", "", 0, false, httperr.MsgIfMatchRequired},
		{"blank", "  ", 0, false, httperr.MsgIfMatchRequired},
		{"plain integer", "5", 5, true, ""},
		{"RFC 7232 quoted", `"7"`, 7, true, ""},
		{"empty quotes", `""`, 0, false, "invalid If-Match header"},
		{"unparseable", "abc", 0, false, "invalid If-Match header"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPut, "/", nil)
			if tt.header != "" {
				r.Header.Set("If-Match", tt.header)
			}
			w := httptest.NewRecorder()
			v, ok := RequireIfMatch(w, r)
			assert.Equal(t, tt.want, v)
			assert.Equal(t, tt.ok, ok)
			if !tt.ok {
				assert.Equal(t, http.StatusBadRequest, w.Code)
				assert.Contains(t, w.Body.String(), tt.detail)
			}
		})
	}
}
