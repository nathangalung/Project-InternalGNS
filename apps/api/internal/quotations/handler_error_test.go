package quotations_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/quotations"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

func faultySrv(t *testing.T) *httptest.Server {
	return testutil.FaultyServer(t, 1, func(r chi.Router, d deps.Deps) {
		r.Mount("/quotations", quotations.Routes(d))
	})
}

func TestHandler_ErrorPaths(t *testing.T) {
	srv := faultySrv(t)
	ifMatch := map[string]string{"If-Match": "1"}

	cases := []struct {
		name    string
		method  string
		path    string
		body    any
		headers map[string]string
		want    int
	}{
		{"list", http.MethodGet, "/quotations/", nil, nil, http.StatusInternalServerError},
		{"stats", http.MethodGet, "/quotations/stats", nil, nil, http.StatusInternalServerError},
		{"get", http.MethodGet, "/quotations/1", nil, nil, http.StatusInternalServerError},
		{"create", http.MethodPost, "/quotations/", quotations.CreateRequest{
			CompanyClientID: 1,
			DiscountPct:     "0",
			Items: []quotations.CreateItem{
				{RequestedName: "X", Qty: "1", UnitID: 19, SellingPrice: "1"},
			},
		}, nil, http.StatusInternalServerError},
		{"update", http.MethodPut, "/quotations/1", quotations.UpdateRequest{
			DiscountPct: "0",
			Items: []quotations.CreateItem{
				{RequestedName: "X", Qty: "1", UnitID: 19, SellingPrice: "1"},
			},
		}, map[string]string{"If-Match": "0"}, http.StatusInternalServerError},
		{"status", http.MethodPatch, "/quotations/1/status",
			quotations.ChangeStatusRequest{Status: "sent"}, ifMatch, http.StatusInternalServerError},
		{"send", http.MethodPost, "/quotations/1/send", nil, ifMatch, http.StatusInternalServerError},
		{"export xlsx", http.MethodGet, "/quotations/export.xlsx", nil, nil, http.StatusInternalServerError},
		{"revisions", http.MethodGet, "/quotations/1/revisions", nil, nil, http.StatusInternalServerError},
		{"contact", http.MethodPatch, "/quotations/1/contact",
			quotations.ChangeContactRequest{ContactID: 1}, nil, http.StatusInternalServerError},
		{"revise", http.MethodPost, "/quotations/1/revise", nil, ifMatch, http.StatusInternalServerError},
		{"requests list", http.MethodGet, "/quotations/1/requests", nil, nil, http.StatusInternalServerError},
		{"requests create", http.MethodPost, "/quotations/1/requests",
			quotations.ItemRequestCreate{LineNo: 1, RequestText: "X"}, nil, http.StatusInternalServerError},
		{"requests update", http.MethodPut, "/quotations/1/requests/1", quotations.ItemRequestUpdate{
			LineNo: 1, RequestText: "X", MatchStatus: "pending", SourceType: "manual",
		}, map[string]string{"If-Match": "0"}, http.StatusInternalServerError},
		{"requests delete", http.MethodDelete, "/quotations/1/requests/1", nil, nil, http.StatusInternalServerError},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			var body *bytes.Reader
			if c.body != nil {
				raw, _ := json.Marshal(c.body)
				body = bytes.NewReader(raw)
			}
			var req *http.Request
			var err error
			if body != nil {
				req, err = http.NewRequest(c.method, srv.URL+c.path, body)
				req.Header.Set("Content-Type", "application/json")
			} else {
				req, err = http.NewRequest(c.method, srv.URL+c.path, nil)
			}
			require.NoError(t, err)
			for k, v := range c.headers {
				req.Header.Set(k, v)
			}
			res, err := srv.Client().Do(req)
			require.NoError(t, err)
			defer res.Body.Close()
			assert.Equal(t, c.want, res.StatusCode)
			// The raw driver error stays hidden.
			var e httperr.Error
			require.NoError(t, json.NewDecoder(res.Body).Decode(&e))
			assert.Equal(t, "internal server error", e.Detail)
		})
	}
}
