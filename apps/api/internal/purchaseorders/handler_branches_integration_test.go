package purchaseorders_test

import (
	"fmt"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/validate"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Notes save and read back.
func TestHandler_UpdateNotes_RoundTrip(t *testing.T) {
	ctx, tx, srv := txServer(t)
	_, poID := acceptedQuotationWithPO(t, tx)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	before, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)

	res := testutil.DoJSON(t, srv, http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/notes", poID),
		purchaseorders.UpdateNotesRequest{Notes: "Kirim sebelum kapal sandar"},
		map[string]string{"If-Match": strconv.Itoa(int(before.RowVersion))})
	defer res.Body.Close()
	require.Equal(t, http.StatusNoContent, res.StatusCode)

	after, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	require.NotNil(t, after.Notes)
	assert.Equal(t, "Kirim sebelum kapal sandar", *after.Notes)
	assert.Greater(t, after.RowVersion, before.RowVersion)
}

// Bad If-Match refused before writing.
func TestHandler_IfMatchRefusals(t *testing.T) {
	tests := []struct {
		name    string
		method  string
		suffix  string
		body    any
		ifMatch string
		want    int
		detail  string
		code    string
	}{
		{"notes malformed", http.MethodPatch, "/notes", purchaseorders.UpdateNotesRequest{Notes: "x"},
			"abc", http.StatusBadRequest, "invalid If-Match header", ""},
		{"items malformed", http.MethodPut, "/items", itemsAt("1000"),
			"abc", http.StatusBadRequest, "invalid If-Match header", ""},
		{"notes stale", http.MethodPatch, "/notes", purchaseorders.UpdateNotesRequest{Notes: "x"},
			"stale", http.StatusConflict, httperr.VersionConflict().Detail, httperr.VersionConflictCode},
		{"items stale", http.MethodPut, "/items", itemsAt("1000"),
			"stale", http.StatusConflict, httperr.VersionConflict().Detail, httperr.VersionConflictCode},
		{"notes missing", http.MethodPatch, "/notes", purchaseorders.UpdateNotesRequest{Notes: "x"},
			"", http.StatusBadRequest, "Versi data tidak terkirim. Muat ulang lalu coba lagi.", ""},
		{"details missing", http.MethodPatch, "/details",
			purchaseorders.UpdateDetailsRequest{PoNumber: "PO/KLIEN/1", PoDate: "2026-01-15"},
			"", http.StatusBadRequest, "Versi data tidak terkirim. Muat ulang lalu coba lagi.", ""},
		{"items missing", http.MethodPut, "/items", itemsAt("1000"),
			"", http.StatusBadRequest, "Versi data tidak terkirim. Muat ulang lalu coba lagi.", ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx, srv := txServer(t)
			_, poID := acceptedQuotationWithPO(t, tx)
			ifMatch := tc.ifMatch
			if ifMatch == "stale" {
				po, err := purchaseorders.NewRepo(tx, testutil.Store(t)).GetByID(ctx, poID)
				require.NoError(t, err)
				ifMatch = strconv.Itoa(int(po.RowVersion) + 3)
			}
			res := testutil.DoJSON(t, srv, tc.method, fmt.Sprintf("/purchase-orders/%d%s", poID, tc.suffix),
				tc.body, map[string]string{"If-Match": ifMatch})
			defer res.Body.Close()
			require.Equal(t, tc.want, res.StatusCode)
			p := readProblem(t, res)
			assert.Contains(t, p.Detail, tc.detail)
			// Only a stale version asks a reload.
			assert.Equal(t, tc.code, p.Code)
		})
	}
}

// Out-of-range discount is a DB 422.
func TestHandler_UpdateItems_DiscountOutOfRange(t *testing.T) {
	ctx, tx, srv := txServer(t)
	_, poID := acceptedQuotationWithPO(t, tx)
	po, err := purchaseorders.NewRepo(tx, testutil.Store(t)).GetByID(ctx, poID)
	require.NoError(t, err)

	for _, pct := range []string{"150", "-1", "abc", "", "   "} {
		t.Run(pct, func(t *testing.T) {
			req := itemsAt("1000")
			req.DiscountPct = pct
			res := testutil.DoJSON(t, srv, http.MethodPut, fmt.Sprintf("/purchase-orders/%d/items", poID),
				req, map[string]string{"If-Match": strconv.Itoa(int(po.RowVersion))})
			defer res.Body.Close()
			require.Equal(t, http.StatusUnprocessableEntity, res.StatusCode)
			p := readProblem(t, res)
			assert.Equal(t, validate.MsgDiscountPctOnly, p.Fields["discountPct"])
			assert.Equal(t, validate.MsgDiscountPctOnly, p.Detail)
		})
	}
}

// Saved edit returns the version.
func TestHandler_UpdateItems_ReturnsNewVersion(t *testing.T) {
	ctx, tx, srv := txServer(t)
	_, poID := acceptedQuotationWithPO(t, tx)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	before, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)

	res := testutil.DoJSON(t, srv, http.MethodPut, fmt.Sprintf("/purchase-orders/%d/items", poID),
		itemsAt("125000"), map[string]string{"If-Match": strconv.Itoa(int(before.RowVersion))})
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var out struct {
		ID         int64 `json:"id"`
		RowVersion int32 `json:"rowVersion"`
	}
	readJSON(t, res, &out)
	after, err := repo.GetByID(ctx, poID)
	require.NoError(t, err)
	assert.Equal(t, poID, out.ID)
	assert.Equal(t, after.RowVersion, out.RowVersion)
	assert.Equal(t, "277500.00", after.PoGrandTotal)
}

// ON_PROGRESS gate reads the PO.
func TestHandler_ChangeStatus_OnProgressGate(t *testing.T) {
	tests := []struct {
		name   string
		from   purchaseorders.Status
		id     func(poID int64) int64
		want   int
		detail string
		field  string
	}{
		{"unknown PO", purchaseorders.StatusUploaded, func(int64) int64 { return 99999999 },
			http.StatusNotFound, "purchase order not found", ""},
		{"not from UPLOADED falls to the database", purchaseorders.StatusPending, func(id int64) int64 { return id },
			http.StatusUnprocessableEntity, "", "status"},
		{"complete data passes", purchaseorders.StatusUploaded, func(id int64) int64 { return id },
			http.StatusNoContent, "", ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx, srv := txServer(t)
			_, poID := poAt(t, tx, tc.from)
			res := doJSON(t, srv, http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/status", tc.id(poID)),
				purchaseorders.ChangeStatusRequest{Status: purchaseorders.StatusOnProgress})
			defer res.Body.Close()
			require.Equal(t, tc.want, res.StatusCode)
			if tc.want == http.StatusNoContent {
				po, err := purchaseorders.NewRepo(tx, testutil.Store(t)).GetByID(ctx, poID)
				require.NoError(t, err)
				assert.Equal(t, purchaseorders.StatusOnProgress, po.Status)
				return
			}
			p := readProblem(t, res)
			if tc.detail != "" {
				assert.Equal(t, tc.detail, p.Detail)
			}
			if tc.field != "" {
				assert.NotEmpty(t, p.Fields[tc.field])
			}
		})
	}
}

// History and removal validate input.
func TestHandler_HistoryAndRemoveFile_Refusals(t *testing.T) {
	tests := []struct {
		name   string
		method string
		path   string
		want   int
		detail string
	}{
		{"history bad id", http.MethodGet, "/purchase-orders/abc/history", http.StatusBadRequest, "invalid id"},
		{"readiness bad id", http.MethodGet, "/purchase-orders/abc/readiness", http.StatusBadRequest, "invalid id"},
		{"history unknown", http.MethodGet, "/purchase-orders/99999999/history",
			http.StatusNotFound, "purchase order not found"},
		{"remove bad id", http.MethodDelete, "/purchase-orders/abc/file", http.StatusBadRequest, "invalid id"},
		{"remove unknown", http.MethodDelete, "/purchase-orders/99999999/file",
			http.StatusNotFound, "purchase order not found"},
	}
	_, _, srv := txServer(t)
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			res := doJSON(t, srv, tc.method, tc.path, nil)
			defer res.Body.Close()
			require.Equal(t, tc.want, res.StatusCode)
			assert.Equal(t, tc.detail, readProblem(t, res).Detail)
		})
	}
}

// Database failures are generic 500s.
func TestHandler_DatabaseFaults(t *testing.T) {
	file := purchaseorders.UpdateFileRequest{FileName: "po.pdf", FileSize: 1, ObjectKey: "po/1/1-po.pdf"}
	tests := []struct {
		name   string
		method string
		path   string
		body   any
	}{
		{"list items", http.MethodGet, "/purchase-orders/1/items", nil},
		{"export", http.MethodGet, "/purchase-orders/export.xlsx", nil},
		{"history", http.MethodGet, "/purchase-orders/1/history", nil},
		{"readiness", http.MethodGet, "/purchase-orders/1/readiness", nil},
		{"remove file", http.MethodDelete, "/purchase-orders/1/file", nil},
		{"notes", http.MethodPatch, "/purchase-orders/1/notes", purchaseorders.UpdateNotesRequest{Notes: "x"}},
		{"details", http.MethodPatch, "/purchase-orders/1/details",
			purchaseorders.UpdateDetailsRequest{PoNumber: "PO/1", PoDate: "2026-01-15"}},
		{"items", http.MethodPut, "/purchase-orders/1/items", itemsAt("1000")},
		{"start work", http.MethodPatch, "/purchase-orders/1/status",
			purchaseorders.ChangeStatusRequest{Status: purchaseorders.StatusOnProgress}},
		{"attach", http.MethodPatch, "/purchase-orders/1/file", file},
	}
	srv := execServer(t, testutil.FakeExec{}, "")
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			res := testutil.DoJSON(t, srv, tc.method, tc.path, tc.body, map[string]string{"If-Match": "0"})
			defer res.Body.Close()
			require.Equal(t, http.StatusInternalServerError, res.StatusCode)
			assert.Equal(t, "internal server error", readProblem(t, res).Detail)
		})
	}
}

// Later query failures are 500s.
func TestHandler_SecondQueryFaults(t *testing.T) {
	tests := []struct {
		name   string
		from   purchaseorders.Status
		method string
		suffix string
		body   func(poID int64) any
	}{
		{"attach after the owner check", purchaseorders.StatusPending, http.MethodPatch, "/file",
			func(poID int64) any { return ownedPOFile(poID) }},
		{"readiness after the status read", purchaseorders.StatusOnProgress, http.MethodGet, "/readiness",
			func(int64) any { return nil }},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			_, tx := testutil.BeginTx(t)
			_, poID := poAt(t, tx, tc.from)
			srv := execServer(t, &testutil.CountingExec{Inner: tx, FailAfter: 1}, "")
			res := doJSON(t, srv, tc.method, fmt.Sprintf("/purchase-orders/%d%s", poID, tc.suffix), tc.body(poID))
			defer res.Body.Close()
			require.Equal(t, http.StatusInternalServerError, res.StatusCode)
			assert.Equal(t, "internal server error", readProblem(t, res).Detail)
		})
	}
}

// Shipping fields keep the line.
func TestHandler_UpdateItems_ShippingLineKept(t *testing.T) {
	addr := "Kapal Uji, Dermaga 3, Tanjung Priok"
	tests := []struct {
		name     string
		address  *string
		days     *int
		cost     *string
		wantCost string // "" means no shipping line
	}{
		{"charge without address", nil, nil, new("75000"), "75000.00"},
		{"charge with blank address", new("   "), nil, new("75000"), "75000.00"},
		{"days without address", nil, new(7), nil, "0.00"},
		{"address alone", &addr, nil, nil, "0.00"},
		{"charge with address", &addr, new(7), new("75000"), "75000.00"},
		{"zero charge alone", nil, nil, new("0"), ""},
		{"nothing", nil, nil, nil, ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx, srv := txServer(t)
			_, poID := acceptedQuotationWithPO(t, tx)
			repo := purchaseorders.NewRepo(tx, testutil.Store(t))
			before, err := repo.GetByID(ctx, poID)
			require.NoError(t, err)

			req := itemsAt("125000")
			req.ShippingAddress, req.ShippingDays, req.ShippingCost = tc.address, tc.days, tc.cost
			res := testutil.DoJSON(t, srv, http.MethodPut, fmt.Sprintf("/purchase-orders/%d/items", poID),
				req, map[string]string{"If-Match": strconv.Itoa(int(before.RowVersion))})
			defer res.Body.Close()
			require.Equal(t, http.StatusOK, res.StatusCode)

			items, err := repo.ListItems(ctx, poID)
			require.NoError(t, err)
			var ship *purchaseorders.PurchaseOrderItem
			for i := range items {
				if items[i].ItemType == "shipping" {
					ship = &items[i]
				}
			}
			if tc.wantCost == "" {
				assert.Nil(t, ship)
				return
			}
			require.NotNil(t, ship)
			assert.Equal(t, tc.wantCost, ship.SellingPrice)
			assert.Equal(t, tc.days, ship.ShippingDays)
		})
	}
}
