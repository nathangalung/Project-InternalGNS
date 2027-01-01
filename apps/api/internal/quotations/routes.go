package quotations

import (
	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/clients"
	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/units"
)

func Routes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	repo := NewRepo(d.Pool, d.Queries)
	h := NewHandler(repo)
	h.live = d.Live

	r.Get("/", h.List)
	r.Post("/", h.Create)
	r.Get("/stats", h.Stats)
	// Operational input never sees selling figures.
	denyOperationalInput := rolegate.Deny(roles.OperationalInput)
	r.With(denyOperationalInput).Get("/export.xlsx", h.Export)
	r.Post("/rfq", h.UploadRFQ)
	r.Get("/{id}", h.Get)
	// Only the owner moves or revises.
	ownerOnly := rolegate.Deny(roles.Operational, roles.OperationalInput)
	r.With(ownerOnly).Patch("/{id}/status", h.ChangeStatus)
	r.Patch("/{id}/contact", h.ChangeContact)
	r.Patch("/{id}/client", h.ChangeClient)
	r.With(ownerOnly).Post("/{id}/send", h.Send)
	r.With(ownerOnly).Post("/{id}/revise", h.Revise)
	r.Get("/{id}/revisions", h.Revisions)

	// Live editing of a draft
	r.Get("/{id}/events", h.Events)
	r.Post("/{id}/locks", h.Lock)
	r.Delete("/{id}/locks/{part}", h.Unlock)
	r.Post("/{id}/lines", h.AddLines)
	r.Put("/{id}/lines/{lineId}", h.UpdateLine)
	r.Patch("/{id}/lines/{lineId}/offer", h.SetLineOffer)
	r.Patch("/{id}/lines/{lineId}/check", h.SetLineCheck)
	r.Patch("/{id}/lines/{lineId}/position", h.MoveLine)
	r.Delete("/{id}/lines/{lineId}", h.DeleteLine)
	r.Put("/{id}/header", h.UpdateHeader)

	r.Get("/{id}/requests", h.ListItemRequests)
	r.Post("/{id}/requests", h.CreateItemRequest)
	r.Put("/{id}/requests/{rid}", h.UpdateItemRequest)
	r.Delete("/{id}/requests/{rid}", h.DeleteItemRequest)

	if d.TemplatesRoot != "" {
		exp := NewExportHandler(
			repo,
			clients.NewRepo(d.Pool, d.Queries),
			units.NewRepo(d.Pool, d.Queries),
			pdfgen.NewRenderer(d.TemplatesRoot),
			d.Pdf,
		)
		r.With(denyOperationalInput).Get("/{id}/pdf", exp.ExportPDF)
	}

	return r
}
