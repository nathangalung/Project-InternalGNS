package ledger

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/paginate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/sheet"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
)

const (
	msgBadID            = "invalid id"
	msgInvoiceNotFound  = "Invoice tidak ditemukan. Muat ulang halaman."
	msgPurchaseNotFound = "Pembelian tidak ditemukan. Muat ulang halaman."
)

type Handler struct {
	repo   *Repo
	proofs deps.ObjectStore
}

// failed renders a write error.
func failed(w http.ResponseWriter, r *http.Request, err error) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, ErrVersionMismatch):
		httperr.Render(w, httperr.VersionConflict())
	default:
		httperr.RenderDBErr(r.Context(), w, err)
	}
	return true
}

// Accounts handles GET /bank-accounts.
func (h *Handler) Accounts(w http.ResponseWriter, r *http.Request) {
	h.writeAccounts(w, r, http.StatusOK)
}

// isFinanceInput reads the caller's role.
func isFinanceInput(r *http.Request) bool {
	return deps.CurrentUserRole(r.Context()) == roles.FinanceInput
}

// writeAccounts hides balances from finance input.
func (h *Handler) writeAccounts(w http.ResponseWriter, r *http.Request, status int) {
	out, err := h.repo.Accounts(r.Context())
	if failed(w, r, err) {
		return
	}
	if isFinanceInput(r) {
		for i := range out {
			out[i].Balance, out[i].OpeningBalance = nil, nil
		}
	}
	httpx.WriteJSON(w, status, out)
}

// CreateAccount handles POST /bank-accounts.
func (h *Handler) CreateAccount(w http.ResponseWriter, r *http.Request) {
	var in AccountInput
	if !httpx.DecodeJSON(w, r, &in) || invalid(w, accountErrors(&in)) {
		return
	}
	if failed(w, r, h.repo.SaveAccount(r.Context(), nil, 0, in, deps.CurrentUserID(r.Context()))) {
		return
	}
	h.writeAccounts(w, r, http.StatusCreated)
}

// UpdateAccount handles PUT /bank-accounts/{id}.
func (h *Handler) UpdateAccount(w http.ResponseWriter, r *http.Request) {
	id, ifMatch, ok := versioned(w, r)
	if !ok {
		return
	}
	var in AccountInput
	if !httpx.DecodeJSON(w, r, &in) || invalid(w, accountErrors(&in)) {
		return
	}
	if failed(w, r, h.repo.SaveAccount(r.Context(), &id, ifMatch, in, deps.CurrentUserID(r.Context()))) {
		return
	}
	h.writeAccounts(w, r, http.StatusOK)
}

// invalid renders field errors.
func invalid(w http.ResponseWriter, fields map[string]string) bool {
	if fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
	}
	return fields != nil
}

// versioned reads the id and If-Match.
func versioned(w http.ResponseWriter, r *http.Request) (int64, int32, bool) {
	id, ok := httpx.PathID(w, r, "id", msgBadID)
	if !ok {
		return 0, 0, false
	}
	ifMatch, ok := httpx.RequireIfMatch(w, r)
	return id, ifMatch, ok
}

// billFilter reads the shared list params.
func billFilter(r *http.Request) BillFilter {
	q := r.URL.Query()
	f := BillFilter{
		Q:       strings.TrimSpace(q.Get("q")),
		States:  httpx.ListParam(q, "state"),
		Late:    q.Get("late") == "1",
		SortBy:  q.Get("sortBy"),
		SortDir: q.Get("sortDir"),
	}
	f.Limit, f.Offset = paginate.Parse(r)
	return f
}

// Receivables handles GET /receivables.
func (h *Handler) Receivables(w http.ResponseWriter, r *http.Request) {
	rows, total, err := h.repo.Receivables(r.Context(), billFilter(r))
	if failed(w, r, err) {
		return
	}
	httpx.WriteList(w, total, rows)
}

// Payables handles GET /payables.
func (h *Handler) Payables(w http.ResponseWriter, r *http.Request) {
	rows, total, err := h.repo.Payables(r.Context(), billFilter(r))
	if failed(w, r, err) {
		return
	}
	httpx.WriteList(w, total, rows)
}

// Aging handles GET /summary of a side.
func (h *Handler) Aging(read func(context.Context) (Aging, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		out, err := read(r.Context())
		if failed(w, r, err) {
			return
		}
		httpx.WriteJSON(w, http.StatusOK, out)
	}
}

// Payments handles GET /{id}/payments of a side.
func (h *Handler) Payments(read func(context.Context, int64) ([]Payment, error), notFound string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := httpx.PathID(w, r, "id", msgBadID)
		if !ok {
			return
		}
		out, err := read(r.Context(), id)
		if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, notFound) {
			return
		}
		httpx.WriteJSON(w, http.StatusOK, out)
	}
}

// PayInvoice handles POST /receivables/{id}/payments.
func (h *Handler) PayInvoice(w http.ResponseWriter, r *http.Request) {
	id, ifMatch, ok := versioned(w, r)
	if !ok {
		return
	}
	var in InvoicePaymentInput
	if !httpx.DecodeJSON(w, r, &in) || invalid(w, invoicePaymentErrors(&in)) {
		return
	}
	if !invoices.CheckProof(w, r, h.proofs, id, in.PaymentProofKey) {
		return
	}
	if in.Direction == directionOut {
		h.refundInvoice(w, r, id, ifMatch, in)
		return
	}
	if failed(w, r, h.repo.PayInvoice(r.Context(), id, ifMatch, in, deps.CurrentUserID(r.Context()))) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// SetWithholdingSlip handles PUT /receivables/{id}/payments/{paymentId}/withholding-slip.
func (h *Handler) SetWithholdingSlip(w http.ResponseWriter, r *http.Request) {
	id, ifMatch, ok := versioned(w, r)
	if !ok {
		return
	}
	payment, ok := httpx.PathID(w, r, "paymentId", msgBadID)
	if !ok {
		return
	}
	var in WithholdingSlipInput
	if !httpx.DecodeJSON(w, r, &in) || invalid(w, withholdingSlipErrors(&in)) {
		return
	}
	if failed(w, r, h.repo.SetWithholdingSlip(r.Context(), id, payment, ifMatch, in.PphDocNo, deps.CurrentUserID(r.Context()))) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// PayPurchase handles POST /payables/{id}/payments.
func (h *Handler) PayPurchase(w http.ResponseWriter, r *http.Request) {
	id, ifMatch, ok := versioned(w, r)
	if !ok {
		return
	}
	var in PurchasePaymentInput
	if !httpx.DecodeJSON(w, r, &in) || invalid(w, purchasePaymentErrors(&in)) {
		return
	}
	if failed(w, r, h.repo.PayPurchase(r.Context(), id, ifMatch, in, deps.CurrentUserID(r.Context()))) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// SetPurchaseTax handles PUT /payables/{id}/tax.
func (h *Handler) SetPurchaseTax(w http.ResponseWriter, r *http.Request) {
	id, ifMatch, ok := versioned(w, r)
	if !ok {
		return
	}
	var in PurchaseTaxInput
	if !httpx.DecodeJSON(w, r, &in) || invalid(w, taxErrors(&in)) {
		return
	}
	if failed(w, r, h.repo.SetPurchaseTax(r.Context(), id, ifMatch, in, deps.CurrentUserID(r.Context()))) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// PurchaseReturns handles GET /payables/{id}/returns.
func (h *Handler) PurchaseReturns(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", msgBadID)
	if !ok {
		return
	}
	out, err := h.repo.PurchaseReturns(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, msgPurchaseNotFound) {
		return
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

// SetReturnNote handles PUT /payables/{id}/returns/{poId}/note.
func (h *Handler) SetReturnNote(w http.ResponseWriter, r *http.Request) {
	id, ifMatch, ok := versioned(w, r)
	if !ok {
		return
	}
	poID, ok := httpx.PathID(w, r, "poId", msgBadID)
	if !ok {
		return
	}
	var in ReturnNoteInput
	if !httpx.DecodeJSON(w, r, &in) || invalid(w, returnNoteErrors(&in)) {
		return
	}
	if failed(w, r, h.repo.SetReturnNote(r.Context(), id, poID, ifMatch, in, deps.CurrentUserID(r.Context()))) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// period defaults to this month.
func period(q url.Values, now time.Time) Period {
	first := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	p := Period{From: first, To: first.AddDate(0, 1, -1)}
	if d := httpx.ParseDateParam(q.Get("dateFrom")); d != nil {
		p.From = *d
	}
	if d := httpx.ParseDateParam(q.Get("dateTo")); d != nil {
		p.To = *d
	}
	return p
}

// TaxRecap handles GET /tax-recap.
func (h *Handler) TaxRecap(w http.ResponseWriter, r *http.Request) {
	out, err := h.repo.TaxRecap(r.Context(), period(r.URL.Query(), tz.Now()))
	if failed(w, r, err) {
		return
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

// taxLabels name the export rows.
var taxLabels = map[TaxKind]string{
	TaxKindOutput: "PPN Keluaran", TaxKindInput: "PPN Masukan",
	TaxKindInputReturn: "Retur PPN Masukan", TaxKindWithheld: "PPh Dipotong Klien",
}

// ExportTax handles GET /tax-recap/export.xlsx.
func (h *Handler) ExportTax(w http.ResponseWriter, r *http.Request) {
	p := period(r.URL.Query(), tz.Now())
	out, err := h.repo.TaxRecap(r.Context(), p)
	if failed(w, r, err) {
		return
	}
	headers := []string{
		"Jenis", "Tanggal", "No. Dokumen", "No. Dokumen Pajak", "Klien atau Vendor", "NPWP",
		"Nilai Sebelum PPN", "Pajak",
	}
	rows := make([][]string, 0, len(out.Documents))
	for _, d := range out.Documents {
		rows = append(rows, []string{
			taxLabels[d.Kind], d.Date, d.DocumentNo, text(d.TaxDocumentNo), d.Party, text(d.Npwp), d.Base, d.Amount,
		})
	}
	workbook, err := sheet.Write("Rekap Pajak", headers, rows, 6, 7)
	if failed(w, r, err) {
		return
	}
	httpx.WriteXLSX(w, fmt.Sprintf("tax-recap-%s-%s", p.From.Format(time.DateOnly), p.To.Format(time.DateOnly)), workbook)
}

// text derefs an optional cell.
func text(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
