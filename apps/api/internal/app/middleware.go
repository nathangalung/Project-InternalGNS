package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"runtime/debug"
	"strings"
	"time"

	"github.com/go-chi/chi/v5/middleware"
	"github.com/nathangalung/internalgns/apps/api/internal/auth"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
)

// clientIP trusts XFF only from private peers.
func clientIP(next http.Handler) http.Handler {
	fromPeer := middleware.ClientIPFromRemoteAddr(next)
	// No usable last hop, use the peer.
	fromProxy := middleware.ClientIPFromXFFTrustedProxies(1)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if middleware.GetClientIPAddr(r.Context()).IsValid() {
			next.ServeHTTP(w, r)
			return
		}
		fromPeer.ServeHTTP(w, r)
	}))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if peerIsProxy(r.RemoteAddr) {
			fromProxy.ServeHTTP(w, r)
			return
		}
		fromPeer.ServeHTTP(w, r)
	})
}

// peerIsProxy trusts private, loopback peers.
func peerIsProxy(remoteAddr string) bool {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		host = remoteAddr
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return false
	}
	ip = ip.Unmap()
	return ip.IsPrivate() || ip.IsLoopback()
}

// Propagate request id header.
func requestIDResponseMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if id := middleware.GetReqID(r.Context()); id != "" {
			w.Header().Set(middleware.RequestIDHeader, id)
		}
		next.ServeHTTP(w, r)
	})
}

// recoverer logs panics as JSON 500s.
func recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			rvr := recover()
			if rvr == nil {
				return
			}
			if err, ok := rvr.(error); ok && errors.Is(err, http.ErrAbortHandler) {
				panic(rvr)
			}
			slog.ErrorContext(r.Context(), "panic",
				"panic", fmt.Sprint(rvr), "stack", string(debug.Stack()))
			httperr.Render(w, httperr.Internal("Server sedang bermasalah. Coba lagi sebentar lagi."))
		}()
		next.ServeHTTP(w, r)
	})
}

// loggedUserKey carries the user.
type loggedUserKey struct{}

// Per-request slog access logger.
func accessLogMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" || r.URL.Path == "/readyz" {
			next.ServeHTTP(w, r)
			return
		}
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		start := time.Now()
		// authMiddleware fills it.
		var userID int64
		next.ServeHTTP(ww, r.WithContext(context.WithValue(r.Context(), loggedUserKey{}, &userID)))
		elapsed := time.Since(start)
		status := ww.Status()
		// The slog handler already adds request_id.
		attrs := []slog.Attr{
			slog.String("method", r.Method),
			slog.String("path", r.URL.Path),
			slog.Int("status", status),
			slog.Int("bytes", ww.BytesWritten()),
			slog.Duration("duration", elapsed),
			slog.String("remote", middleware.GetClientIP(r.Context())),
		}
		if userID != 0 {
			attrs = append(attrs, slog.Int64("user_id", userID))
		}
		level := slog.LevelInfo
		switch {
		case status == httperr.StatusClientClosedRequest:
			// The client left first.
		case status == http.StatusServiceUnavailable:
			// Backpressure, keep it off 5xx alerts.
			level = slog.LevelWarn
		case status >= 500:
			level = slog.LevelError
		case status >= 400:
			level = slog.LevelWarn
		}
		slog.LogAttrs(r.Context(), level, "http_request", attrs...)
	})
}

// Only uploads exceed WriteTimeout (90s).
const (
	defaultRequestTimeout = 30 * time.Second
	// Renders need more, lualatex takes 45s.
	renderRequestTimeout = 60 * time.Second
	// Slow links need this long.
	uploadRequestTimeout = 10 * time.Minute
)

// requestTimeout picks a deadline per route.
func requestTimeout(def, render, upload time.Duration) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			d := def
			switch {
			case isStorageRoute(r.URL.Path):
				d = upload
				// Server timeouts sever slow transfers.
				rc, end := http.NewResponseController(w), time.Now().Add(d)
				if err := errors.Join(rc.SetReadDeadline(end), rc.SetWriteDeadline(end.Add(30*time.Second))); err != nil {
					slog.WarnContext(r.Context(), "transfer deadline not settable", "error", err.Error())
				}
			case isRenderRoute(r.URL.Path):
				d = render
			case isStreamRoute(r.URL.Path):
				// Streams run their own clocks.
				next.ServeHTTP(w, r)
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), d)
			defer cancel()
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// isStorageRoute spots the asset proxy.
func isStorageRoute(path string) bool {
	return strings.HasPrefix(path, "/api/v1/storage/")
}

// isStreamRoute spots the editor stream.
func isStreamRoute(path string) bool {
	rest, ok := strings.CutPrefix(path, "/api/v1/quotations/")
	if !ok {
		return false
	}
	id, ok := strings.CutSuffix(rest, "/events")
	return ok && id != "" && !strings.Contains(id, "/")
}

// isRenderRoute spots workbook and PDF routes.
func isRenderRoute(path string) bool {
	return strings.HasSuffix(path, ".xlsx") ||
		strings.HasSuffix(path, ".pdf") ||
		strings.HasSuffix(path, "/pdf")
}

// Set nosniff on every response.
func securityHeadersMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		// Nothing the API returns should run script.
		w.Header().Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		next.ServeHTTP(w, r)
	})
}

// Role refusal toast details.
const (
	detailRoleRefused   = rolegate.RefusedDetail
	detailBucketRefused = "Peran Anda tidak memiliki akses ke berkas ini."
)

// authorizeBucket needs key write access for writes.
func authorizeBucket(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		role, q := deps.CurrentUserRole(r.Context()), r.URL.Query()
		allowed := storage.CanReadBucket(role, q.Get("bucket"))
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			allowed = storage.CanWriteObject(role, q.Get("bucket"), q.Get("key"))
		}
		if !allowed {
			httperr.Render(w, httperr.Forbidden(detailBucketRefused))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// Cap request body size.
func bodyLimitMiddleware(maxBytes int64) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.Method {
			case http.MethodGet, http.MethodHead, http.MethodOptions, http.MethodDelete:
				next.ServeHTTP(w, r)
				return
			}
			// Asset uploads cap their own body.
			if strings.HasPrefix(r.URL.Path, "/api/v1/storage/") {
				next.ServeHTTP(w, r)
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
			next.ServeHTTP(w, r)
		})
	}
}

func authMiddleware(svc *auth.Service) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw := r.Header.Get("Authorization")
			token, ok := strings.CutPrefix(raw, "Bearer ")
			if !ok || token == "" {
				httperr.Render(w, httperr.Unauthorized(auth.DetailNotSignedIn))
				return
			}

			// Reads the live account on every request.
			ident, err := svc.Authenticate(r.Context(), token)
			switch {
			case errors.Is(err, auth.ErrSessionRevoked):
				httperr.Render(w, httperr.Unauthorized(auth.DetailSessionRevoked))
				return
			case errors.Is(err, auth.ErrInvalidToken):
				httperr.Render(w, httperr.Unauthorized(auth.DetailInvalidToken))
				return
			case err != nil:
				// A DB outage is no credential verdict.
				httperr.RenderDBErr(r.Context(), w, err)
				return
			}

			if logged, ok := r.Context().Value(loggedUserKey{}).(*int64); ok {
				*logged = ident.UserID
			}
			ctx := deps.WithUserID(r.Context(), ident.UserID)
			ctx = deps.WithUserRole(ctx, string(ident.Role))
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// requireRole gates subtrees by role.
func requireRole(roles ...string) func(http.Handler) http.Handler {
	allowed := make(map[string]struct{}, len(roles))
	for _, role := range roles {
		allowed[role] = struct{}{}
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if _, ok := allowed[deps.CurrentUserRole(r.Context())]; !ok {
				httperr.Render(w, httperr.Forbidden(detailRoleRefused))
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// readOnlyFor blocks writes, upload-url GET included.
func readOnlyFor(roles ...string) func(http.Handler) http.Handler {
	denied := make(map[string]struct{}, len(roles))
	for _, role := range roles {
		denied[role] = struct{}{}
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if _, ok := denied[deps.CurrentUserRole(r.Context())]; ok && isWrite(r) {
				httperr.Render(w, httperr.Forbidden(detailRoleRefused))
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// isWrite reports a state-changing request.
func isWrite(r *http.Request) bool {
	switch r.Method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return strings.HasSuffix(r.URL.Path, "/upload-url")
	}
	return true
}
