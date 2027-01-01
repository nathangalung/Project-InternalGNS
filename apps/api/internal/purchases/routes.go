package purchases

import (
	"context"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/assetproxy"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
)

// Routes mounts the Pembelian API.
func Routes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	h := newHandler(d)

	r.Get("/", h.List)
	r.Post("/", h.Create)
	r.Get("/needs", h.Needs)
	r.Get("/by-po", h.ListByPO)
	r.Get("/by-po/{poId}", h.ByPO)
	if d.TemplatesRoot != "" {
		h.renderer = pdfgen.NewRenderer(d.TemplatesRoot)
		r.Get("/by-po/{poId}/pdf", h.ExportPDF)
	}
	r.Get("/{id}", h.Get)
	r.Put("/{id}", h.Update)
	r.Patch("/{id}/status", h.ChangeStatus)
	r.Post("/{id}/lines/{lineId}/to-stock", h.MoveToStock)
	r.Get("/{id}/history", h.History)

	receipt := receiptAsset(d, h.repo)
	// A read, yet only writers upload.
	r.With(rolegate.Deny(roles.Finance)).Get("/{id}/receipt/upload-url", assetproxy.Upload(receipt))
	r.Get("/{id}/receipt/download-url", assetproxy.Download(receipt))
	r.Patch("/{id}/receipt", assetproxy.UpdateKey(receipt))
	return r
}

// receiptAsset describes the nota file.
func receiptAsset(d deps.Deps, repo *Repo) assetproxy.Descriptor {
	return assetproxy.Descriptor{
		Storage:       d.Storage,
		Objects:       d.Objects,
		Bucket:        storage.BucketPurchaseReceipts,
		KeyPrefix:     "purchases",
		OwnerNotFound: ErrNotFound,
		NotFoundMsg:   msgNotFound,
		NoAssetMsg:    "Berkas nota belum diunggah.",
		UploadTTL:     15 * time.Minute,
		DownloadTTL:   time.Hour,
		Exists: func(ctx context.Context, id int64) error {
			_, err := repo.Get(ctx, id)
			return err
		},
		CurrentAsset: func(ctx context.Context, id int64) (assetproxy.Asset, error) {
			p, err := repo.Get(ctx, id)
			if err != nil {
				return assetproxy.Asset{}, err
			}
			return assetproxy.Asset{Key: pdfgen.StrDeref(p.ReceiptObjectKey)}, nil
		},
		SetKey: repo.SetReceipt,
	}
}
