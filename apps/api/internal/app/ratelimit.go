package app

import (
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
)

// rateLimitDetail explains a limiter refusal.
const rateLimitDetail = "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi."

// problemJSON429 rewrites httprate 429s as problem+json.
func problemJSON429(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(&problem429Writer{ResponseWriter: w}, r)
	})
}

// problem429Writer rewrites plain-text 429s.
type problem429Writer struct {
	http.ResponseWriter
	headerWritten bool
	replaced      bool
}

// Unwrap exposes the writer to ResponseController.
func (w *problem429Writer) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *problem429Writer) WriteHeader(status int) {
	if w.headerWritten {
		return
	}
	w.headerWritten = true
	// Keep a handler's own problem+json.
	if status != http.StatusTooManyRequests ||
		w.Header().Get("Content-Type") == "application/problem+json" {
		w.ResponseWriter.WriteHeader(status)
		return
	}
	w.replaced = true
	body, err := json.Marshal(httperr.TooManyRequests(rateLimitDetail))
	if err != nil {
		w.ResponseWriter.WriteHeader(status)
		return
	}
	body = append(body, '\n')
	// Limiter headers stay as written.
	w.Header().Set("Content-Type", "application/problem+json")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.ResponseWriter.WriteHeader(status)
	_, _ = w.ResponseWriter.Write(body)
}

func (w *problem429Writer) Write(p []byte) (int, error) {
	if !w.headerWritten {
		w.WriteHeader(http.StatusOK)
	}
	if w.replaced {
		// Swallow the limiter's replaced plain text.
		return len(p), nil
	}
	return w.ResponseWriter.Write(p)
}
