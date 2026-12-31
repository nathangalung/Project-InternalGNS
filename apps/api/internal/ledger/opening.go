package ledger

import (
	"context"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

// maxInvoiceNo fits the invoice_no column.
const maxInvoiceNo = 50

// openingErrors trims and checks an old bill.
func openingErrors(in *OpeningInvoiceInput) map[string]string {
	in.InvoiceNo, in.Total = strings.TrimSpace(in.InvoiceNo), strings.TrimSpace(in.Total)
	in.InvoiceDate, in.DueDate = strings.TrimSpace(in.InvoiceDate), trimmed(in.DueDate)
	f := validate.Fields{}
	if in.ClientID <= 0 {
		f.Add("clientId", "Pilih klien.")
	}
	if in.InvoiceNo == "" {
		f.Add("invoiceNo", "Nomor invoice wajib diisi.")
	}
	if utf8.RuneCountInString(in.InvoiceNo) > maxInvoiceNo {
		f.Add("invoiceNo", "Nomor invoice paling banyak 50 karakter.")
	}
	day(f, "invoiceDate", in.InvoiceDate)
	if in.InvoiceDate < "2000-01-01" && f["invoiceDate"] == "" {
		f.Add("invoiceDate", "Tanggal terlalu lama. Cek tahunnya.")
	}
	if in.DueDate != nil {
		day(f, "dueDate", *in.DueDate)
	}
	if !moneyText.MatchString(in.Total) || validate.Positive("Total", in.Total) != "" {
		f.Add("total", "Total tagihan harus angka lebih dari 0 dengan paling banyak 2 desimal.")
	}
	return f.Result()
}

// CreateOpening handles POST /receivables.
func (h *Handler) CreateOpening(w http.ResponseWriter, r *http.Request) {
	var in OpeningInvoiceInput
	if !httpx.DecodeJSON(w, r, &in) || invalid(w, openingErrors(&in)) {
		return
	}
	id, err := h.repo.CreateOpening(r.Context(), in, deps.CurrentUserID(r.Context()))
	if failed(w, r, err) {
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, OpeningInvoiceCreated{ID: id})
}

// DeleteOpening handles DELETE /receivables/{id}.
func (h *Handler) DeleteOpening(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", msgBadID)
	if !ok || failed(w, r, h.repo.DeleteOpening(r.Context(), id)) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// refundInvoice pays a client back.
func (h *Handler) refundInvoice(w http.ResponseWriter, r *http.Request, id int64, ifMatch int32, in InvoicePaymentInput) {
	if isFinanceInput(r) {
		httperr.Render(w, httperr.Forbidden("Uang kembali ke klien dicatat oleh Kepala Keuangan."))
		return
	}
	if failed(w, r, h.repo.RefundInvoice(r.Context(), id, ifMatch, in, deps.CurrentUserID(r.Context()))) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// CreateOpening stores an old bill.
func (r *Repo) CreateOpening(ctx context.Context, in OpeningInvoiceInput, userID int64) (int64, error) {
	var id int64
	err := r.db.QueryRow(ctx, r.store.Get("ledger.opening_create"),
		in.ClientID, in.InvoiceNo, in.InvoiceDate, in.DueDate, in.Total, userID).Scan(&id)
	return id, mapErr(err)
}

// DeleteOpening removes an unpaid old bill.
func (r *Repo) DeleteOpening(ctx context.Context, id int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("ledger.opening_delete"), id)
	return mapErr(err)
}

// RefundInvoice records money returned.
func (r *Repo) RefundInvoice(ctx context.Context, id int64, ifMatch int32, in InvoicePaymentInput, userID int64) error {
	_, err := r.db.Exec(ctx, r.store.Get("ledger.invoice_refund"), id, ifMatch, in.AccountID, in.EntryDate,
		in.Amount, in.PaymentProofKey, in.Note, userID)
	return mapErr(err)
}
