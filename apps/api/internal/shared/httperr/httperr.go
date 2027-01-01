package httperr

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
)

// Error is the wire-shape problem response.
type Error struct {
	Type     string            `json:"type"`
	Title    string            `json:"title"`
	Status   int               `json:"status"`
	Detail   string            `json:"detail,omitempty"`
	Instance string            `json:"instance,omitempty"`
	Fields   map[string]string `json:"fields,omitempty"`
	// Code is a stable tag, never shown.
	Code string `json:"code,omitempty"`
}

func (e Error) Error() string { return e.Title + ": " + e.Detail }

// Render writes the error as JSON.
func Render(w http.ResponseWriter, e Error) {
	RenderAs(w, e.Status, e)
}

// RenderAs writes an extended problem body.
func RenderAs(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func BadRequest(detail string) Error {
	return Error{Type: "about:blank", Title: "Bad Request", Status: http.StatusBadRequest, Detail: detail}
}
func Unauthorized(detail string) Error {
	return Error{Type: "about:blank", Title: "Unauthorized", Status: http.StatusUnauthorized, Detail: detail}
}
func Forbidden(detail string) Error {
	return Error{Type: "about:blank", Title: "Forbidden", Status: http.StatusForbidden, Detail: detail}
}
func NotFound(detail string) Error {
	return Error{Type: "about:blank", Title: "Not Found", Status: http.StatusNotFound, Detail: detail}
}
func Conflict(detail string) Error {
	return Error{Type: "about:blank", Title: "Conflict", Status: http.StatusConflict, Detail: detail}
}

// MsgIfMatchRequired answers a missing If-Match.
const MsgIfMatchRequired = "Versi data tidak terkirim. Muat ulang lalu coba lagi."

// VersionConflictCode tags a stale If-Match.
const VersionConflictCode = "version_conflict"

const versionConflictDetail = "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi."

// VersionConflict is the optimistic-lock 409.
func VersionConflict() Error {
	e := Conflict(versionConflictDetail)
	e.Code = VersionConflictCode
	return e
}

// EditLockedCode tags another editor's lock.
const EditLockedCode = "edit_locked"

// InUseCode tags a refused delete.
const InUseCode = "in_use"

// InUse refuses deleting a used record.
func InUse(subject string, uses []string) Error {
	list := uses[len(uses)-1]
	if len(uses) > 1 {
		list = strings.Join(uses[:len(uses)-1], ", ") + " dan " + list
	}
	e := Conflict(subject + " sudah dipakai di " + list + ". Nonaktifkan saja.")
	e.Code = InUseCode
	return e
}

// genericInvalidPayload is the fallback detail.
const genericInvalidPayload = "Data yang dikirim tidak valid. Periksa kembali isian Anda."

// UnprocessableDetail carries prose plus fields.
func UnprocessableDetail(detail string, fields map[string]string) Error {
	return Error{
		Type:   "about:blank",
		Title:  "Unprocessable Entity",
		Status: http.StatusUnprocessableEntity,
		Detail: detail,
		Fields: fields,
	}
}

// Unprocessable builds Detail from field messages.
func Unprocessable(fields map[string]string) Error {
	return UnprocessableDetail(fieldsDetail(fields), fields)
}

// fieldsDetail joins messages, not keys.
func fieldsDetail(fields map[string]string) string {
	keys := make([]string, 0, len(fields))
	for k, v := range fields {
		if strings.TrimSpace(v) != "" {
			keys = append(keys, k)
		}
	}
	if len(keys) == 0 {
		return genericInvalidPayload
	}
	// Sort keys for a stable message.
	sort.Strings(keys)
	msgs := make([]string, 0, len(keys))
	for _, k := range keys {
		if m := strings.TrimSpace(fields[k]); !slices.Contains(msgs, m) {
			msgs = append(msgs, m)
		}
	}
	if len(msgs) == 1 {
		return msgs[0]
	}
	// Join as sentences, each with a stop.
	for i, m := range msgs {
		if !strings.HasSuffix(m, ".") && !strings.HasSuffix(m, "?") && !strings.HasSuffix(m, "!") {
			msgs[i] = m + "."
		}
	}
	return strings.Join(msgs, " ")
}
func PayloadTooLarge(detail string) Error {
	return Error{Type: "about:blank", Title: "Payload Too Large", Status: http.StatusRequestEntityTooLarge, Detail: detail}
}
func TooManyRequests(detail string) Error {
	return Error{Type: "about:blank", Title: "Too Many Requests", Status: http.StatusTooManyRequests, Detail: detail}
}
func Internal(detail string) Error {
	return Error{Type: "about:blank", Title: "Internal Server Error", Status: http.StatusInternalServerError, Detail: detail}
}
func BadGateway(detail string) Error {
	return Error{Type: "about:blank", Title: "Bad Gateway", Status: http.StatusBadGateway, Detail: detail}
}
func ServiceUnavailable(detail string) Error {
	return Error{Type: "about:blank", Title: "Service Unavailable", Status: http.StatusServiceUnavailable, Detail: detail}
}

// FromDBErr maps SQLSTATE to a curated problem.
func FromDBErr(err error) Error {
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok {
		switch pgErr.Code {
		case db.SQLStateRaiseException, db.SQLStateInvalidTransition, db.SQLStateValidation:
			// Intentional plpgsql raises are safe to show.
			if pgErr.Code == db.SQLStateValidation && pgErr.ColumnName != "" {
				return Unprocessable(map[string]string{pgErr.ColumnName: pgErr.Message})
			}
			return UnprocessableDetail(pgErr.Message, nil)
		case db.SQLStateNotFound:
			return NotFound(pgErr.Message)
		case db.SQLStateEditLocked:
			e := Conflict(pgErr.Message)
			e.Code = EditLockedCode
			return e
		case db.SQLStateBlockedByRelated:
			// Blocked by a related record's state.
			return Conflict(pgErr.Message)
		case db.SQLStateForeignKeyViolation:
			return NotFound("Data yang dirujuk tidak ditemukan. Muat ulang halaman lalu coba lagi.")
		case db.SQLStateUniqueViolation:
			return Conflict("Data dengan nilai yang sama sudah ada. Periksa isian yang harus unik.")
		// Lock held elsewhere, retry works.
		case db.SQLStateLockNotAvailable, db.SQLStateDeadlockDetected:
			return Conflict("Data ini sedang dipakai pengguna lain. Coba lagi sebentar lagi.")
		// Name the remedy, not the column.
		case db.SQLStateNotNullViolation:
			return UnprocessableDetail("Ada isian wajib yang masih kosong. Lengkapi data lalu simpan kembali.", nil)
		case db.SQLStateCheckViolation:
			return UnprocessableDetail("Ada isian yang tidak sesuai. Periksa lagi isian Anda.", nil)
		case db.SQLStateInvalidTextRepresentation:
			return UnprocessableDetail("Ada isian yang formatnya tidak sesuai. Periksa tanggal, angka, dan pilihan yang dipilih.", nil)
		case db.SQLStateNumericOutOfRange:
			return UnprocessableDetail("Nilai angka di luar batas yang diizinkan. Masukkan angka yang lebih kecil.", nil)
		// Unstorable input is a client error.
		case db.SQLStateCharacterNotInRepertoire:
			return UnprocessableDetail("Isian mengandung karakter yang tidak dapat disimpan. Hapus karakter tersebut lalu coba lagi.", nil)
		case db.SQLStateStringDataRightTruncation:
			return UnprocessableDetail("Isian terlalu panjang. Persingkat isian lalu simpan kembali.", nil)
		case db.SQLStateInvalidDatetimeFormat:
			return UnprocessableDetail("Tanggal tidak dikenali. Pilih tanggal dari kalender.", nil)
		case db.SQLStateDatetimeFieldOverflow:
			return UnprocessableDetail("Tanggal di luar rentang yang diizinkan. Periksa kembali tanggalnya.", nil)
		}
	}
	// Never leak raw error text.
	return Internal("Server sedang bermasalah. Coba lagi sebentar lagi.")
}

// RenderDBErr renders err, logging with request context.
func RenderDBErr(ctx context.Context, w http.ResponseWriter, err error) {
	if RenderCanceled(ctx, w, err) {
		return
	}
	// Deadline is backpressure: 503, logged Warn.
	if errors.Is(err, context.DeadlineExceeded) {
		slog.WarnContext(ctx, "request deadline exceeded", "error", err.Error())
		w.Header().Set("Retry-After", "2")
		Render(w, ServiceUnavailable("Server terlalu lama merespons. Coba lagi."))
		return
	}
	e := FromDBErr(err)
	if e.Status >= http.StatusInternalServerError {
		slog.ErrorContext(ctx, "unhandled server error", "error", err.Error())
	}
	Render(w, e)
}

// RenderLookup renders read errors.
func RenderLookup(ctx context.Context, w http.ResponseWriter, err, notFound error, detail string) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, notFound):
		Render(w, NotFound(detail))
	default:
		RenderDBErr(ctx, w, err)
	}
	return true
}

// StatusClientClosedRequest is nginx's 499 status.
const StatusClientClosedRequest = 499

// RenderCanceled logs a client cancel at Info.
func RenderCanceled(ctx context.Context, w http.ResponseWriter, err error) bool {
	if !errors.Is(err, context.Canceled) {
		return false
	}
	slog.InfoContext(ctx, "request canceled by client", "error", err.Error())
	w.WriteHeader(StatusClientClosedRequest)
	return true
}
