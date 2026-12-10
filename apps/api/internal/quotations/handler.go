package quotations

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/listq"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/live"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/paginate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/sheet"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/tz"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

type Handler struct {
	repo *Repo
	// live feeds the editor stream
	live *live.Hub
}

func NewHandler(repo *Repo) *Handler {
	return &Handler{repo: repo}
}

// parseListFilter reads unpaged list filters.
func parseListFilter(r *http.Request) ListFilter {
	q := r.URL.Query()
	f := ListFilter{
		Q:       q.Get("q"),
		SortBy:  q.Get("sortBy"),
		SortDir: q.Get("sortDir"),
	}
	if s := q.Get("status"); s != "" {
		f.Statuses = strings.Split(s, ",")
	}
	if s := q.Get("dateFrom"); s != "" {
		f.DateFrom = &s
	}
	if s := q.Get("dateTo"); s != "" {
		f.DateTo = &s
	}
	if s := q.Get("minTotal"); s != "" {
		f.MinTotal = &s
	}
	if s := q.Get("maxTotal"); s != "" {
		f.MaxTotal = &s
	}
	return f
}

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	role := deps.CurrentUserRole(r.Context())
	f := parseListFilter(r)
	if !roles.SeesSelling(role) && f.probesSelling() {
		rolegate.Refused(w)
		return
	}
	f.Limit, f.Offset = paginate.Parse(r)

	res, err := h.repo.List(r.Context(), f)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	for i := range res.Rows {
		res.Rows[i].redact(role)
	}
	w.Header().Set("X-Total-Count", strconv.FormatInt(res.Total, 10))
	httpx.WriteJSON(w, http.StatusOK, res.Rows)
}

// Export streams the filtered list as XLSX.
func (h *Handler) Export(w http.ResponseWriter, r *http.Request) {
	f := parseListFilter(r)
	f.Limit, f.Offset = listq.Unbounded, 0

	res, err := h.repo.List(r.Context(), f)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WarnIfTruncated(r.Context(), "quotations.export", res.Total, len(res.Rows))
	// Money columns follow the PDF breakdown.
	headers := []string{
		"No. Quotation", "Tanggal", "Klien", "Status", "Total Produk", "Diskon",
		"Pengiriman", "Sub Total", "PPN", "Nilai PPN", "Grand Total",
	}
	rows := make([][]string, 0, len(res.Rows))
	for _, q := range res.Rows {
		ppn := "Tanpa PPN"
		switch {
		case q.PPNEnabled && !q.ShippingPPN && isPriced(q.ShippingTotal):
			ppn = "12% (Ongkir Tanpa PPN)"
		case q.PPNEnabled:
			ppn = "12%"
		}
		rows = append(rows, []string{
			q.QuotationNo,
			q.CreatedAt.In(tz.Jakarta()).Format("2006-01-02"),
			q.CompanyName,
			StatusLabel(q.Status),
			q.TotalProduk,
			q.TotalDiscount,
			q.ShippingTotal,
			q.Subtotal,
			ppn,
			q.PpnAmount,
			q.GrandTotal,
		})
	}
	data, err := sheet.Write("Quotation", headers, rows, 4, 5, 6, 7, 9, 10)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteXLSX(w, "quotation-export", data)
}

func (h *Handler) Stats(w http.ResponseWriter, r *http.Request) {
	stats, err := h.repo.Stats(r.Context())
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, stats)
}

func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	d, err := h.repo.GetDetail(r.Context(), id)
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("quotation not found"))
		return
	}
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	d.redact(deps.CurrentUserRole(r.Context()))
	httpx.WriteJSON(w, http.StatusOK, d)
}

func (h *Handler) Revisions(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	revs, err := h.repo.ListRevisions(r.Context(), id)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	for i := range revs {
		revs[i].redact(deps.CurrentUserRole(r.Context()))
	}
	httpx.WriteJSON(w, http.StatusOK, revs)
}

// validateCreateStatus keeps create at draft.
func validateCreateStatus(status *Status) map[string]string {
	if status == nil {
		return nil
	}
	if s := strings.TrimSpace(string(*status)); s == "" || s == string(StatusDraft) {
		return nil
	}
	return map[string]string{
		"status": "Quotation baru selalu dibuat sebagai draf. Ubah statusnya setelah tersimpan.",
	}
}

// validateLines checks line numbers and normalises codes.
func validateLines(items []CreateItem) map[string]string {
	f := validate.Fields{}
	for i, it := range items {
		key := "items[" + strconv.Itoa(i) + "]."
		f.Add(key+"qty", validate.Positive("Jumlah", it.Qty))
		f.Add(key+"requestedImpa", validate.OptionalIMPA(&items[i].RequestedImpa))
		f.Add(key+"productUrl", validate.OptionalProductURL(&items[i].ProductURL))
		f.Add(key+"sellingPrice", validate.NonNegative("Harga jual", it.SellingPrice))
		if it.CostPrice != nil && strings.TrimSpace(*it.CostPrice) != "" {
			f.Add(key+"costPrice", validate.NonNegative("Harga beli", *it.CostPrice))
		}
	}
	return f.Result()
}

// validateTerms checks header day counts and cost.
func validateTerms(validityDays, shippingDays *int, shippingCost *string) map[string]string {
	f := validate.Fields{}
	if validityDays != nil {
		f.Add("validityDays", validate.Days("Masa berlaku", *validityDays))
	}
	if shippingDays != nil {
		f.Add("shippingDays", validate.Days("Waktu pengiriman", *shippingDays))
	}
	if shippingCost != nil {
		f.Add("shippingCost", validate.NonNegative("Biaya pengiriman", *shippingCost))
	}
	return f.Result()
}

// resolveDiscount checks and normalises it.
func resolveDiscount(pct *string, steps *[]validate.DiscountStep) map[string]string {
	p, s, fields := validate.Discount(*pct, *steps)
	*pct, *steps = p, s
	return fields
}

func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	var req CreateRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if !roles.SetsPrices(deps.CurrentUserRole(r.Context())) {
		unpriced(req.Items)
		req.DiscountPct, req.ShippingCost, req.PPNEnabled, req.ShippingPPN = "0", nil, nil, nil
		req.DiscountSteps = nil
	}
	// DB function does rest.
	if req.CompanyClientID == 0 {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"companyClientId": "required"}))
		return
	}
	if len(req.Items) == 0 {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"items": "at least 1 required"}))
		return
	}
	if fields := validateCreateStatus(req.Status); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if fields := resolveDiscount(&req.DiscountPct, &req.DiscountSteps); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if fields := validateLines(req.Items); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if fields := validateTerms(req.ValidityDays, req.ShippingDays, req.ShippingCost); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}

	userID := deps.CurrentUserID(r.Context())
	id, err := h.repo.Create(r.Context(), req, userID)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, CreatedResponse{ID: id})
}

func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	ifMatch, ok := requireIfMatch(w, r)
	if !ok {
		return
	}

	var req UpdateRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if len(req.Items) == 0 {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"items": "at least 1 required"}))
		return
	}
	if fields := resolveDiscount(&req.DiscountPct, &req.DiscountSteps); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if fields := validateLines(req.Items); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if fields := validateTerms(req.ValidityDays, req.ShippingDays, req.ShippingCost); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}

	userID := deps.CurrentUserID(r.Context())
	newVersion, err := h.repo.Update(r.Context(), id, req, userID, ifMatch)
	if err != nil {
		// Stale version is a 409.
		if errors.Is(err, ErrVersionMismatch) {
			httperr.Render(w, httperr.VersionConflict())
			return
		}
		if errors.Is(err, ErrNotFound) {
			httperr.Render(w, httperr.NotFound("quotation not found"))
			return
		}
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, UpdatedResponse{ID: id, RowVersion: newVersion})
}

func (h *Handler) ChangeStatus(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	ifMatch, ok := requireIfMatch(w, r)
	if !ok {
		return
	}
	var req ChangeStatusRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if fields := validateChangeStatus(req); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}

	userID := deps.CurrentUserID(r.Context())
	err := h.repo.AtVersion(r.Context(), id, ifMatch, func(tx *Repo) error {
		return tx.ChangeStatus(r.Context(), id, req.Status, req.Note, userID)
	})
	if err != nil {
		renderStatusErr(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// validateChangeStatus checks only the body shape.
func validateChangeStatus(req ChangeStatusRequest) map[string]string {
	if strings.TrimSpace(string(req.Status)) == "" {
		return map[string]string{"status": "Status wajib diisi."}
	}
	if noteRequired(req.Status) && (req.Note == nil || strings.TrimSpace(*req.Note) == "") {
		return map[string]string{
			"note": "Alasan wajib diisi untuk status " + StatusLabel(req.Status) + ".",
		}
	}
	return nil
}

// requireIfMatch reads the version the user saw.
func requireIfMatch(w http.ResponseWriter, r *http.Request) (int32, bool) {
	ifMatch, err := httpx.ParseIfMatch(r.Header.Get("If-Match"))
	if err != nil {
		httperr.Render(w, httperr.BadRequest(err.Error()))
		return 0, false
	}
	if ifMatch == nil {
		httperr.Render(w, httperr.BadRequest("If-Match header required"))
		return 0, false
	}
	return *ifMatch, true
}

// renderStatusErr maps the move guards.
func renderStatusErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrVersionMismatch):
		httperr.Render(w, httperr.VersionConflict())
		return
	case errors.Is(err, ErrNotFound):
		httperr.Render(w, httperr.NotFound(MsgNotFound))
		return
	}
	if errors.Is(err, ErrUnpricedProducts) {
		httperr.Render(w, httperr.Unprocessable(map[string]string{
			"items": "Semua baris produk harus memiliki harga jual sebelum quotation dikirim atau disetujui.",
		}))
		return
	}
	httperr.RenderDBErrCtx(r.Context(), w, err)
}

// Revise clones a sent quotation.
func (h *Handler) Revise(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	ifMatch, ok := requireIfMatch(w, r)
	if !ok {
		return
	}
	var req ReviseRequest
	if !httpx.DecodeOptionalJSON(w, r, &req) {
		return
	}
	userID := deps.CurrentUserID(r.Context())
	var newID int64
	err := h.repo.AtVersion(r.Context(), id, ifMatch, func(tx *Repo) (err error) {
		newID, err = tx.Revise(r.Context(), id, req.Note, userID)
		return err
	})
	if err != nil {
		renderStatusErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, CreatedResponse{ID: newID})
}

func (h *Handler) ChangeContact(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	var req ChangeContactRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if req.ContactID == 0 {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"contactId": "Pilih narahubung."}))
		return
	}

	userID := deps.CurrentUserID(r.Context())
	managesPOs := roles.ManagesPOs(deps.CurrentUserRole(r.Context()))
	if err := h.repo.UpdateContactAs(r.Context(), id, req.ContactID, userID, managesPOs); err != nil {
		if errors.Is(err, ErrContactRole) {
			httperr.Render(w, httperr.Forbidden(MsgContactRole))
			return
		}
		if errors.Is(err, ErrNotFound) {
			httperr.Render(w, httperr.NotFound("quotation not found"))
			return
		}
		if errors.Is(err, ErrContactNotAllowed) {
			httperr.Render(w, httperr.Unprocessable(map[string]string{
				"contactId": "Narahubung tidak ditemukan, sudah nonaktif, atau bukan milik klien ini.",
			}))
			return
		}
		if errors.Is(err, ErrContactLocked) {
			httperr.Render(w, httperr.UnprocessableDetail(
				"Narahubung hanya dapat diganti saat quotation berstatus Draf atau Disetujui.", nil))
			return
		}
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ChangeClient moves a draft to another client.
func (h *Handler) ChangeClient(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	var req ChangeClientRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if fields := validate.ClientChoice(req.ClientID, req.ContactID); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if err := h.repo.UpdateClient(r.Context(), id, req.ClientID, req.ContactID, deps.CurrentUserID(r.Context())); err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Send moves status to sent.
func (h *Handler) Send(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	ifMatch, ok := requireIfMatch(w, r)
	if !ok {
		return
	}
	note := "Quotation dikirim ke klien"
	var body SendRequest
	if !httpx.DecodeOptionalJSON(w, r, &body) {
		return
	}
	if body.Note != nil && strings.TrimSpace(*body.Note) != "" {
		note = *body.Note
	}
	userID := deps.CurrentUserID(r.Context())
	err := h.repo.AtVersion(r.Context(), id, ifMatch, func(tx *Repo) error {
		return tx.ChangeStatus(r.Context(), id, StatusSent, &note, userID)
	})
	if err != nil {
		renderStatusErr(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
