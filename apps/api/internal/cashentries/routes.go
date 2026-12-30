package cashentries

import (
	"context"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/assetproxy"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
)

// Routes mounts Kas Lain for finance roles.
func Routes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	h := NewHandler(NewRepo(d.Pool, d.Queries))
	headOnly := rolegate.Deny(roles.FinanceInput)

	r.Get("/", h.List)
	r.Post("/", h.Create)
	r.Get("/summary", h.Summary)
	r.Get("/categories", h.Categories)
	r.With(headOnly).Get("/export.xlsx", h.Export)
	r.With(headOnly).Get("/deleted", h.Deleted)
	r.Put("/{id}", h.Update)
	r.With(headOnly).Delete("/{id}", h.Delete)
	r.With(headOnly).Get("/{id}/history", h.History)
	// Finance input reads its own proofs.
	r.Get("/{id}/proof/download-url", assetproxy.Download(assetproxy.Descriptor{
		Storage:       d.Storage,
		Bucket:        storage.BucketInvoiceAttachments,
		OwnerNotFound: ErrNotFound,
		NotFoundMsg:   msgNotFound,
		NoAssetMsg:    "Pembayaran ini tidak punya bukti.",
		DownloadTTL:   time.Hour,
		CurrentAsset: func(ctx context.Context, id int64) (assetproxy.Asset, error) {
			key, err := h.repo.ProofKey(ctx, id)
			return assetproxy.Asset{Key: key}, err
		},
	}))
	return r
}
