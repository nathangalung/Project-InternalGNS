package quotations

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
)

// Stream clocks, variables so tests shorten them.
var (
	streamLifetime = 5 * time.Minute
	streamPing     = 15 * time.Second
)

// streamWriteWait bounds a write.
const streamWriteWait = 10 * time.Second

// pathIDs reads the quotation and line ids.
func pathIDs(w http.ResponseWriter, r *http.Request, line bool) (int64, int64, bool) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok || !line {
		return id, 0, ok
	}
	lineID, ok := httpx.PathID(w, r, "lineId", "invalid line id")
	return id, lineID, ok
}

// Lock claims or renews a part.
func (h *Handler) Lock(w http.ResponseWriter, r *http.Request) {
	id, _, ok := pathIDs(w, r, false)
	if !ok {
		return
	}
	var req LockRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.Part) == "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"part": "Bagian quotation wajib dipilih."}))
		return
	}
	claim := h.repo.Lock
	if req.Renew {
		claim = h.repo.RenewLock
	}
	until, err := claim(r.Context(), id, req.Part, deps.CurrentUserID(r.Context()))
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, LockResponse{Part: req.Part, ExpiresAt: until})
}

// Unlock frees the caller's claim.
func (h *Handler) Unlock(w http.ResponseWriter, r *http.Request) {
	id, _, ok := pathIDs(w, r, false)
	if !ok {
		return
	}
	// Browsers escape the colon in "line:<id>".
	part := chi.URLParam(r, "part")
	if p, err := url.PathUnescape(part); err == nil {
		part = p
	}
	if err := h.repo.Unlock(r.Context(), id, part, deps.CurrentUserID(r.Context())); err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// AddLines adds or inserts product lines.
func (h *Handler) AddLines(w http.ResponseWriter, r *http.Request) {
	id, _, ok := pathIDs(w, r, false)
	if !ok {
		return
	}
	var req AddLinesRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if !roles.SetsPrices(deps.CurrentUserRole(r.Context())) {
		unpriced(req.Items)
	}
	if len(req.Items) == 0 {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"items": "Tambahkan minimal 1 baris produk."}))
		return
	}
	if fields := validateLines(req.Items); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	ids, err := h.repo.AddLines(r.Context(), id, req.Items, req.BeforeLineID, deps.CurrentUserID(r.Context()))
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, AddLinesResponse{IDs: ids})
}

// UpdateLine saves a claimed line.
func (h *Handler) UpdateLine(w http.ResponseWriter, r *http.Request) {
	id, lineID, ok := pathIDs(w, r, true)
	if !ok {
		return
	}
	var item CreateItem
	if !httpx.DecodeJSON(w, r, &item) {
		return
	}
	save := h.repo.UpdateLine
	if !roles.SetsPrices(deps.CurrentUserRole(r.Context())) {
		// Keeps the stored price, 0 passes checks.
		item.SellingPrice = "0"
		save = h.repo.UpdateLineKeepingPrice
	}
	line := []CreateItem{item}
	if fields := validateLines(line); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if err := save(r.Context(), id, lineID, line[0], deps.CurrentUserID(r.Context())); err != nil {
		renderLineErr(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// renderLineErr maps the price guards to 403.
func renderLineErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrPricedNoOffer):
		httperr.Render(w, httperr.Forbidden(MsgPricedNoOffer))
		return
	case errors.Is(err, ErrPricedDelete):
		httperr.Render(w, httperr.Forbidden(MsgPricedDelete))
		return
	}
	httperr.RenderDBErr(r.Context(), w, err)
}

// SetLineOffer toggles Tidak Ditawarkan.
func (h *Handler) SetLineOffer(w http.ResponseWriter, r *http.Request) {
	id, lineID, ok := pathIDs(w, r, true)
	if !ok {
		return
	}
	var req LineOfferRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	set := h.repo.SetLineOffer
	if !roles.SetsPrices(deps.CurrentUserRole(r.Context())) {
		set = h.repo.SetLineOfferKeepingPrice
	}
	if err := set(r.Context(), id, lineID, req.IsAvailable, deps.CurrentUserID(r.Context())); err != nil {
		renderLineErr(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// SetLineCheck toggles Sudah Dicek.
func (h *Handler) SetLineCheck(w http.ResponseWriter, r *http.Request) {
	id, lineID, ok := pathIDs(w, r, true)
	if !ok {
		return
	}
	var req LineCheckRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if err := h.repo.SetLineCheck(r.Context(), id, lineID, req.IsChecked, deps.CurrentUserID(r.Context())); err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// MoveLine renumbers a line.
func (h *Handler) MoveLine(w http.ResponseWriter, r *http.Request) {
	id, lineID, ok := pathIDs(w, r, true)
	if !ok {
		return
	}
	var req MoveLineRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if err := h.repo.MoveLine(r.Context(), id, lineID, req.Position, deps.CurrentUserID(r.Context())); err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// DeleteLine removes a line.
func (h *Handler) DeleteLine(w http.ResponseWriter, r *http.Request) {
	id, lineID, ok := pathIDs(w, r, true)
	if !ok {
		return
	}
	del := h.repo.DeleteLine
	if !roles.SetsPrices(deps.CurrentUserRole(r.Context())) {
		del = h.repo.DeleteLineKeepingPrice
	}
	if err := del(r.Context(), id, lineID, deps.CurrentUserID(r.Context())); err != nil {
		renderLineErr(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// UpdateHeader saves the claimed header.
func (h *Handler) UpdateHeader(w http.ResponseWriter, r *http.Request) {
	id, _, ok := pathIDs(w, r, false)
	if !ok {
		return
	}
	var req HeaderRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	if !roles.SetsPrices(deps.CurrentUserRole(r.Context())) {
		if err := h.repo.keepHeaderPrices(r.Context(), id, &req); err != nil {
			httperr.RenderDBErr(r.Context(), w, err)
			return
		}
	}
	if fields := resolveDiscount(&req.DiscountPct, &req.DiscountSteps); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if fields := validateTerms(req.ValidityDays, req.ShippingDays, req.ShippingCost); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if err := h.repo.UpdateHeader(r.Context(), id, req, deps.CurrentUserID(r.Context())); err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Events streams a draft's changes as SSE.
func (h *Handler) Events(w http.ResponseWriter, r *http.Request) {
	if h.live == nil {
		httperr.Render(w, httperr.ServiceUnavailable("live updates unavailable"))
		return
	}
	id, _, ok := pathIDs(w, r, false)
	if !ok {
		return
	}
	if _, err := h.repo.rowVersion(r.Context(), id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httperr.Render(w, httperr.NotFound("Quotation tidak ditemukan. Muat ulang halaman."))
			return
		}
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}

	events, stop := h.live.Subscribe(id)
	defer stop()
	rc := http.NewResponseController(w)
	hdr := w.Header()
	hdr.Set("Content-Type", "text/event-stream")
	hdr.Set("Cache-Control", "no-store")
	hdr.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	write := func(frame string) bool {
		// Each write gets its own deadline.
		_ = rc.SetWriteDeadline(time.Now().Add(streamWriteWait))
		if _, err := io.WriteString(w, frame); err != nil {
			return false
		}
		return rc.Flush() == nil
	}
	if !write("event: ready\ndata: {}\n\n") {
		return
	}

	ping := time.NewTicker(streamPing)
	defer ping.Stop()
	end := time.NewTimer(streamLifetime)
	defer end.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-end.C:
			return
		case <-ping.C:
			if !write(": ping\n\n") {
				return
			}
		case ev, open := <-events:
			if !open {
				return
			}
			data, err := json.Marshal(ev)
			if err != nil || !write("event: "+ev.Kind+"\ndata: "+string(data)+"\n\n") {
				return
			}
		}
	}
}
