package httpx

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
)

// PathID parses an int64 id, else 400.
func PathID(w http.ResponseWriter, r *http.Request, name, msg string) (int64, bool) {
	id, err := strconv.ParseInt(chi.URLParam(r, name), 10, 64)
	if err != nil {
		httperr.Render(w, httperr.BadRequest(msg))
		return 0, false
	}
	return id, true
}

// BodyTooLargeDetail explains a 413.
const BodyTooLargeDetail = "Data yang dikirim terlalu besar. Kurangi isian lalu coba lagi."

// DecodeJSON decodes into dst, else 413/400.
func DecodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	return decodeJSON(w, r, dst, false)
}

// DecodeOptionalJSON is DecodeJSON allowing an empty body.
func DecodeOptionalJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	if r.Body == nil {
		return true
	}
	return decodeJSON(w, r, dst, true)
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any, optional bool) bool {
	err := json.NewDecoder(r.Body).Decode(dst)
	if err == nil || optional && errors.Is(err, io.EOF) {
		return true
	}
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		httperr.Render(w, httperr.PayloadTooLarge(BodyTooLargeDetail))
		return false
	}
	httperr.Render(w, httperr.BadRequest("invalid json"))
	return false
}
