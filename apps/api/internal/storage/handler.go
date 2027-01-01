package storage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"path"
	"slices"
	"strconv"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
)

// maxUploadBytes caps an upload.
const maxUploadBytes = 25 << 20 // 25 MB

// objectStore lets refusal rules test without MinIO.
type objectStore interface {
	PutObject(ctx context.Context, bucket, objectKey string, r io.Reader, size int64, contentType string) error
	GetObject(ctx context.Context, bucket, objectKey string) (io.ReadCloser, string, int64, error)
	ObjectExists(ctx context.Context, bucket, objectKey string) (bool, error)
}

// Handler proxies bytes so MinIO stays internal.
type Handler struct {
	store objectStore
}

func NewHandler(c *Client) *Handler {
	if c == nil {
		return &Handler{}
	}
	return &Handler{store: c}
}

func allowedBucket(b string) bool {
	return slices.Contains(AllBuckets, b)
}

// safeKey rejects empty, absolute or traversal keys.
func safeKey(k string) bool {
	if k == "" || strings.HasPrefix(k, "/") {
		return false
	}
	for seg := range strings.SplitSeq(k, "/") {
		if seg == "." || seg == ".." {
			return false
		}
	}
	return true
}

// Put streams bodies into MinIO.
func (h *Handler) Put(w http.ResponseWriter, r *http.Request) {
	bucket := r.URL.Query().Get("bucket")
	key := r.URL.Query().Get("key")
	if !allowedBucket(bucket) || !safeKey(key) {
		httperr.Render(w, httperr.BadRequest("invalid bucket or key"))
		return
	}
	// Enforce the per-bucket extension allowlist.
	if err := ValidateAssetFileName(bucket, key); err != nil {
		httperr.Render(w, httperr.BadRequest("Jenis berkas ini tidak didukung."))
		return
	}
	if h.store == nil {
		httperr.Render(w, httperr.ServiceUnavailable("Penyimpanan berkas sedang tidak tersedia. Coba lagi nanti."))
		return
	}
	limit := MaxBytes(bucket) // per-bucket policy cap (bucket already validated)
	if limit <= 0 {
		limit = maxUploadBytes
	}
	// Unknown length would buffer 512 MiB parts.
	if r.ContentLength < 0 {
		httperr.Render(w, httperr.Error{
			Type: "about:blank", Title: "Length Required", Status: http.StatusLengthRequired,
			Detail: "Ukuran berkas tidak diketahui. Unggah ulang berkasnya.",
		})
		return
	}
	// Over-cap declared length is refused before reading.
	if r.ContentLength > limit {
		renderTooLarge(w, limit)
		return
	}
	// PUT only creates, never replaces an object.
	exists, err := h.store.ObjectExists(r.Context(), bucket, key)
	if err != nil {
		renderStoreErr(r.Context(), w, "stat", bucket, key, err, "upload failed")
		return
	}
	if exists {
		httperr.Render(w, httperr.Conflict("Berkas ini sudah ada. Unggah lagi berkasnya."))
		return
	}
	// net/http stops the body at declared length.
	if err := h.store.PutObject(r.Context(), bucket, key, r.Body, r.ContentLength, r.Header.Get("Content-Type")); err != nil {
		renderStoreErr(r.Context(), w, "put", bucket, key, err, "upload failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Get streams an object back.
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	bucket := r.URL.Query().Get("bucket")
	key := r.URL.Query().Get("key")
	if !allowedBucket(bucket) || !safeKey(key) {
		httperr.Render(w, httperr.BadRequest("invalid bucket or key"))
		return
	}
	if h.store == nil {
		httperr.Render(w, httperr.ServiceUnavailable("Penyimpanan berkas sedang tidak tersedia. Coba lagi nanti."))
		return
	}
	rc, _, size, err := h.store.GetObject(r.Context(), bucket, key)
	if errors.Is(err, ErrObjectNotFound) {
		httperr.Render(w, httperr.NotFound("Berkas tidak ditemukan."))
		return
	}
	if err != nil {
		renderStoreErr(r.Context(), w, "get", bucket, key, err, "download failed")
		return
	}
	defer rc.Close()
	// Type from extension, forced download, never HTML.
	ct := mime.TypeByExtension(strings.ToLower(path.Ext(key)))
	if ct == "" {
		ct = "application/octet-stream"
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", path.Base(key)))
	if size > 0 {
		w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	}
	w.Header().Set("Cache-Control", "private, max-age=300")
	_, _ = io.Copy(w, rc)
}

// Refuses an oversize file.
func renderTooLarge(w http.ResponseWriter, limit int64) {
	httperr.Render(w, httperr.PayloadTooLarge(
		fmt.Sprintf("Ukuran berkas melebihi batas %d MB. Pilih berkas yang lebih kecil.", limit>>20)))
}

// renderStoreErr logs the cause, body stays generic.
func renderStoreErr(ctx context.Context, w http.ResponseWriter, op, bucket, key string, err error, detail string) {
	if httperr.RenderCanceled(ctx, w, err) {
		return
	}
	slog.ErrorContext(ctx, "object store failed",
		"op", op, "bucket", bucket, "key", key,
		"error", fmt.Errorf("storage: %s %s/%s: %w", op, bucket, key, err).Error())
	httperr.Render(w, httperr.BadGateway(detail))
}
