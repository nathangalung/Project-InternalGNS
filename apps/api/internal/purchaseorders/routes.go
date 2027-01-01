package purchaseorders

import (
	"context"
	"path"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/assetproxy"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
)

const (
	uploadURLExpiry   = 15 * time.Minute
	downloadURLExpiry = 1 * time.Hour
)

func Routes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	repo := NewRepo(d.Pool, d.Queries)
	h := NewHandler(repo, d.Objects)

	doc := docAsset(d.Storage, repo)
	r.Get("/", h.List)
	// Operational input edits only purchase data.
	denyOperationalInput := rolegate.Deny(roles.OperationalInput)
	r.With(denyOperationalInput).Get("/export.xlsx", h.Export)
	r.Get("/by-quotation/{quotationId}", h.GetByQuotation)
	r.Get("/{id}", h.Get)
	r.Get("/{id}/items", h.ListItems)
	r.Get("/{id}/history", h.History)
	r.With(denyOperationalInput).Get("/{id}/readiness", h.Readiness)
	r.With(denyOperationalInput).Get("/{id}/upload-url", assetproxy.Upload(doc))
	// The PO file carries harga jual.
	r.With(denyOperationalInput).Get("/{id}/download-url", assetproxy.Download(doc))
	r.With(denyOperationalInput).Patch("/{id}/status", h.ChangeStatus)
	r.With(denyOperationalInput).Patch("/{id}/file", h.UpdateFile)
	r.With(denyOperationalInput).Delete("/{id}/file", h.RemoveFile)
	r.With(denyOperationalInput).Patch("/{id}/details", h.UpdateDetails)
	// Another client of the holding.
	r.With(denyOperationalInput).Patch("/{id}/client", h.ChangeClient)
	// Delivered cancels are the owner's.
	ownerOnly := rolegate.Deny(roles.Operational, roles.OperationalInput, roles.Finance, roles.FinanceInput)
	cancelDoc := cancelAsset(d.Storage, repo)
	r.With(ownerOnly).Get("/{id}/cancel-document/upload-url", assetproxy.Upload(cancelDoc))
	r.With(denyOperationalInput).Get("/{id}/cancel-document/download-url", assetproxy.Download(cancelDoc))
	r.With(ownerOnly).Post("/{id}/cancel-delivered", h.CancelDelivered)
	// Row notes, for the roles running POs.
	r.With(denyOperationalInput).Patch("/{id}/delivery-note", h.UpdateDeliveryNote)
	// The first download of any role issues.
	r.Get("/{id}/delivery-note/number", h.DeliveryNoteNumber)
	r.Get("/{id}/labels.xlsx", h.ExportLabels)
	r.Put("/{id}/items", h.UpdateItems)

	if d.TemplatesRoot != "" {
		dn := NewDeliveryNoteHandler(
			repo,
			clients.NewRepo(d.Pool, d.Queries),
			pdfgen.NewRenderer(d.TemplatesRoot),
		)
		r.Get("/{id}/delivery-note.pdf", dn.ExportPDF)
	}

	return r
}

// PATCH file keeps its handler for metadata.
func docAsset(sc *storage.Client, repo *Repo) assetproxy.Descriptor {
	return assetproxy.Descriptor{
		Storage:       sc,
		Bucket:        storage.BucketPODocs,
		KeyPrefix:     "po",
		NamedFile:     true,
		OwnerNotFound: ErrNotFound,
		NotFoundMsg:   "PO tidak ditemukan. Muat ulang halaman.",
		NoAssetMsg:    "no file attached",
		UploadTTL:     uploadURLExpiry,
		DownloadTTL:   downloadURLExpiry,
		Exists: func(ctx context.Context, id int64) error {
			_, err := repo.GetByID(ctx, id)
			return err
		},
		CurrentAsset: func(ctx context.Context, id int64) (assetproxy.Asset, error) {
			po, err := repo.GetByID(ctx, id)
			if err != nil {
				return assetproxy.Asset{}, err
			}
			var key string
			if po.FileObjectKey != nil {
				key = *po.FileObjectKey
			}
			return assetproxy.Asset{
				Key:      key,
				FileName: po.FileName,
			}, nil
		},
	}
}

// cancelAsset serves the berita acara.
func cancelAsset(sc *storage.Client, repo *Repo) assetproxy.Descriptor {
	d := docAsset(sc, repo)
	d.KeySub = cancelFolder
	d.CurrentAsset = func(ctx context.Context, id int64) (assetproxy.Asset, error) {
		po, err := repo.GetByID(ctx, id)
		if err != nil || po.CancelDocKey == nil {
			return assetproxy.Asset{}, err
		}
		name := "cancellation-report" + path.Ext(*po.CancelDocKey)
		return assetproxy.Asset{Key: *po.CancelDocKey, FileName: &name}, nil
	}
	return d
}
