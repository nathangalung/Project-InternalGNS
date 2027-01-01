package app

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5/middleware"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/users"
)

// Decodes JSON log lines.
func logLines(t *testing.T, buf *bytes.Buffer) []map[string]any {
	t.Helper()
	var out []map[string]any
	for line := range strings.SplitSeq(strings.TrimSpace(buf.String()), "\n") {
		if line == "" {
			continue
		}
		var m map[string]any
		require.NoError(t, json.Unmarshal([]byte(line), &m), line)
		out = append(out, m)
	}
	return out
}

// Records carry the request id.
func TestNewLogger_StampsRequestID(t *testing.T) {
	var buf bytes.Buffer
	logger := NewLogger(&buf, slog.LevelInfo)
	ctx := context.WithValue(context.Background(), middleware.RequestIDKey, "req-42")

	logger.InfoContext(ctx, "plain")
	logger.With("slice", "invoices").InfoContext(ctx, "with attrs")
	logger.WithGroup("export").InfoContext(ctx, "with group", "rows", 3)
	logger.InfoContext(context.Background(), "no request")
	logger.DebugContext(ctx, "below level")

	lines := logLines(t, &buf)
	require.Len(t, lines, 4, "the debug record must be dropped at info level")
	for _, l := range lines[:2] {
		assert.Equal(t, "req-42", l["request_id"], l["msg"])
	}
	assert.Equal(t, "invoices", lines[1]["slice"])
	group, ok := lines[2]["export"].(map[string]any)
	require.True(t, ok, "group missing: %v", lines[2])
	assert.EqualValues(t, 3, group["rows"])
	assert.NotContains(t, lines[3], "request_id", "no id, no stamp")
}

// Access and handler logs join.
func TestNewLogger_JoinsAccessLog(t *testing.T) {
	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(NewLogger(&buf, slog.LevelInfo))
	t.Cleanup(func() { slog.SetDefault(prev) })

	h := middleware.RequestID(accessLogMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		slog.ErrorContext(r.Context(), "handler failed")
		w.WriteHeader(http.StatusInternalServerError)
	})))
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/v1/x", nil))

	lines := logLines(t, &buf)
	require.Len(t, lines, 2)
	assert.Equal(t, "handler failed", lines[0]["msg"])
	assert.Equal(t, "http_request", lines[1]["msg"])
	assert.NotEmpty(t, lines[0]["request_id"])
	assert.Equal(t, lines[0]["request_id"], lines[1]["request_id"])
}

// LOG_LEVEL maps onto slog levels.
func TestConfig_SlogLevel(t *testing.T) {
	cases := []struct {
		in   string
		want slog.Level
	}{
		{"debug", slog.LevelDebug},
		{" DEBUG ", slog.LevelDebug},
		{"info", slog.LevelInfo},
		{"warn", slog.LevelWarn},
		{"warning", slog.LevelWarn},
		{"error", slog.LevelError},
		{"", slog.LevelInfo},
		{"verbose", slog.LevelInfo},
	}
	for _, c := range cases {
		assert.Equal(t, c.want, Config{LogLevel: c.in}.SlogLevel(), "LOG_LEVEL=%q", c.in)
	}
}

// Access lines name the user.
func TestAccessLog_NamesTheUser(t *testing.T) {
	svc, repo, ctx := mkSvcWithRepo(t)
	u := mkMiddlewareUser(t, ctx, repo, users.RoleFinanceInput)
	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(NewLogger(&buf, slog.LevelInfo))
	t.Cleanup(func() { slog.SetDefault(prev) })

	h := accessLogMiddleware(authMiddleware(svc)(requireRole("superadmin")(http.NotFoundHandler())))
	token := mkToken(t, strconv.FormatInt(u.ID, 10))
	for _, header := range []string{"Bearer " + token, ""} {
		r := httptest.NewRequest(http.MethodGet, "/api/v1/users", nil)
		r.Header.Set("Authorization", header)
		h.ServeHTTP(httptest.NewRecorder(), r)
	}

	lines := logLines(t, &buf)
	require.Len(t, lines, 2)
	assert.EqualValues(t, http.StatusForbidden, lines[0]["status"])
	assert.EqualValues(t, u.ID, lines[0]["user_id"])
	assert.NotContains(t, lines[1], "user_id", "nobody signed in")
	for _, secret := range []string{u.Email, u.Name, token} {
		assert.NotContains(t, buf.String(), secret)
	}
}
