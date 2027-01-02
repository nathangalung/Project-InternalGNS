package items

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"golang.org/x/sync/errgroup"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/paginate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

type Handler struct {
	repo *Repo
}

// searchLayerCap sits above catalog size, logged.
const searchLayerCap = 5000

// msgIMPATaken sits on impaCode.
const msgIMPATaken = "Kode IMPA ini sudah dipakai produk aktif lain."

// msgNameRequired asks for the product name.
const msgNameRequired = "Nama produk wajib diisi."

// msgNameTwin sits on name.
const msgNameTwin = "Produk dengan nama dan satuan ini sudah ada. Pakai produk itu, atau tulis bedanya di nama, misalnya ukuran atau isi per satuan."

func NewHandler(repo *Repo) *Handler {
	return &Handler{repo: repo}
}

// renderSaveErr names the code holder, never self.
func (h *Handler) renderSaveErr(w http.ResponseWriter, r *http.Request, err error, code *string, self int64) {
	if errors.Is(err, ErrNameTwin) {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"name": msgNameTwin}))
		return
	}
	if !errors.Is(err, ErrIMPATaken) {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	p := IMPATakenProblem{Error: httperr.Unprocessable(map[string]string{"impaCode": msgIMPATaken})}
	p.Code = IMPATakenCode
	holder, herr := h.repo.IMPAHolder(r.Context(), deref(code), self)
	switch {
	case herr == nil:
		p.IMPAHolder = &holder
	case !errors.Is(herr, ErrNotFound):
		slog.WarnContext(r.Context(), "impa holder read failed", "error", herr.Error())
	}
	httperr.RenderAs(w, p.Status, p)
}

// moveMarkedCode moves a free marked code.
func (h *Handler) moveMarkedCode(ctx context.Context, name string, code **string, self int64) error {
	if *code != nil {
		return nil
	}
	found := validate.IMPAInText(name)
	if found == "" {
		return nil
	}
	_, err := h.repo.IMPAHolder(ctx, found, self)
	switch {
	case errors.Is(err, ErrNotFound):
		*code = &found
		return nil
	case err != nil:
		return err
	}
	return nil
}

// deref reads an optional text.
func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	limit, offset := paginate.Parse(r)
	q := r.URL.Query()
	if key := httpx.BadQueryParam(q); key != "" {
		httperr.Render(w, httperr.BadRequest("invalid text in query parameter "+key))
		return
	}

	f := ListFilter{
		Q:       strings.TrimSpace(q.Get("q")),
		SortBy:  q.Get("sortBy"),
		SortDir: q.Get("sortDir"),
		Limit:   limit,
		Offset:  offset,
	}
	if s := q.Get("isActive"); s != "" {
		if v, err := strconv.ParseBool(s); err == nil {
			f.IsActive = &v
		}
	}
	var ok bool
	if f.UnitID, ok = unitParam(w, q.Get("unitId")); !ok {
		return
	}

	res, err := h.repo.List(r.Context(), f)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteList(w, res.Total, res.Rows)
}

// unitParam reads the unit filter.
func unitParam(w http.ResponseWriter, s string) (*int16, bool) {
	if s == "" {
		return nil, true
	}
	v, err := strconv.ParseInt(s, 10, 16)
	if err != nil {
		httperr.Render(w, httperr.BadRequest("invalid unitId"))
		return nil, false
	}
	u := int16(v)
	return &u, true
}

func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	item, err := h.repo.GetByID(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, "Produk tidak ditemukan. Muat ulang halaman.") {
		return
	}
	httpx.WriteJSON(w, http.StatusOK, item)
}

func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	var req CreateItemRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	req.Name = singleLine(req.Name)
	if req.Name == "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"name": msgNameRequired}))
		return
	}
	if msg := validate.OptionalIMPA(&req.IMPACode); msg != "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"impaCode": msg}))
		return
	}
	if msg := kindError(req.Kind); msg != "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"kind": msg}))
		return
	}
	if err := h.moveMarkedCode(r.Context(), req.Name, &req.IMPACode, 0); err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}

	userID := deps.CurrentUserID(r.Context())
	named := productName{name: req.Name, code: req.IMPACode, unitID: req.DefaultUnitID, active: req.IsActive == nil || *req.IsActive}
	item, err := h.repo.SaveUnique(r.Context(), named, func(repo *Repo) (Item, error) {
		return repo.Create(r.Context(), req, userID)
	})
	if err != nil {
		h.renderSaveErr(w, r, err, req.IMPACode, 0)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, item)
}

func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	var req UpdateItemRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	req.Name = singleLine(req.Name)
	if req.Name == "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"name": msgNameRequired}))
		return
	}
	if msg := validate.OptionalIMPA(&req.IMPACode); msg != "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"impaCode": msg}))
		return
	}
	if msg := kindError(req.Kind); msg != "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"kind": msg}))
		return
	}
	if err := h.moveMarkedCode(r.Context(), req.Name, &req.IMPACode, id); err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}

	userID := deps.CurrentUserID(r.Context())
	named := productName{self: id, name: req.Name, code: req.IMPACode, unitID: req.DefaultUnitID, active: req.IsActive}
	item, err := h.repo.SaveUnique(r.Context(), named, func(repo *Repo) (Item, error) {
		return repo.Update(r.Context(), id, req, userID)
	})
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("Produk tidak ditemukan. Muat ulang halaman."))
		return
	}
	if err != nil {
		h.renderSaveErr(w, r, err, req.IMPACode, id)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, item)
}

// Rename changes the name, filed documents don't.
func (h *Handler) Rename(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	var req RenameItemRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	name := singleLine(req.Name)
	if name == "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"name": msgNameRequired}))
		return
	}
	item, err := h.repo.GetByID(r.Context(), id)
	if err == nil {
		named := productName{self: id, name: name, code: item.IMPACode, unitID: item.DefaultUnitID, active: item.IsActive}
		item, err = h.repo.SaveUnique(r.Context(), named, func(repo *Repo) (Item, error) {
			return repo.Rename(r.Context(), id, name, deps.CurrentUserID(r.Context()))
		})
	}
	switch {
	case errors.Is(err, ErrNotFound):
		httperr.Render(w, httperr.NotFound("Produk tidak ditemukan. Muat ulang halaman."))
	case err != nil:
		h.renderSaveErr(w, r, err, nil, id)
	default:
		httpx.WriteJSON(w, http.StatusOK, item)
	}
}

func (h *Handler) AddVendor(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	var req AddVendorToItemRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if req.VendorID <= 0 {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"vendorId": "Pilih vendor."}))
		return
	}
	// Blank cost stores 0, typed is screened.
	if req.CostPrice != nil && strings.TrimSpace(*req.CostPrice) != "" {
		if msg := validate.NonNegative("Harga beli", *req.CostPrice); msg != "" {
			httperr.Render(w, httperr.Unprocessable(map[string]string{"costPrice": msg}))
			return
		}
	}

	// Only http or https links are stored.
	if req.ProductURL.Value != nil {
		trimmed := strings.TrimSpace(*req.ProductURL.Value)
		req.ProductURL.Value = &trimmed
		if trimmed != "" {
			if msg := validate.ProductURL(trimmed); msg != "" {
				httperr.Render(w, httperr.Unprocessable(map[string]string{"productUrl": msg}))
				return
			}
		}
	}

	userID := deps.CurrentUserID(r.Context())
	row, err := h.repo.AddVendor(r.Context(), id, req, userID)
	if err != nil {
		switch {
		case errors.Is(err, ErrVendorNotFound):
			httperr.Render(w, httperr.NotFound("Vendor tidak ditemukan. Muat ulang halaman."))
			return
		case errors.Is(err, ErrVendorInactive):
			httperr.Render(w, httperr.Unprocessable(map[string]string{
				"vendorId": "Vendor sudah nonaktif. Aktifkan vendor itu atau pilih vendor lain.",
			}))
			return
		}
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, row)
}

// Search merges item, offer, history layers.
func (h *Handler) Search(w http.ResponseWriter, r *http.Request) {
	if key := httpx.BadQueryParam(r.URL.Query()); key != "" {
		httperr.Render(w, httperr.BadRequest("invalid text in query parameter "+key))
		return
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		httperr.Render(w, httperr.BadRequest("q is required"))
		return
	}

	minScore := float32(0.3)
	if s := r.URL.Query().Get("minScore"); s != "" {
		if v, err := strconv.ParseFloat(s, 32); err == nil {
			minScore = float32(v)
		}
	}
	limit := paginate.ParseLimit(r, 20)
	_, offset := paginate.Parse(r)

	var onlyActive *bool
	if s := r.URL.Query().Get("isActive"); s != "" {
		if v, err := strconv.ParseBool(s); err == nil {
			onlyActive = &v
		}
	}

	unitID, ok := unitParam(w, r.URL.Query().Get("unitId"))
	if !ok {
		return
	}

	ctx := r.Context()
	var items []SearchResult
	var offers []VendorOfferHit
	var requests []RequestHistoryHit

	// Read layers whole, paging needs everything.
	eg, egCtx := errgroup.WithContext(ctx)
	eg.Go(func() error {
		var err error
		items, err = h.repo.SearchCatalog(egCtx, q, minScore, searchLayerCap, onlyActive)
		return err
	})
	// A code query reads only the catalog.
	if code, _ := validate.IMPA(q); code == "" {
		eg.Go(func() error {
			var err error
			offers, err = h.repo.SearchVendorOffers(egCtx, q, searchLayerCap, onlyActive)
			return err
		})
		eg.Go(func() error {
			var err error
			requests, err = h.repo.SearchRequestHistory(egCtx, q, searchLayerCap, onlyActive)
			return err
		})
	}
	if err := eg.Wait(); err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	if len(items) == searchLayerCap || len(offers) == searchLayerCap || len(requests) == searchLayerCap {
		slog.WarnContext(ctx, "item search layer reached its cap; total is a lower bound",
			"cap", searchLayerCap, "items", len(items), "offers", len(offers), "requests", len(requests))
	}

	// Load real flag and identity per candidate.
	meta, err := h.repo.CatalogEntriesByIDs(ctx, candidateItemIDs(items, offers, requests),
		r.URL.Query().Get("sortBy"), r.URL.Query().Get("sortDir"))
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}

	resp := mergeSearchHits(q, items, offers, requests, meta, onlyActive, unitID, limit, offset)
	// Stock for the shown page.
	ids := make([]int64, len(resp.Hits))
	for i, hit := range resp.Hits {
		ids[i] = hit.ID
	}
	stock, err := h.repo.StockByIDs(ctx, ids)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	for i := range resp.Hits {
		resp.Hits[i].Stock = stock[resp.Hits[i].ID]
	}
	httpx.WriteList(w, int64(resp.Total), resp)
}

// MaxMatchRows bounds a transaction-holding batch.
const MaxMatchRows = 500

// msgMinScoreRange refuses a useless threshold.
const msgMinScoreRange = "Skor minimal harus di atas 0 dan paling tinggi 1."

// MatchRows matches xlsx rows, code before name.
func (h *Handler) MatchRows(w http.ResponseWriter, r *http.Request) {
	var req MatchRowsRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	// Above 1, autoCreate would duplicate everything.
	minScore := float32(0.5)
	if req.MinScore != nil {
		minScore = *req.MinScore
		if minScore <= 0 || minScore > 1 {
			httperr.Render(w, httperr.Unprocessable(map[string]string{"minScore": msgMinScoreRange}))
			return
		}
	}
	if len(req.Rows) == 0 {
		httpx.WriteJSON(w, http.StatusOK, MatchRowsResponse{Rows: []MatchRowResult{}})
		return
	}
	if len(req.Rows) > MaxMatchRows {
		httperr.Render(w, httperr.Unprocessable(map[string]string{
			"rows": fmt.Sprintf("Paling banyak %d baris sekali kirim. Bagi menjadi beberapa kelompok.", MaxMatchRows),
		}))
		return
	}
	// A bad code would create codeless products.
	f := validate.Fields{}
	for i, row := range req.Rows {
		if _, msg := validate.IMPA(row.IMPACode); msg != "" {
			f.Add(fmt.Sprintf("rows[%d].impaCode", i), fmt.Sprintf("Baris %d. %s", i+1, msg))
		}
	}
	if fields := f.Result(); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}

	ctx := r.Context()
	out, err := h.repo.MatchRows(ctx, req, minScore, deps.CurrentUserID(ctx))
	if err != nil {
		httperr.RenderDBErr(ctx, w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, MatchRowsResponse{Rows: out})
}

func (h *Handler) ListVendorsForItem(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	if err := h.requireItem(r.Context(), id); err != nil {
		renderItemErr(w, r, err)
		return
	}
	vendors, err := h.repo.ListVendorsForItem(r.Context(), id)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	for i := range vendors {
		vendors[i].redact(deps.CurrentUserRole(r.Context()))
	}
	httpx.WriteJSON(w, http.StatusOK, vendors)
}

func (h *Handler) PriceHistory(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	limit := paginate.ParseLimit(r, 5)

	if err := h.requireItem(r.Context(), id); err != nil {
		renderItemErr(w, r, err)
		return
	}
	history, err := h.repo.PriceHistory(r.Context(), id, limit)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, history)
}

// requireItem checks the parent item exists.
func (h *Handler) requireItem(ctx context.Context, id int64) error {
	_, err := h.repo.GetByID(ctx, id)
	if err != nil {
		return fmt.Errorf("load item %d: %w", id, err)
	}
	return nil
}

// renderItemErr maps sentinels to problems.
func renderItemErr(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("Produk tidak ditemukan. Muat ulang halaman."))
		return
	}
	httperr.RenderDBErr(r.Context(), w, err)
}

// maxRecommendIDs matches the RFQ import cap.
const maxRecommendIDs = 500

// Recommendations serves GET /items/recommendations.
func (h *Handler) Recommendations(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	ids, ok := parseIDList(q.Get("itemIds"))
	if !ok || len(ids) == 0 || len(ids) > maxRecommendIDs {
		httperr.Render(w, httperr.Unprocessable(map[string]string{
			"itemIds": "Isi 1 sampai 500 id produk, dipisah koma.",
		}))
		return
	}
	units, ok := parseUnitList(q.Get("unitIds"), len(ids))
	if !ok {
		httperr.Render(w, httperr.Unprocessable(map[string]string{
			"unitIds": "Isi 1 satuan untuk setiap produk, dipisah koma.",
		}))
		return
	}
	var clientID *int64
	if raw := q.Get("clientId"); raw != "" {
		id, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || id <= 0 {
			httperr.Render(w, httperr.Unprocessable(map[string]string{"clientId": "Klien tidak ditemukan. Muat ulang halaman."}))
			return
		}
		clientID = &id
	}
	recs, err := h.repo.Recommend(r.Context(), clientID, ids, units)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	for i := range recs {
		recs[i].redact(deps.CurrentUserRole(r.Context()))
	}
	httpx.WriteJSON(w, http.StatusOK, recs)
}

// parseIDList reads positive comma-separated ids.
func parseIDList(raw string) ([]int64, bool) {
	if strings.TrimSpace(raw) == "" {
		return nil, true
	}
	parts := strings.Split(raw, ",")
	out := make([]int64, len(parts))
	for i, p := range parts {
		id, err := strconv.ParseInt(strings.TrimSpace(p), 10, 64)
		if err != nil || id <= 0 {
			return nil, false
		}
		out[i] = id
	}
	return out, true
}

// parseUnitList allows blank units.
func parseUnitList(raw string, n int) ([]*int16, bool) {
	out := make([]*int16, n)
	if raw == "" {
		return out, true
	}
	parts := strings.Split(raw, ",")
	if len(parts) != n {
		return nil, false
	}
	for i, p := range parts {
		if p == "" {
			continue
		}
		id, err := strconv.ParseInt(p, 10, 16)
		if err != nil || id <= 0 {
			return nil, false
		}
		out[i] = new(int16(id))
	}
	return out, true
}

// RecentQuotations serves GET /items/{id}/quotations.
func (h *Handler) RecentQuotations(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	if err := h.requireItem(r.Context(), id); err != nil {
		renderItemErr(w, r, err)
		return
	}
	rows, err := h.repo.RecentQuotations(r.Context(), id)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	for i := range rows {
		rows[i].redact(deps.CurrentUserRole(r.Context()))
	}
	httpx.WriteJSON(w, http.StatusOK, rows)
}
