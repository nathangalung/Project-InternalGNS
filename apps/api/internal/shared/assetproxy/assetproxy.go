// Package assetproxy shares presigned asset handlers.
package assetproxy

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
)

// Asset is an object key and name.
type Asset struct {
	Key      string
	FileName *string
}

// PresignUpload is a presigned PUT, fields alphabetical.
type PresignUpload struct {
	ExpiresAt int64  `json:"expiresAt"`
	ObjectKey string `json:"objectKey"`
	UploadURL string `json:"uploadUrl"`
}

// PresignDownload is a presigned GET.
type PresignDownload struct {
	DownloadURL string `json:"downloadUrl"`
	ExpiresAt   int64  `json:"expiresAt"`
}

// KeyRequest attaches an upload.
type KeyRequest struct {
	ObjectKey string `json:"objectKey"`
}

// PresignFileDownload adds the name, null if unknown.
type PresignFileDownload struct {
	PresignDownload
	FileName *string `json:"fileName"`
}

// Descriptor configures a route set.
type Descriptor struct {
	Storage *storage.Client
	// Objects confirms uploads exist, nil without storage.
	Objects   deps.ObjectStore
	Bucket    string
	KeyPrefix string
	// KeySub gives each asset its folder.
	KeySub string
	// NamedFile adds fileName to downloads.
	NamedFile   bool
	NotFoundMsg string
	// OwnerNotFound marks a missing owner.
	OwnerNotFound error
	NoAssetMsg    string
	UploadTTL     time.Duration
	DownloadTTL   time.Duration

	// Exists returns OwnerNotFound when missing.
	Exists func(ctx context.Context, id int64) error
	// CurrentAsset returns the attachment, maybe empty.
	CurrentAsset func(ctx context.Context, id int64) (Asset, error)
	// SetKey persists the key on the owner.
	SetKey func(ctx context.Context, id int64, key string, actor int64) error
}

// folder is a record's folder.
func (d Descriptor) folder(id int64) string {
	return storage.OwnerFolder(d.KeyPrefix, id, d.KeySub)
}

// Upload presigns a new PUT.
func Upload(d Descriptor) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if d.Storage == nil {
			httperr.Render(w, httperr.ServiceUnavailable("Penyimpanan berkas sedang tidak tersedia. Coba lagi nanti."))
			return
		}
		id, ok := httpx.PathID(w, r, "id", "invalid id")
		if !ok {
			return
		}
		if err := d.Exists(r.Context(), id); err != nil {
			renderOwnerErr(r.Context(), w, err, d)
			return
		}
		fileName := strings.TrimSpace(r.URL.Query().Get("fileName"))
		if fileName == "" {
			httperr.Render(w, httperr.Unprocessable(map[string]string{"fileName": "Nama berkas wajib diisi."}))
			return
		}
		if err := storage.ValidateAssetFileName(d.Bucket, fileName); err != nil {
			httperr.Render(w, httperr.Unprocessable(map[string]string{"fileName": "unsupported file type"}))
			return
		}
		objectKey := storage.BuildFolderKey(d.folder(id), fileName)
		httpx.WriteJSON(w, http.StatusOK, PresignUpload{
			ExpiresAt: time.Now().UTC().Add(d.UploadTTL).Unix(),
			ObjectKey: objectKey,
			UploadURL: d.Storage.PresignPut(r.Context(), d.Bucket, objectKey, d.UploadTTL),
		})
	}
}

// Download presigns the attached GET.
func Download(d Descriptor) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if d.Storage == nil {
			httperr.Render(w, httperr.ServiceUnavailable("Penyimpanan berkas sedang tidak tersedia. Coba lagi nanti."))
			return
		}
		id, ok := httpx.PathID(w, r, "id", "invalid id")
		if !ok {
			return
		}
		asset, err := d.CurrentAsset(r.Context(), id)
		if err != nil {
			renderOwnerErr(r.Context(), w, err, d)
			return
		}
		if asset.Key == "" {
			httperr.Render(w, httperr.NotFound(d.NoAssetMsg))
			return
		}
		out := PresignDownload{
			DownloadURL: d.Storage.PresignGet(r.Context(), d.Bucket, asset.Key, d.DownloadTTL),
			ExpiresAt:   time.Now().UTC().Add(d.DownloadTTL).Unix(),
		}
		if d.NamedFile {
			httpx.WriteJSON(w, http.StatusOK, PresignFileDownload{PresignDownload: out, FileName: asset.FileName})
			return
		}
		httpx.WriteJSON(w, http.StatusOK, out)
	}
}

// UpdateKey persists uploaded keys.
func UpdateKey(d Descriptor) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := httpx.PathID(w, r, "id", "invalid id")
		if !ok {
			return
		}
		var req KeyRequest
		if !httpx.DecodeJSON(w, r, &req) {
			return
		}
		objectKey := strings.TrimSpace(req.ObjectKey)
		if objectKey == "" {
			httperr.Render(w, httperr.Unprocessable(map[string]string{"objectKey": "Pilih berkas lalu unggah lagi."}))
			return
		}
		// Owner first: a missing record is 404.
		if err := d.Exists(r.Context(), id); err != nil {
			renderOwnerErr(r.Context(), w, err, d)
			return
		}
		// Client key must address this record's folder.
		if err := storage.ValidateFolderKey(d.Bucket, d.folder(id), objectKey); err != nil {
			httperr.Render(w, httperr.Unprocessable(map[string]string{
				"objectKey": "Berkas tidak dikenali. Unggah ulang berkasnya lalu simpan kembali.",
			}))
			return
		}
		if !d.uploaded(w, r, objectKey) {
			return
		}
		actor := deps.CurrentUserID(r.Context())
		if err := d.SetKey(r.Context(), id, objectKey, actor); err != nil {
			renderOwnerErr(r.Context(), w, err, d)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// uploaded confirms the object actually exists.
func (d Descriptor) uploaded(w http.ResponseWriter, r *http.Request, key string) bool {
	if d.Objects == nil {
		httperr.Render(w, httperr.ServiceUnavailable("Penyimpanan berkas sedang tidak tersedia. Coba lagi nanti."))
		return false
	}
	ok, err := d.Objects.ObjectExists(r.Context(), d.Bucket, key)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, fmt.Errorf("asset stat: %w", err))
		return false
	}
	if !ok {
		httperr.Render(w, httperr.Unprocessable(map[string]string{
			"objectKey": "Berkas belum terunggah. Unggah ulang berkasnya lalu simpan kembali.",
		}))
		return false
	}
	return true
}

func renderOwnerErr(ctx context.Context, w http.ResponseWriter, err error, d Descriptor) {
	if errors.Is(err, d.OwnerNotFound) {
		httperr.Render(w, httperr.NotFound(d.NotFoundMsg))
		return
	}
	httperr.RenderDBErr(ctx, w, err)
}
