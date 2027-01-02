package ledger

import (
	"github.com/go-chi/chi/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
)

// newHandler wires the slice.
func newHandler(d deps.Deps) *Handler {
	return &Handler{repo: NewRepo(d.Pool, d.Queries), proofs: d.Objects}
}

// AccountRoutes mounts Kas & Bank accounts.
func AccountRoutes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	h := newHandler(d)
	headOnly := rolegate.Deny(roles.FinanceInput)
	r.Get("/", h.Accounts)
	r.With(headOnly).Post("/", h.CreateAccount)
	r.With(headOnly).Put("/{id}", h.UpdateAccount)
	return r
}

// ReceivableRoutes mounts Piutang.
func ReceivableRoutes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	h := newHandler(d)
	r.Get("/", h.Receivables)
	r.Post("/", h.CreateOpeningInvoice)
	r.With(rolegate.Deny(roles.FinanceInput)).Delete("/{id}", h.DeleteOpeningInvoice)
	r.Get("/summary", h.Aging(h.repo.ReceivableAging))
	r.Get("/{id}/payments", h.Payments(h.repo.InvoicePayments, msgInvoiceNotFound))
	r.Post("/{id}/payments", h.PayInvoice)
	r.Put("/{id}/payments/{paymentId}/withholding-slip", h.SetWithholdingSlip)
	return r
}

// PayableRoutes mounts Hutang.
func PayableRoutes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	h := newHandler(d)
	r.Get("/", h.Payables)
	r.Get("/summary", h.Aging(h.repo.PayableAging))
	r.Get("/{id}/payments", h.Payments(h.repo.PurchasePayments, msgPurchaseNotFound))
	r.Post("/{id}/payments", h.PayPurchase)
	r.Put("/{id}/tax", h.SetPurchaseTax)
	r.Get("/{id}/returns", h.PurchaseReturns)
	r.Put("/{id}/returns/{poId}/note", h.SetReturnNote)
	return r
}

// TaxRoutes mounts Rekap Pajak.
func TaxRoutes(d deps.Deps) chi.Router {
	r := chi.NewRouter()
	h := newHandler(d)
	r.Get("/", h.TaxRecap)
	r.Get("/export.xlsx", h.ExportTax)
	return r
}
