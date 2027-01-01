package clients

import (
	"context"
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
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
)

type Handler struct {
	repo *Repo
}

func NewHandler(repo *Repo) *Handler {
	return &Handler{repo: repo}
}

// List handles GET /clients.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if key := httpx.BadQueryParam(q); key != "" {
		httperr.Render(w, httperr.BadRequest("invalid text in query parameter "+key))
		return
	}
	limit, offset := paginate.Parse(r)

	f := ListFilter{
		Q:           q.Get("q"),
		CountryCode: q.Get("countryCode"),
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
	if !roles.SeesSelling(role) && f.probesSelling() {
		rolegate.Refused(w)
		return
	}

	res, err := h.repo.List(r.Context(), f)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	for i := range res.Rows {
		res.Rows[i].redact(role)
	}
	httpx.WriteList(w, res.Total, res.Rows)
}

// Get handles GET /clients/{id}
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	c, err := h.repo.GetByID(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, "Klien tidak ditemukan. Muat ulang halaman.") {
		return
	}
	c.redact(deps.CurrentUserRole(r.Context()))
	httpx.WriteJSON(w, http.StatusOK, c)
}

// Create handles POST /clients
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	var req CreateClientRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"name": MsgClientNameRequired}))
		return
	}
	trimText(req.Email)
	req.NPWP, req.TkuID = trimOrNil(req.NPWP), trimOrNil(req.TkuID)
	req.CountryCode = countryCode(req.CountryCode)
	if fields := contactFields(nil, req.Email); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if msg := validate.ClientNPWP(req.CountryCode, req.NPWP); msg != "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"npwp": msg}))
		return
	}
	req.NPWP = validate.StoredNPWP(req.CountryCode, req.NPWP)
	if msg := validate.ClientTKU(req.CountryCode, req.NPWP, req.TkuID); msg != "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"tkuId": msg}))
		return
	}
	req.TkuID = validate.StoredTKU(req.CountryCode, req.TkuID)
	number, ok := normalizeNumber(req.Number)
	if !ok {
		numberProblem(w, ErrNumberInvalid)
		return
	}
	req.Number = number

	userID := deps.CurrentUserID(r.Context())
	c, err := h.repo.Create(r.Context(), req, userID)
	if numberProblem(w, err) {
		return
	}
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	c.redact(deps.CurrentUserRole(r.Context()))
	httpx.WriteJSON(w, http.StatusCreated, c)
}

// Update handles PUT /clients/{id}
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	var req UpdateClientRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"name": MsgClientNameRequired}))
		return
	}
	trimText(req.Email)
	req.NPWP, req.TkuID = trimOrNil(req.NPWP), trimOrNil(req.TkuID)
	req.CountryCode = countryCode(req.CountryCode)
	if fields := contactFields(nil, req.Email); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	country, ok := h.updateCountry(w, r, id, req)
	if !ok {
		return
	}
	if msg := validate.ClientNPWP(country, req.NPWP); msg != "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"npwp": msg}))
		return
	}
	req.NPWP = validate.StoredNPWP(country, req.NPWP)
	if msg := validate.ClientTKU(country, req.NPWP, req.TkuID); msg != "" {
		kept, ok := h.keepsTKU(w, r, id, country, req)
		if !ok {
			return
		}
		if !kept {
			httperr.Render(w, httperr.Unprocessable(map[string]string{"tkuId": msg}))
			return
		}
	}
	req.TkuID = validate.StoredTKU(country, req.TkuID)

	number, ok := normalizeNumber(req.Number)
	if !ok {
		numberProblem(w, ErrNumberInvalid)
		return
	}
	req.Number = number

	userID := deps.CurrentUserID(r.Context())
	c, err := h.repo.Update(r.Context(), id, req, userID)
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("Klien tidak ditemukan. Muat ulang halaman."))
		return
	}
	if numberProblem(w, err) {
		return
	}
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	c.redact(deps.CurrentUserRole(r.Context()))
	httpx.WriteJSON(w, http.StatusOK, c)
}

// updateCountry resolves the country NPWP checks.
func (h *Handler) updateCountry(w http.ResponseWriter, r *http.Request, id int64, req UpdateClientRequest) (string, bool) {
	if req.CountryCode != "" || (req.NPWP == nil && req.TkuID == nil) {
		return req.CountryCode, true
	}
	stored, err := h.repo.GetByID(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, "Klien tidak ditemukan. Muat ulang halaman.") {
		return "", false
	}
	return stored.CountryCode, true
}

// keepsTKU allows an unchanged TKU.
func (h *Handler) keepsTKU(w http.ResponseWriter, r *http.Request, id int64, country string, req UpdateClientRequest) (kept, ok bool) {
	stored, err := h.repo.GetByID(r.Context(), id)
	if httperr.RenderLookup(r.Context(), w, err, ErrNotFound, "Klien tidak ditemukan. Muat ulang halaman.") {
		return false, false
	}
	same := func(a, b *string) bool {
		a, b = trimOrNil(a), trimOrNil(b)
		return a == b || (a != nil && b != nil && *a == *b)
	}
	return same(validate.StoredNPWP(country, stored.NPWP), req.NPWP) && same(stored.TkuID, req.TkuID), true
}

// Search handles GET /clients/search?q=&minScore=&limit=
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

	limit := paginate.ParseLimit(r, 10)

	results, err := h.repo.Search(r.Context(), q, minScore, limit)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, results)
}

// ListContacts handles GET /clients/{id}/contacts
func (h *Handler) ListContacts(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	if err := h.requireClient(r.Context(), id); err != nil {
		renderClientErr(w, r, err)
		return
	}
	contacts, err := h.repo.ListContacts(r.Context(), id)
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, contacts)
}

// CreateContact handles POST /clients/{id}/contacts
func (h *Handler) CreateContact(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}

	var req CreateContactRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"name": MsgContactNameRequired}))
		return
	}
	trimText(req.Email)
	trimText(req.Phone)
	req.CountryCode = countryCode(req.CountryCode)
	if fields := contactFields(req.Phone, req.Email); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	if !reachable(req.Email, req.Phone) {
		// Missing client is 404 before reach.
		if err := h.requireClient(r.Context(), id); err != nil {
			renderClientErr(w, r, err)
			return
		}
		httperr.Render(w, httperr.Unprocessable(needReach()))
		return
	}

	userID := deps.CurrentUserID(r.Context())
	c, err := h.repo.CreateContact(r.Context(), id, req, userID)
	if err != nil {
		renderContactErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, c)
}

// UpdateContact serves PATCH /clients/{id}/contacts/{cid}.
func (h *Handler) UpdateContact(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	cid, ok := httpx.PathID(w, r, "contactId", "invalid contact id")
	if !ok {
		return
	}

	var req UpdateContactRequest
	if !httpx.DecodeJSON(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"name": MsgContactNameRequired}))
		return
	}
	trimText(req.Email.Value)
	trimText(req.Phone)
	req.CountryCode = countryCode(req.CountryCode)
	// Only a sent email is checked.
	if fields := contactFields(req.Phone, req.Email.Value); fields != nil {
		httperr.Render(w, httperr.Unprocessable(fields))
		return
	}
	// Missing contact is 404 before reach.
	stored, err := h.repo.GetContact(r.Context(), id, cid)
	if errors.Is(err, ErrNotFound) || (err == nil && !stored.IsActive) {
		httperr.Render(w, httperr.NotFound("Narahubung tidak ditemukan. Muat ulang halaman."))
		return
	}
	if err != nil {
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	email := stored.Email
	if req.Email.Set {
		email = req.Email.Value
	}
	if !reachable(email, req.Phone) {
		httperr.Render(w, httperr.Unprocessable(needReach()))
		return
	}

	userID := deps.CurrentUserID(r.Context())
	c, err := h.repo.UpdateContact(r.Context(), id, cid, req, userID)
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("Narahubung tidak ditemukan. Muat ulang halaman."))
		return
	}
	if err != nil {
		renderContactErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, c)
}

// DeleteContact soft-deletes a contact.
func (h *Handler) DeleteContact(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	cid, ok := httpx.PathID(w, r, "contactId", "invalid contact id")
	if !ok {
		return
	}
	if err := h.repo.DeactivateContact(r.Context(), id, cid, deps.CurrentUserID(r.Context())); httperr.RenderLookup(r.Context(), w, err, ErrNotFound, "Narahubung tidak ditemukan. Muat ulang halaman.") {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Delete removes an unused client, else 409.
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	name, usage, err := h.repo.Delete(r.Context(), id)
	switch {
	case errors.Is(err, ErrNotFound):
		httperr.Render(w, httperr.NotFound("Klien tidak ditemukan. Muat ulang halaman."))
		return
	case errors.Is(err, ErrInUse):
		httperr.Render(w, httperr.InUse("Klien ini", usage.Uses()))
		return
	case err != nil:
		httperr.RenderDBErr(r.Context(), w, err)
		return
	}
	// Row is gone, so log who.
	slog.InfoContext(r.Context(), "permanent delete", "user_id", deps.CurrentUserID(r.Context()),
		"entity", "client", "id", id, "name", name)
	w.WriteHeader(http.StatusNoContent)
}

// requireClient checks the parent client exists.
func (h *Handler) requireClient(ctx context.Context, id int64) error {
	_, err := h.repo.GetByID(ctx, id)
	if err != nil {
		return fmt.Errorf("load client %d: %w", id, err)
	}
	return nil
}

// msgEmailTaken names another contact of this client.
const msgEmailTaken = "Email ini sudah dipakai narahubung lain di klien ini."

// renderContactErr maps save failures.
func renderContactErr(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, ErrEmailTaken) {
		httperr.Render(w, httperr.Unprocessable(map[string]string{"email": msgEmailTaken}))
		return
	}
	httperr.RenderDBErr(r.Context(), w, err)
}

// renderClientErr maps sentinels to problems.
func renderClientErr(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, ErrNotFound) {
		httperr.Render(w, httperr.NotFound("Klien tidak ditemukan. Muat ulang halaman."))
		return
	}
	httperr.RenderDBErr(r.Context(), w, err)
}

// RecentQuotations serves GET /clients/{id}/quotations.
func (h *Handler) RecentQuotations(w http.ResponseWriter, r *http.Request) {
	id, ok := httpx.PathID(w, r, "id", "invalid id")
	if !ok {
		return
	}
	if err := h.requireClient(r.Context(), id); err != nil {
		renderClientErr(w, r, err)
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
