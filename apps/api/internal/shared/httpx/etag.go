package httpx

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
)

// RequireIfMatch parses If-Match, else 400.
func RequireIfMatch(w http.ResponseWriter, r *http.Request) (int32, bool) {
	raw := strings.TrimSpace(r.Header.Get("If-Match"))
	if raw == "" {
		httperr.Render(w, httperr.BadRequest(httperr.MsgIfMatchRequired))
		return 0, false
	}
	v, err := strconv.ParseInt(strings.Trim(raw, `"`), 10, 32)
	if err != nil {
		httperr.Render(w, httperr.BadRequest("invalid If-Match header"))
		return 0, false
	}
	return int32(v), true
}
