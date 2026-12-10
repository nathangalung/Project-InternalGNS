package invoices

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nathangalung/internalgns/apps/api/internal/pdfgen"
	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/paginate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/sheet"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
)

type Handler struct {
	repo *Repo
	// proofs is nil without storage.
	proofs ProofStore
}

func NewHandler(repo *Repo, proofs ProofStore) *Handler {
	return &Handler{repo: repo, proofs: proofs}
}

// parseListFilter reads unpaged list filters.
func parseListFilter(r *http.Request) ListFilter {
	q := r.URL.Query()
	f := ListFilter{
		Q:       strings.TrimSpace(q.Get("q")),
		SortBy:  q.Get("sortBy"),
		SortDir: q.Get("sortDir"),
	}
	if s := strings.TrimSpace(q.Get("status")); s != "" {
		for _, raw := range strings.Split(s, ",") {
			if v := strings.TrimSpace(raw); v != "" {
				f.Statuses = append(f.Statuses, v)
			}
		}
	}
	if s := strings.TrimSpace(q.Get("effectiveStatus")); s != "" {
		for _, raw := range strings.Split(s, ",") {
			if v := strings.TrimSpace(raw); v != "" {
				f.EffectiveStatuses = append(f.EffectiveStatuses, v)
			}
		}
	}
	f.DateFrom = httpx.ParseDateParam(q.Get("dateFrom"))
	f.DateTo = httpx.ParseDateParam(q.Get("dateTo"))
	f.DueFrom = httpx.ParseDateParam(q.Get("dueFrom"))
	f.DueTo = httpx.ParseDateParam(q.Get("dueTo"))
	if s := strings.TrimSpace(q.Get("minTotal")); s != "" {
		f.MinTotal = &s
	}
	if s := strings.TrimSpace(q.Get("maxTotal")); s != "" {
		f.MaxTotal = &s
	}
	f.AwaitingReplacement = q.Get("awaitingReplacement") == "true"
	f.CoretaxExported = q.Get("coretaxExported") == "true"
	return f
}

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	f := parseListFilter(r)
	f.Limit, f.Offset = paginate.Parse(r)

	res, err := h.repo.List(r.Context(), f)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	w.Header().Set("X-Total-Count", strconv.FormatInt(res.Total, 10))
	httpx.WriteJSON(w, http.StatusOK, res.Rows)
}

// Export writes the filtered list as XLSX.
func (h *Handler) Export(w http.ResponseWriter, r *http.Request) {
	f := parseListFilter(r)
	f.Limit, f.Offset = listq.Unbounded, 0

	res, err := h.repo.List(r.Context(), f)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WarnIfTruncated(r.Context(), "invoices.export", res.Total, len(res.Rows))
	ids := make([]int64, 0, len(res.Rows))
	for _, inv := range res.Rows {
		ids = append(ids, inv.ID)
	}
	contacts, err := h.repo.ReminderContacts(r.Context(), ids)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	now := time.Now()
	headers := []string{
		"No. Invoice", "No. Quotation", "Tanggal", "Jatuh Tempo", "Klien", "Status", "Total",
		"Hari Terlambat", "Penerima", "Email Penerima", "Telepon Penerima", "Email Klien",
	}
	rows := make([][]string, 0, len(res.Rows))
	for _, inv := range res.Rows {
		due := ""
		if inv.DueDate != nil {
			due = inv.DueDate.In(tz.Jakarta()).Format("2006-01-02")
		}
		total := ""
		if inv.Total != nil {
			total = *inv.Total
		}
		rows = append(rows, []string{
			inv.InvoiceNo,
			inv.QuotationNo,
			inv.InvoiceDate.In(tz.Jakarta()).Format("2006-01-02"),
			due,
			inv.CompanyName,
			// Terlambat is derived, as in the list.
			StatusLabel(inv.EffectiveStatus),
			total,
			daysPastDue(inv, now),
			pdfgen.StrDeref(contacts[inv.ID].ContactName),
			pdfgen.StrDeref(contacts[inv.ID].ContactEmail),
			pdfgen.StrDeref(contacts[inv.ID].ContactPhone),
			pdfgen.StrDeref(contacts[inv.ID].CompanyEmail),
		})
	}
	data, err := sheet.Write("Invoice", headers, rows, 6)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteXLSX(w, "invoice-export", data)
}

func (h *Handler) Summary(w http.ResponseWriter, r *http.Request) {
	s, err := h.repo.Summary(r.Context())
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, s)
}

func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	inv, err := h.repo.GetDetail(r.Context(), id)
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("invoice not found"))
		return
	}
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	inv.redact(deps.CurrentUserRole(r.Context()))
	httpx.WriteJSON(w, http.StatusOK, inv)
}

func (h *Handler) GetByQuotation(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "quotationId", "invalid quotation id")
	if !ok {
		return
	}
	inv, err := h.repo.GetDetailByQuotation(r.Context(), id)
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("invoice not found"))
		return
	}
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	inv.redact(deps.CurrentUserRole(r.Context()))
	httpx.WriteJSON(w, http.StatusOK, inv)
}

func (h *Handler) ListItems(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	items, err := h.repo.ListItems(r.Context(), id)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	for i := range items {
		items[i].redact(deps.CurrentUserRole(r.Context()))
	}
	httpx.WriteJSON(w, http.StatusOK, items)
}

func (h *Handler) ChangeStatus(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	var req ChangeStatusRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if !isValidStatus(req.Status) {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"status": "Status invoice tidak dikenal."}))
		return
	}
	if !canMove(deps.CurrentUserRole(r.Context()), req.Status) {
		rolegate.Refused(w)
		return
	}
	if msg := proofRequired(deps.CurrentUserRole(r.Context()), req); msg != "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"paymentProofKey": msg}))
		return
	}
	if msg := proofKeyProblem(id, req); msg != "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"paymentProofKey": msg}))
		return
	}
	if !h.proofUploaded(w, r, req) {
		return
	}
	actor := deps.CurrentUserID(r.Context())
	if err := h.repo.ChangeStatus(r.Context(), id, req, actor); err != nil {
		if errors.Is(err, ErrNotFound) {
			httperr.Render(w, httperr.NotFound("invoice not found"))
			return
		}
		if errors.Is(err, ErrOverdueDerived) {
			httperr.Render(w, httperr.UnprocessableDetail(
				"Status Terlambat ditentukan otomatis dari tanggal jatuh tempo.", nil))
			return
		}
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Replace issues a Pengganti invoice.
func (h *Handler) Replace(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	actor := deps.CurrentUserID(r.Context())
	det, err := h.repo.Replace(r.Context(), id, actor)
	// The PO gate, as at delivery.
	if gate := (*GateError)(nil); errors.As(err, &gate) {
		p := purchaseorders.NewIncompleteProblem(gate.Issues)
		httperr.RenderAs(w, p.Status, p)
		return
	}
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("invoice not found"))
		return
	}
	if err != nil {
		// P0012 not cancelled is 422, P0013 409.
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, det)
}

func (h *Handler) UpdateDates(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	var req UpdateDatesRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	ifMatch, err := httpx.ParseIfMatch(r.Header.Get("If-Match"))
	if err != nil {
		httperr.Render(w, httperr.BadRequest("invalid If-Match header"))
		return
	}
	if ifMatch == nil {
		httperr.Render(w, httperr.BadRequest("If-Match header required"))
		return
	}
	actor := deps.CurrentUserID(r.Context())
	newVersion, err := h.repo.UpdateDates(r.Context(), id, req, actor, ifMatch)
	if err != nil {
		switch {
		case errors.Is(err, ErrNotFound):
			httperr.Render(w, httperr.NotFound("invoice not found"))
		case errors.Is(err, ErrDatesLocked):
			httperr.Render(w, httperr.UnprocessableDetail(
				"Invoice yang sudah dibayar atau dibatalkan tidak dapat diubah tanggalnya.", nil))
		case errors.Is(err, ErrDueBeforeInvoice):
			httperr.Render(w, httperr.Unprocessable(map[string]string{
				"dueDate": "Tanggal jatuh tempo tidak boleh sebelum tanggal invoice.",
			}))
		case errors.Is(err, ErrVersionMismatch):
			// 409 per the optimistic-lock contract, not 412.
			httperr.Render(w, httperr.VersionConflict())
		default:
			httperr.RenderDBErrCtx(r.Context(), w, err)
		}
		return
	}
	httpx.WriteJSON(w, http.StatusOK, DatesUpdatedResponse{RowVersion: newVersion})
}

// proofRequired makes finance input attach proof.
func proofRequired(role string, req ChangeStatusRequest) string {
	if req.Status != StatusPaid || role != roles.FinanceInput {
		return ""
	}
	if req.PaymentProofKey == nil || strings.TrimSpace(*req.PaymentProofKey) == "" {
		return "Lampirkan bukti pembayaran untuk menandai invoice Dibayar."
	}
	return ""
}

// proofKeyProblem vets a key under this invoice.
func proofKeyProblem(id int64, req ChangeStatusRequest) string {
	if req.PaymentProofKey == nil || strings.TrimSpace(*req.PaymentProofKey) == "" {
		return ""
	}
	if req.Status != StatusPaid {
		return "Bukti pembayaran hanya dapat dilampirkan saat invoice ditandai Dibayar."
	}
	key := strings.TrimSpace(*req.PaymentProofKey)
	if err := storage.ValidateFolderKey(storage.BucketInvoiceAttachments, proofFolder(id), key); err != nil {
		return "Berkas bukti pembayaran tidak dikenali. Unggah ulang berkasnya lalu simpan kembali."
	}
	return ""
}

func isValidStatus(s Status) bool {
	_, ok := statusLabels[s]
	return ok
}

// proofUploaded refuses a key with no upload.
func (h *Handler) proofUploaded(w http.ResponseWriter, r *http.Request, req ChangeStatusRequest) bool {
	if req.PaymentProofKey == nil || strings.TrimSpace(*req.PaymentProofKey) == "" {
		return true
	}
	if h.proofs == nil {
		httperr.Render(w, httperr.ServiceUnavailable("Berkas belum bisa disimpan saat ini. Hubungi administrator."))
		return false
	}
	key := strings.TrimSpace(*req.PaymentProofKey)
	ok, err := h.proofs.ObjectExists(r.Context(), storage.BucketInvoiceAttachments, key)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, fmt.Errorf("invoice payment proof stat: %w", err))
		return false
	}
	if !ok {
		httperr.Render(w, httperr.Unprocessable(map[string]string{
			"paymentProofKey": "Berkas bukti pembayaran belum terunggah. Unggah ulang berkasnya lalu simpan kembali.",
		}))
		return false
	}
	return true
}
