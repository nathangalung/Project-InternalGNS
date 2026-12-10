package vendors

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httpx"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/paginate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
)

type Handler struct {
	repo *Repo
}

func NewHandler(repo *Repo) *Handler {
	return &Handler{repo: repo}
}

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if key := httpx.BadQueryParam(q); key != "" {
		httperr.Render(w, httperr.BadRequest("invalid text in query parameter "+key))
		return
	}
	limit, offset := paginate.Parse(r)

	f := ListFilter{
		Q:           q.Get("q"),
		CountryName: q.Get("countryName"),
		SortBy:      q.Get("sortBy"),
		SortDir:     q.Get("sortDir"),
		Limit:       limit,
		Offset:      offset,
	}
	if s := q.Get("isActive"); s != "" {
		switch s {
		case "true", "1":
			v := true
			f.IsActive = &v
		case "false", "0":
			v := false
			f.IsActive = &v
		}
	}
	if s := q.Get("minTotal"); s != "" {
		f.MinTotal = &s
	}
	role := deps.CurrentUserRole(r.Context())
	if !roles.SeesCost(role) && f.probesCost() {
		rolegate.Refused(w)
		return
	}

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

func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	v, err := h.repo.GetByID(r.Context(), id)
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("vendor not found"))
		return
	}
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	v.redact(deps.CurrentUserRole(r.Context()))
	httpx.WriteJSON(w, http.StatusOK, v)
}

func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	var req CreateVendorRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"name": "required"}))
		return
	}
	if fields := requestFields(req.contact(), req.IsActive == nil || *req.IsActive); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}

	userID := deps.CurrentUserID(r.Context())
	v, err := h.repo.Create(r.Context(), req, userID)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, v)
}

func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	var req UpdateVendorRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"name": "required"}))
		return
	}
	if fields := requestFields(req.contact(), req.IsActive); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}

	userID := deps.CurrentUserID(r.Context())
	v, err := h.repo.Update(r.Context(), id, req, userID)
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("vendor not found"))
		return
	}
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, v)
}

// Delete removes an unused vendor, else 409.
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	name, usage, err := h.repo.Delete(r.Context(), id)
	switch {
	case errors.Is(err, ErrNotFound):
		httperr.Render(w, httperr.NotFound("vendor not found"))
		return
	case errors.Is(err, ErrInUse):
		httperr.Render(w, httperr.InUse("Vendor ini", usage.Uses()))
		return
	case err != nil:
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	// Row is gone, so log who.
	slog.InfoContext(r.Context(), "permanent delete", "user_id", deps.CurrentUserID(r.Context()),
		"entity", "vendor", "id", id, "name", name)
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) ListItems(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	limit, offset := paginate.Parse(r)

	if _, err := h.repo.GetByID(r.Context(), id); err != nil {
		if errors.Is(err, ErrNotFound) {
			httperr.Render(w, httperr.NotFound("vendor not found"))
			return
		}
		httperr.RenderDBErrCtx(r.Context(), w, fmt.Errorf("load vendor %d: %w", id, err))
		return
	}
	res, err := h.repo.ListItems(r.Context(), id, limit, offset)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	for i := range res.Rows {
		res.Rows[i].redact(deps.CurrentUserRole(r.Context()))
	}
	w.Header().Set("X-Total-Count", strconv.FormatInt(res.Total, 10))
	httpx.WriteJSON(w, http.StatusOK, res.Rows)
}

// RecentQuotations serves GET /vendors/{id}/quotations.
func (h *Handler) RecentQuotations(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	if _, err := h.repo.GetByID(r.Context(), id); err != nil {
		if errors.Is(err, ErrNotFound) {
			httperr.Render(w, httperr.NotFound("vendor not found"))
			return
		}
		httperr.RenderDBErrCtx(r.Context(), w, fmt.Errorf("load vendor %d: %w", id, err))
		return
	}
	rows, err := h.repo.RecentQuotations(r.Context(), id)
	if err != nil {
		httperr.RenderDBErrCtx(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, rows)
}
