package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/rolegate"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
)

// Route policy across every role.
func TestRouter_RoutePolicy(t *testing.T) {
	r := mkRouter(t)
	userIDs := rbacUsers(t)
	srv := httptest.NewServer(r)
	t.Cleanup(srv.Close)

	const (
		s  = roles.Superadmin
		o  = roles.Operational
		oi = roles.OperationalInput
		f  = roles.Finance
		fi = roles.FinanceInput
	)
	all := []string{s, o, oi, f, fi}
	rows := []struct {
		method, path string
		allowed      []string
	}{
		{"GET", "/clients", all},
		{"POST", "/clients", []string{s, o, oi, f}},
		{"PUT", "/clients/999999999", []string{s, o, oi, f}},
		{"DELETE", "/clients/999999999", []string{s, o, oi, f}},
		{"POST", "/clients/999999999/contacts", []string{s, o, oi, f}},
		{"PATCH", "/clients/999999999/contacts/1", []string{s, o, oi, f}},
		{"DELETE", "/clients/999999999/contacts/1", []string{s, o, oi, f}},
		{"GET", "/clients/999999999/logo/upload-url", []string{s, o, oi, f}},
		{"PATCH", "/clients/999999999/logo", []string{s, o, oi, f}},

		{"GET", "/items", all},
		{"POST", "/items", []string{s, o, oi}},
		{"POST", "/items/999999999/vendors", []string{s, o, oi}},
		{"POST", "/items/999999999/rename", []string{s, o, oi}},
		{"GET", "/items/999999999/price-history", []string{s, o, f}},
		{"GET", "/items/recommendations?itemId=999999999", []string{s, o, oi, f}},
		{"GET", "/vendors", all},
		{"POST", "/vendors", []string{s, o, oi}},
		{"DELETE", "/vendors/999999999", []string{s, o, oi}},

		{"GET", "/quotations", []string{s, o, oi, f}},
		{"GET", "/quotations/export.xlsx", []string{s, o, f}},
		{"GET", "/quotations/999999999", []string{s, o, oi, f}},
		{"POST", "/quotations", []string{s, o, oi}},
		{"PATCH", "/quotations/999999999/status", []string{s}},
		{"POST", "/quotations/999999999/send", []string{s}},
		{"POST", "/quotations/999999999/revise", []string{s}},
		{"POST", "/quotations/999999999/lines", []string{s, o, oi}},
		{"PUT", "/quotations/999999999/lines/1", []string{s, o, oi}},
		{"PATCH", "/quotations/999999999/lines/1/check", []string{s, o, oi}},
		{"PATCH", "/quotations/999999999/lines/1/position", []string{s, o, oi}},
		{"PUT", "/quotations/999999999/header", []string{s, o, oi}},
		{"PATCH", "/quotations/999999999/client", []string{s, o, oi}},
		{"POST", "/quotations/999999999/requests", []string{s, o, oi}},

		{"GET", "/purchase-orders", all},
		{"GET", "/purchase-orders/export.xlsx", []string{s, o, f, fi}},
		{"GET", "/purchase-orders/999999999", all},
		{"GET", "/purchase-orders/999999999/items", all},
		{"PATCH", "/purchase-orders/999999999/status", []string{s, o}},
		{"GET", "/purchase-orders/999999999/readiness", []string{s, o, f, fi}},
		{"PUT", "/purchase-orders/999999999/items", []string{s, o, oi}},
		{"PATCH", "/purchase-orders/999999999/details", []string{s, o}},
		{"PATCH", "/purchase-orders/999999999/client", []string{s, o}},
		{"POST", "/purchase-orders/999999999/cancel-delivered", []string{s}},
		{"GET", "/purchase-orders/999999999/cancel-document/upload-url", []string{s}},
		{"GET", "/purchase-orders/999999999/cancel-document/download-url", []string{s, o, f, fi}},
		{"PATCH", "/purchase-orders/999999999/delivery-note", []string{s, o}},
		{"GET", "/purchase-orders/999999999/upload-url", []string{s, o}},
		{"GET", "/purchase-orders/999999999/download-url", []string{s, o, f, fi}},

		{"GET", "/invoices", []string{s, f, fi}},
		{"GET", "/invoices/coretax.xlsx", []string{s, f, fi}},
		{"PATCH", "/invoices/999999999/status", []string{s, f, fi}},
		{"POST", "/invoices/999999999/replacement", []string{s, f}},
		{"PATCH", "/invoices/999999999/dates", []string{s, f}},
		{"PATCH", "/invoices/999999999/rounding", []string{s, f}},
		{"PATCH", "/invoices/999999999/descriptions", []string{s, f}},
		{"PATCH", "/invoices/999999999/contact", []string{s, f}},
		{"GET", "/invoices/999999999/attachment/upload-url", []string{s, f}},
		{"PATCH", "/invoices/999999999/attachment", []string{s, f}},
		{"GET", "/invoices/999999999/payment-proof/upload-url", []string{s, f, fi}},

		{"GET", "/cash-entries", []string{s, f, fi}},
		{"POST", "/cash-entries", []string{s, f, fi}},
		{"PUT", "/cash-entries/999999999", []string{s, f, fi}},
		{"GET", "/cash-entries/export.xlsx", []string{s, f}},
		{"DELETE", "/cash-entries/999999999", []string{s, f}},
		{"GET", "/cash-entries/999999999/history", []string{s, f}},
		{"GET", "/cash-entries/deleted", []string{s, f}},
		{"GET", "/cash-entries/999999999/proof/download-url", []string{s, f, fi}},

		{"GET", "/bank-accounts", []string{s, f, fi}},
		{"POST", "/bank-accounts", []string{s, f}},
		{"PUT", "/bank-accounts/999999999", []string{s, f}},
		{"GET", "/receivables", []string{s, f, fi}},
		{"POST", "/receivables", []string{s, f, fi}},
		{"DELETE", "/receivables/999999999", []string{s, f}},
		{"GET", "/receivables/summary", []string{s, f, fi}},
		{"GET", "/receivables/999999999/payments", []string{s, f, fi}},
		{"POST", "/receivables/999999999/payments", []string{s, f, fi}},
		{"PUT", "/receivables/999999999/payments/999999999/withholding-slip", []string{s, f, fi}},
		{"GET", "/payables", []string{s, f}},
		{"GET", "/payables/summary", []string{s, f}},
		{"GET", "/payables/999999999/payments", []string{s, f}},
		{"POST", "/payables/999999999/payments", []string{s, f}},
		{"PUT", "/payables/999999999/tax", []string{s, f}},
		{"GET", "/payables/999999999/returns", []string{s, f}},
		{"PUT", "/payables/999999999/returns/1/note", []string{s, f}},
		{"GET", "/tax-recap", []string{s, f}},
		{"GET", "/tax-recap/export.xlsx", []string{s, f}},
		{"GET", "/purchase-orders/999999999/labels.xlsx", []string{s, o, oi, f, fi}},

		{"GET", "/purchases", []string{s, o, oi, f}},
		{"POST", "/purchases", []string{s, o, oi}},
		{"GET", "/purchases/needs", []string{s, o, oi, f}},
		{"GET", "/purchases/by-po", []string{s, o, oi, f}},
		{"GET", "/purchases/by-po/999999999", []string{s, o, oi, f}},
		{"GET", "/purchases/by-po/999999999/pdf", []string{s, o, oi, f}},
		{"GET", "/purchases/999999999/receipt/upload-url", []string{s, o, oi}},
		{"GET", "/purchases/999999999/receipt/download-url", []string{s, o, oi, f}},
		{"PATCH", "/purchases/999999999/receipt", []string{s, o, oi}},
		{"GET", "/purchases/999999999", []string{s, o, oi, f}},
		{"PUT", "/purchases/999999999", []string{s, o, oi}},
		{"PATCH", "/purchases/999999999/status", []string{s, o, oi}},
		{"POST", "/purchases/999999999/lines/1/to-stock", []string{s, o, oi}},
		{"GET", "/purchases/999999999/history", []string{s, o, oi, f}},

		{"GET", "/stock", []string{s, o, oi, f}},
		{"GET", "/stock/summary", []string{s, o, oi, f}},
		{"GET", "/stock/999999999/1", []string{s, o, oi, f}},
		{"GET", "/stock/999999999/1/movements", []string{s, o, oi, f}},
		{"POST", "/stock/opening", []string{s, o, oi}},
		{"POST", "/stock/adjustments", []string{s, o, oi}},
		{"POST", "/stock/takes", []string{s, o, oi}},
		{"POST", "/stock/returns", []string{s, o, oi}},

		{"GET", "/profit/purchase-orders/999999999", []string{s, o, f}},
		{"GET", "/profit/report", []string{s, o, f}},
		{"GET", "/profit/report/summary", []string{s, o, f}},
		{"GET", "/profit/report/export.xlsx", []string{s, o, f}},

		{"GET", "/dashboard/summary", all},
		{"GET", "/dashboard/tasks", all},
		{"GET", "/dashboard/export.xlsx", []string{s, f}},
		{"GET", "/dashboard/rankings?subject=client&sort=po", []string{s, o, oi, f}},
		{"GET", "/dashboard/findings", []string{s, o}},
		{"GET", "/dashboard/bills", []string{s, f, fi}},
		{"GET", "/dashboard/rankings?subject=client&sort=value", []string{s, o, f}},
		{"GET", "/dashboard/timeseries?metric=sales", []string{s, o, f}},
		{"GET", "/dashboard/timeseries?metric=revenue", []string{s, f}},
		{"GET", "/dashboard/timeseries?metric=expenses", []string{s, f}},
		{"GET", "/users", []string{s}},
	}
	for _, row := range rows {
		for _, role := range all {
			reach := false
			for _, a := range row.allowed {
				reach = reach || a == role
			}
			t.Run(row.method+" "+row.path+" "+role, func(t *testing.T) {
				var body *strings.Reader
				if row.method == "GET" {
					body = strings.NewReader("")
				} else {
					body = strings.NewReader("{}")
				}
				req, err := http.NewRequest(row.method, srv.URL+"/api/v1"+row.path, body)
				require.NoError(t, err)
				req.Header.Set("Authorization", "Bearer "+mintToken(t, userIDs[role], role))
				req.Header.Set("Content-Type", "application/json")
				res, err := srv.Client().Do(req)
				require.NoError(t, err)
				defer res.Body.Close()
				if reach {
					assert.NotEqual(t, http.StatusForbidden, res.StatusCode)
					return
				}
				require.Equal(t, http.StatusForbidden, res.StatusCode)
				var p struct {
					Detail string `json:"detail"`
				}
				require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
				assert.Equal(t, rolegate.RefusedDetail, p.Detail)
			})
		}
	}
}

// Storage writes across every role.
func TestAuthorizeBucket_WritePolicy(t *testing.T) {
	reached := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	gate := authorizeBucket(reached)

	const (
		s  = roles.Superadmin
		o  = roles.Operational
		oi = roles.OperationalInput
		f  = roles.Finance
		fi = roles.FinanceInput
	)
	all := []string{s, o, oi, f, fi}
	rows := []struct {
		bucket, key string
		allowed     []string
	}{
		{"client-logos", "clients/999999999/1-logo.png", []string{s, o, oi, f}},
		{"vendor-logos", "vendors/999999999/1-logo.png", []string{s, o, oi}},
		{"item-images", "items/999999999/1-photo.webp", []string{s, o, oi}},
		{"po-docs", "po/999999999/1-po.pdf", []string{s, o}},
		{"invoice-attachments", "invoices/999999999/1-lampiran.pdf", []string{s, f}},
		{"invoice-attachments", "invoices/999999999/payment/1-bukti.pdf", []string{s, f, fi}},
	}
	for _, row := range rows {
		for _, role := range all {
			t.Run(row.key+" "+role, func(t *testing.T) {
				q := url.Values{"bucket": {row.bucket}, "key": {row.key}}
				req := httptest.NewRequest(http.MethodPut, "/storage/object?"+q.Encode(), nil)
				req = req.WithContext(deps.WithUserRole(req.Context(), role))
				rec := httptest.NewRecorder()
				gate.ServeHTTP(rec, req)
				if slices.Contains(row.allowed, role) {
					assert.Equal(t, http.StatusNoContent, rec.Code)
					return
				}
				require.Equal(t, http.StatusForbidden, rec.Code)
				var p struct {
					Detail string `json:"detail"`
				}
				require.NoError(t, json.NewDecoder(rec.Body).Decode(&p))
				assert.Equal(t, detailBucketRefused, p.Detail)
			})
		}
	}
}
