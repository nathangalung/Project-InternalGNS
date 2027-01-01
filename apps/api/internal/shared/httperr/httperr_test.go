package httperr

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestError_Error(t *testing.T) {
	e := Error{Title: "Bad Request", Detail: "x missing"}
	assert.Equal(t, "Bad Request: x missing", e.Error())
}

func TestRender(t *testing.T) {
	rec := httptest.NewRecorder()
	Render(rec, BadRequest("nope"))
	res := rec.Result()
	defer res.Body.Close()

	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
	assert.Equal(t, "application/problem+json", res.Header.Get("Content-Type"))

	var body Error
	require.NoError(t, json.NewDecoder(res.Body).Decode(&body))
	assert.Equal(t, "Bad Request", body.Title)
	assert.Equal(t, "nope", body.Detail)
}

func TestFactories(t *testing.T) {
	cases := []struct {
		name   string
		got    Error
		status int
		title  string
	}{
		{"BadRequest", BadRequest("a"), http.StatusBadRequest, "Bad Request"},
		{"Unauthorized", Unauthorized("b"), http.StatusUnauthorized, "Unauthorized"},
		{"Forbidden", Forbidden("c"), http.StatusForbidden, "Forbidden"},
		{"NotFound", NotFound("d"), http.StatusNotFound, "Not Found"},
		{"Conflict", Conflict("e"), http.StatusConflict, "Conflict"},
		{"Internal", Internal("f"), http.StatusInternalServerError, "Internal Server Error"},
		{"PayloadTooLarge", PayloadTooLarge("g"), http.StatusRequestEntityTooLarge, "Payload Too Large"},
		{"TooManyRequests", TooManyRequests("h"), http.StatusTooManyRequests, "Too Many Requests"},
		{"BadGateway", BadGateway("i"), http.StatusBadGateway, "Bad Gateway"},
		{"ServiceUnavailable", ServiceUnavailable("j"), http.StatusServiceUnavailable, "Service Unavailable"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.status, tc.got.Status)
			assert.Equal(t, tc.title, tc.got.Title)
			assert.Equal(t, "about:blank", tc.got.Type)
		})
	}
}

func TestUnprocessable(t *testing.T) {
	e := Unprocessable(map[string]string{"field": "msg"})
	assert.Equal(t, http.StatusUnprocessableEntity, e.Status)
	assert.Equal(t, "Unprocessable Entity", e.Title)
	assert.Equal(t, "msg", e.Fields["field"])
	// Detail carries messages, never field names.
	assert.Equal(t, "msg", e.Detail)
}

// Detail keeps each field message.
func TestUnprocessable_DetailKeepsFieldMessages(t *testing.T) {
	e := Unprocessable(map[string]string{
		"email":    "Email wajib diisi.",
		"password": "Kata sandi wajib diisi.",
	})
	// Sorted by field name, not map order.
	assert.Equal(t, "Email wajib diisi. Kata sandi wajib diisi.", e.Detail)
	assert.NotContains(t, e.Detail, "email")
	assert.NotContains(t, e.Detail, "password")
}

func TestUnprocessable_DetailIsStableAcrossRuns(t *testing.T) {
	fields := map[string]string{"a": "nama", "b": "email", "c": "telepon", "d": "alamat"}
	want := Unprocessable(fields).Detail
	for range 50 {
		assert.Equal(t, want, Unprocessable(fields).Detail)
	}
}

// Blank fields fall back to generic prose.
func TestUnprocessable_BlankFieldsFallBackToGenericProse(t *testing.T) {
	assert.Equal(t, genericInvalidPayload, Unprocessable(nil).Detail)
	assert.Equal(t, genericInvalidPayload, Unprocessable(map[string]string{}).Detail)
	assert.Equal(t, genericInvalidPayload, Unprocessable(map[string]string{"name": "  "}).Detail)
}

func TestUnprocessableDetail(t *testing.T) {
	e := UnprocessableDetail("kenapa gagal", map[string]string{"name": "required"})
	assert.Equal(t, http.StatusUnprocessableEntity, e.Status)
	assert.Equal(t, "kenapa gagal", e.Detail)
	assert.Equal(t, "required", e.Fields["name"])
}

// Every 422 carries prose in Detail.
func TestUnprocessable_AlwaysHasDetail(t *testing.T) {
	codes := []string{"P0001", "P0012", "P0014", "23502", "23514", "22P02", "22003"}
	for _, code := range codes {
		t.Run(code, func(t *testing.T) {
			got := FromDBErr(&pgconn.PgError{Code: code, Message: "raised message"})
			require.Equal(t, http.StatusUnprocessableEntity, got.Status)
			assert.NotEmpty(t, got.Detail)
			assert.NotContains(t, got.Fields, "db")
			assert.NotContains(t, got.Fields, "field")
		})
	}
}

func TestFromDBErr_SQLSTATE(t *testing.T) {
	cases := []struct {
		code   string
		status int
	}{
		{"P0001", http.StatusUnprocessableEntity},
		{"P0011", http.StatusNotFound},
		{"P0012", http.StatusUnprocessableEntity},
		{"P0013", http.StatusConflict},
		{"P0014", http.StatusUnprocessableEntity},
		{"23503", http.StatusNotFound},
		{"23505", http.StatusConflict},
		{"23502", http.StatusUnprocessableEntity},
		{"23514", http.StatusUnprocessableEntity},
		{"22P02", http.StatusUnprocessableEntity},
		{"22003", http.StatusUnprocessableEntity},
	}
	for _, tc := range cases {
		t.Run(tc.code, func(t *testing.T) {
			pgErr := &pgconn.PgError{Code: tc.code, Message: "x"}
			got := FromDBErr(pgErr)
			assert.Equal(t, tc.status, got.Status)
		})
	}
}

// Business raises keep their message.
func TestFromDBErr_BusinessCodesKeepMessage(t *testing.T) {
	got := FromDBErr(&pgconn.PgError{Code: "P0014", Message: "discount_pct must be between 0 and 100"})
	assert.Equal(t, "discount_pct must be between 0 and 100", got.Detail)

	got = FromDBErr(&pgconn.PgError{Code: "P0013", Message: "PO 7 has an invoice; cannot revert from DELIVERED"})
	assert.Equal(t, "PO 7 has an invoice; cannot revert from DELIVERED", got.Detail)
}

// RAISE with COLUMN maps to that field.
func TestFromDBErr_ValidationColumn(t *testing.T) {
	cases := []struct {
		name       string
		err        *pgconn.PgError
		wantFields map[string]string
	}{
		{"named input", &pgconn.PgError{Code: "P0014", Message: "Pilih klien lain.", ColumnName: "clientId"},
			map[string]string{"clientId": "Pilih klien lain."}},
		{"no input named", &pgconn.PgError{Code: "P0014", Message: "Pilih klien lain."}, nil},
		{"other code ignores it", &pgconn.PgError{Code: "P0012", Message: "Pilih klien lain.", ColumnName: "clientId"}, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := FromDBErr(tc.err)
			assert.Equal(t, http.StatusUnprocessableEntity, got.Status)
			assert.Equal(t, "Pilih klien lain.", got.Detail)
			assert.Equal(t, tc.wantFields, got.Fields)
		})
	}
}

func TestFromDBErr_Fallback(t *testing.T) {
	got := FromDBErr(errors.New("plain"))
	assert.Equal(t, http.StatusInternalServerError, got.Status)
	// Raw error text never reaches the client.
	assert.Equal(t, "Server sedang bermasalah. Coba lagi sebentar lagi.", got.Detail)
	assert.NotContains(t, got.Detail, "plain")
}

func TestFromDBErr_UnknownPgCode(t *testing.T) {
	pgErr := &pgconn.PgError{Code: "99999", Message: "x"}
	got := FromDBErr(pgErr)
	assert.Equal(t, http.StatusInternalServerError, got.Status)
}

func TestRenderDBErr_Conflict(t *testing.T) {
	rec := httptest.NewRecorder()
	RenderDBErr(context.Background(), rec, &pgconn.PgError{Code: "23505", Message: "dup"})
	res := rec.Result()
	defer res.Body.Close()
	assert.Equal(t, http.StatusConflict, res.StatusCode)
}

// ctxCapture records handler contexts.
type ctxCapture struct {
	slog.Handler
	seen   []context.Context
	levels []slog.Level
	msgs   []string
}

func (h *ctxCapture) Handle(ctx context.Context, r slog.Record) error {
	h.seen = append(h.seen, ctx)
	h.levels = append(h.levels, r.Level)
	h.msgs = append(h.msgs, r.Message)
	return nil
}

func (h *ctxCapture) Enabled(context.Context, slog.Level) bool { return true }

type ctxProbeKey struct{}

func TestRenderDBErr_LogsWithRequestContext(t *testing.T) {
	cases := []struct {
		name       string
		err        error
		wantStatus int
		wantLevel  slog.Level
		wantMsg    string
	}{
		{"server error", errors.New("boom"), http.StatusInternalServerError, slog.LevelError, "unhandled server error"},
		{"deadline exceeded", context.DeadlineExceeded, http.StatusServiceUnavailable, slog.LevelWarn, "request deadline exceeded"},
		// The client left, nothing failed here.
		{"client cancelled", fmt.Errorf("list quotations: %w", context.Canceled),
			StatusClientClosedRequest, slog.LevelInfo, "request canceled by client"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			cap := &ctxCapture{Handler: slog.NewJSONHandler(io.Discard, nil)}
			prev := slog.Default()
			slog.SetDefault(slog.New(cap))
			t.Cleanup(func() { slog.SetDefault(prev) })

			ctx := context.WithValue(context.Background(), ctxProbeKey{}, "req-1")
			rec := httptest.NewRecorder()
			RenderDBErr(ctx, rec, c.err)

			res := rec.Result()
			defer res.Body.Close()
			assert.Equal(t, c.wantStatus, res.StatusCode)
			require.Len(t, cap.seen, 1, "expected exactly 1 log record")
			assert.Equal(t, c.wantLevel, cap.levels[0])
			assert.Equal(t, c.wantMsg, cap.msgs[0])
			assert.Equal(t, "req-1", cap.seen[0].Value(ctxProbeKey{}),
				"log record must carry the request context so request_id is stamped")
		})
	}
}

// Mapped SQLSTATEs are named in shared/db.
func TestFromDBErr_NamedSQLStates(t *testing.T) {
	cases := []struct {
		name   string
		code   string
		status int
	}{
		{"raise exception", db.SQLStateRaiseException, http.StatusUnprocessableEntity},
		{"not found", db.SQLStateNotFound, http.StatusNotFound},
		{"invalid transition", db.SQLStateInvalidTransition, http.StatusUnprocessableEntity},
		{"blocked by related", db.SQLStateBlockedByRelated, http.StatusConflict},
		{"validation", db.SQLStateValidation, http.StatusUnprocessableEntity},
		{"unique violation", db.SQLStateUniqueViolation, http.StatusConflict},
		{"foreign key violation", db.SQLStateForeignKeyViolation, http.StatusNotFound},
		{"not null violation", db.SQLStateNotNullViolation, http.StatusUnprocessableEntity},
		{"check violation", db.SQLStateCheckViolation, http.StatusUnprocessableEntity},
		{"invalid text representation", db.SQLStateInvalidTextRepresentation, http.StatusUnprocessableEntity},
		{"numeric out of range", db.SQLStateNumericOutOfRange, http.StatusUnprocessableEntity},
		{"string too long", db.SQLStateStringDataRightTruncation, http.StatusUnprocessableEntity},
		{"invalid datetime format", db.SQLStateInvalidDatetimeFormat, http.StatusUnprocessableEntity},
		{"datetime overflow", db.SQLStateDatetimeFieldOverflow, http.StatusUnprocessableEntity},
		{"character not in repertoire", db.SQLStateCharacterNotInRepertoire, http.StatusUnprocessableEntity},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := FromDBErr(&pgconn.PgError{Code: tc.code, Message: "x"})
			assert.Equal(t, tc.status, got.Status)
		})
	}
}

// SQLSTATE values match the plpgsql ERRCODEs.
func TestSQLStateValues(t *testing.T) {
	cases := []struct {
		name string
		got  string
		want string
	}{
		{"version mismatch", db.SQLStateVersionMismatch, "P0010"},
		{"not found", db.SQLStateNotFound, "P0011"},
		{"invalid transition", db.SQLStateInvalidTransition, "P0012"},
		{"blocked by related", db.SQLStateBlockedByRelated, "P0013"},
		{"validation", db.SQLStateValidation, "P0014"},
		{"edit locked", db.SQLStateEditLocked, "P0015"},
		{"unpriced line", db.SQLStateUnpricedLine, "P0100"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, tc.got)
		})
	}
}

// Unstorable values are client errors, not 500.
func TestFromDBErr_DataExceptionsAreClientErrors(t *testing.T) {
	cases := []struct {
		name   string
		code   string
		detail string
	}{
		{"character not in repertoire", "22021",
			"Isian mengandung karakter yang tidak dapat disimpan. Hapus karakter tersebut lalu coba lagi."},
		{"string data right truncation", "22001",
			"Isian terlalu panjang. Persingkat isian lalu simpan kembali."},
		{"invalid datetime format", "22007",
			"Tanggal tidak dikenali. Pilih tanggal dari kalender."},
		{"datetime field overflow", "22008",
			"Tanggal di luar rentang yang diizinkan. Periksa kembali tanggalnya."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := FromDBErr(&pgconn.PgError{Code: tc.code, Message: "raw pg text"})
			assert.Equal(t, http.StatusUnprocessableEntity, got.Status)
			assert.Equal(t, tc.detail, got.Detail)
			assert.NotContains(t, got.Detail, "raw pg text")
		})
	}
}

// Constraint refusals read in Indonesian.
func TestFromDBErr_ConstraintDetailsIndonesian(t *testing.T) {
	cases := []struct {
		code   string
		status int
		detail string
	}{
		{db.SQLStateUniqueViolation, http.StatusConflict,
			"Data dengan nilai yang sama sudah ada. Periksa isian yang harus unik."},
		{db.SQLStateForeignKeyViolation, http.StatusNotFound,
			"Data yang dirujuk tidak ditemukan. Muat ulang halaman lalu coba lagi."},
	}
	for _, tc := range cases {
		t.Run(tc.code, func(t *testing.T) {
			got := FromDBErr(&pgconn.PgError{Code: tc.code, Message: "raw pg text"})
			assert.Equal(t, tc.status, got.Status)
			assert.Equal(t, tc.detail, got.Detail)
		})
	}
}

// A stale version is a tagged 409.
func TestVersionConflict(t *testing.T) {
	e := VersionConflict()
	assert.Equal(t, http.StatusConflict, e.Status)
	assert.Equal(t, "Conflict", e.Title)
	assert.Equal(t, "version_conflict", e.Code)
	assert.Equal(t, VersionConflictCode, e.Code)
	assert.Equal(t, "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.", e.Detail)

	rec := httptest.NewRecorder()
	Render(rec, e)
	var body map[string]any
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&body))
	assert.Equal(t, "version_conflict", body["code"])
}

// Untagged problems omit code.
func TestRender_OmitsEmptyCode(t *testing.T) {
	rec := httptest.NewRecorder()
	Render(rec, Conflict("x"))
	var body map[string]any
	require.NoError(t, json.NewDecoder(rec.Body).Decode(&body))
	assert.NotContains(t, body, "code")
}

// Extension members reach the wire.
func TestRenderAs(t *testing.T) {
	type extended struct {
		Error
		Issues []string `json:"issues"`
	}
	rec := httptest.NewRecorder()
	RenderAs(rec, http.StatusUnprocessableEntity, extended{Error: Unprocessable(map[string]string{"a": "b"}), Issues: []string{"x"}})
	res := rec.Result()
	defer res.Body.Close()

	assert.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
	assert.Equal(t, "application/problem+json", res.Header.Get("Content-Type"))
	var body map[string]any
	require.NoError(t, json.NewDecoder(res.Body).Decode(&body))
	assert.Equal(t, "b", body["detail"])
	assert.Equal(t, []any{"x"}, body["issues"])
}

// Another editor's lock is tagged edit_locked.
func TestFromDBErr_EditLocked(t *testing.T) {
	got := FromDBErr(&pgconn.PgError{Code: "P0015", Message: "Sedang diubah oleh Budi."})
	assert.Equal(t, http.StatusConflict, got.Status)
	assert.Equal(t, EditLockedCode, got.Code)
	assert.Equal(t, "edit_locked", got.Code)
	assert.Equal(t, "Sedang diubah oleh Budi.", got.Detail)
}

// Detail joins deduped messages as sentences.
func TestUnprocessable_DetailJoinsSentences(t *testing.T) {
	cases := []struct {
		name   string
		fields map[string]string
		want   string
	}{
		{"shared message once", map[string]string{"email": "Isi email atau nomor telepon.", "phone": "Isi email atau nomor telepon."},
			"Isi email atau nomor telepon."},
		{"bare messages get a stop", map[string]string{"a": "nama", "b": "email"}, "nama. email."},
		{"single bare message kept", map[string]string{"a": "required"}, "required"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := Unprocessable(c.fields).Detail
			assert.Equal(t, c.want, got)
			assert.NotContains(t, got, ";")
		})
	}
}

// Refused deletes are tagged in_use.
func TestInUse(t *testing.T) {
	cases := []struct {
		name string
		uses []string
		want string
	}{
		{"single use", []string{"3 quotation"}, "Klien ini sudah dipakai di 3 quotation. Nonaktifkan saja."},
		{"uses joined by dan", []string{"2 quotation", "1 PO"}, "Klien ini sudah dipakai di 2 quotation dan 1 PO. Nonaktifkan saja."},
		{"uses joined by comma and dan", []string{"3 quotation", "2 PO", "1 invoice"},
			"Klien ini sudah dipakai di 3 quotation, 2 PO dan 1 invoice. Nonaktifkan saja."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := InUse("Klien ini", tc.uses)
			assert.Equal(t, http.StatusConflict, e.Status)
			assert.Equal(t, "in_use", e.Code)
			assert.Equal(t, InUseCode, e.Code)
			assert.Equal(t, tc.want, e.Detail)
		})
	}
}

// Lock conflicts are retryable.
func TestFromDBErr_LockConflicts(t *testing.T) {
	for code, name := range map[string]string{
		"55P03": db.SQLStateLockNotAvailable,
		"40P01": db.SQLStateDeadlockDetected,
	} {
		assert.Equal(t, code, name)
		got := FromDBErr(&pgconn.PgError{Code: code, Message: "deadlock detected"})
		assert.Equal(t, http.StatusConflict, got.Status, code)
		assert.Equal(t, "Data ini sedang dipakai pengguna lain. Coba lagi sebentar lagi.", got.Detail, code)
	}
}

func TestRenderLookup(t *testing.T) {
	missing := errors.New("missing")
	tests := []struct {
		name     string
		err      error
		rendered bool
		status   int
	}{
		{"no error", nil, false, http.StatusOK},
		{"not found", fmt.Errorf("read: %w", missing), true, http.StatusNotFound},
		{"other", errors.New("boom"), true, http.StatusInternalServerError},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			got := RenderLookup(context.Background(), w, tt.err, missing, "item not found")
			assert.Equal(t, tt.rendered, got)
			assert.Equal(t, tt.status, w.Code)
		})
	}
}
