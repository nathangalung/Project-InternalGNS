package auth

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/httprate"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/session"
	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

// clientIPKey keys limits by client IP.
func clientIPKey(r *http.Request) (string, error) {
	return httprate.CanonicalizeIP(middleware.GetClientIP(r.Context())), nil
}

// limitBy counts per client IP, monotonic clock.
func limitBy(requestLimit int) func(http.Handler) http.Handler {
	return httprate.LimitBy(requestLimit, time.Minute, clientIPKey,
		httprate.WithLimitCounter(newMonotonicCounter(time.Now)))
}

// Office shares the same IP, so cookie limits.
const (
	refreshPerIP     = 300
	refreshPerCookie = 20
)

// refreshCookieKey keys by cookie digest, not token.
func refreshCookieKey(r *http.Request) (string, error) {
	sum := sha256.Sum256([]byte(session.Read(r)))
	return hex.EncodeToString(sum[:]), nil
}

// Cookieless requests spend only the address ceiling.
func refreshLimit(perIP, perCookie int) func(http.Handler) http.Handler {
	byIP := limitBy(perIP)
	byCookie := httprate.LimitBy(perCookie, time.Minute, refreshCookieKey,
		httprate.WithLimitCounter(newMonotonicCounter(time.Now)))
	return func(next http.Handler) http.Handler {
		limited := byCookie(next)
		return byIP(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if session.Read(r) == "" {
				next.ServeHTTP(w, r)
				return
			}
			limited.ServeHTTP(w, r)
		}))
	}
}

// Address ceiling is loose, per-account budget tight.
const (
	loginPerIP      = 100
	loginPerAccount = 10
	passwordPerIP   = 100
	passwordPerUser = 5
)

// loginBodyMax bounds the 2-field login body.
const loginBodyMax = 4 << 10

// errLoginTooLarge marks an oversized body.
var errLoginTooLarge = errors.New("login body too large")

// loginAccountKey keys by address and email digest.
func loginAccountKey(r *http.Request) (string, error) {
	ip, _ := clientIPKey(r)
	raw, err := io.ReadAll(io.LimitReader(r.Body, loginBodyMax+1))
	if len(raw) > loginBodyMax {
		return "", errLoginTooLarge
	}
	r.Body = struct {
		io.Reader
		io.Closer
	}{io.MultiReader(bytes.NewReader(raw), r.Body), r.Body}
	var body struct {
		Email string `json:"email"`
	}
	if readable := err == nil && json.NewDecoder(bytes.NewReader(raw)).Decode(&body) == nil; !readable {
		return ip, nil
	}
	sum := sha256.Sum256([]byte(users.NormalizeEmail(body.Email)))
	return ip + "|" + hex.EncodeToString(sum[:]), nil
}

// loginKeyError renders the oversized body refusal.
func loginKeyError(w http.ResponseWriter, _ *http.Request, err error) {
	if errors.Is(err, errLoginTooLarge) {
		httperr.Render(w, httperr.PayloadTooLarge(httpx.BodyTooLargeDetail))
		return
	}
	httperr.Render(w, httperr.Internal("login rate limit failed"))
}

// loginLimit limits login calls.
func loginLimit(perIP, perAccount int) func(http.Handler) http.Handler {
	byIP := limitBy(perIP)
	byAccount := httprate.LimitBy(perAccount, time.Minute, loginAccountKey,
		httprate.WithLimitCounter(newMonotonicCounter(time.Now)),
		httprate.WithErrorHandler(loginKeyError))
	return func(next http.Handler) http.Handler {
		return byIP(byAccount(next))
	}
}

// userKey keys by signed-in user.
func userKey(r *http.Request) (string, error) {
	return strconv.FormatInt(deps.CurrentUserID(r.Context()), 10), nil
}

// passwordLimit limits password changes.
func passwordLimit(perIP, perUser int) func(http.Handler) http.Handler {
	byIP := limitBy(perIP)
	byUser := httprate.LimitBy(perUser, time.Minute, userKey,
		httprate.WithLimitCounter(newMonotonicCounter(time.Now)))
	return func(next http.Handler) http.Handler {
		return byIP(byUser(next))
	}
}

// loginGuard refuses unlisted Origin and non-JSON logins.
func loginGuard(o session.Origins) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if origin := r.Header.Get("Origin"); origin != "" && !o.Allowed(origin) {
				httperr.Render(w, httperr.Forbidden(session.DetailOriginRefused))
				return
			}
			if mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || mt != "application/json" {
				httperr.Render(w, httperr.Error{
					Type: "about:blank", Title: "Unsupported Media Type",
					Status: http.StatusUnsupportedMediaType, Detail: DetailJSONOnly,
				})
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func Routes(h *Handler, requireAuth func(http.Handler) http.Handler) chi.Router {
	r := chi.NewRouter()

	// Guards refuse before the limiter counts.
	r.With(loginGuard(h.origins), loginLimit(loginPerIP, loginPerAccount)).Post("/login", h.Login)
	guard := session.Guard(h.origins)
	r.With(guard, refreshLimit(refreshPerIP, refreshPerCookie)).Post("/refresh", h.Refresh)
	r.With(guard).Post("/logout", h.Logout)

	r.Group(func(r chi.Router) {
		r.Use(requireAuth)
		r.Get("/me", h.Me)
		r.With(passwordLimit(passwordPerIP, passwordPerUser)).Patch("/me/password", h.ChangeOwnPassword)
	})
	return r
}
