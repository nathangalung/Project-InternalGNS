package purchaseorders_test

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/xuri/excelize/v2"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// The Label file opens with the PO's lines.
func TestHandler_ExportLabels(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	po, _ := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
		{Name: "Label Uji", Qty: "3", Price: "2000", Cost: "1000"},
	}, "5000")
	h := purchaseorders.NewHandler(purchaseorders.NewRepo(tx, testutil.Store(t)), nil)
	get := func(id string) (int, http.Header, []byte) {
		r := chi.NewRouter()
		r.Get("/{id}", h.ExportLabels)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/"+id, nil))
		return rec.Code, rec.Header(), rec.Body.Bytes()
	}
	code, header, raw := get(fmt.Sprint(po))
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, `attachment; filename="Label.xlsx"`, header.Get("Content-Disposition"), "no PO number yet")
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	require.NoError(t, err)
	rows, err := f.GetRows("Label")
	require.NoError(t, err)
	require.Len(t, rows, 2, "shipping has no label")
	assert.Equal(t, []string{"No.", "Nama Item", "Qty", "Satuan", "PO Ref."}, rows[0])
	assert.Equal(t, "Label Uji", rows[1][1])

	testutil.EnterPONumber(t, ctx, tx, po)
	_, header, _ = get(fmt.Sprint(po))
	assert.Contains(t, header.Get("Content-Disposition"), `filename="Label_`)
	code, _, _ = get("x")
	assert.Equal(t, http.StatusBadRequest, code)
	code, _, _ = get("999999999")
	assert.Equal(t, http.StatusNotFound, code)

	half := purchaseorders.NewHandler(purchaseorders.NewRepo(&testutil.CountingExec{Inner: tx, FailAfter: 1}, testutil.Store(t)), nil)
	r := chi.NewRouter()
	r.Get("/{id}", half.ExportLabels)
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/%d", po), nil))
	assert.Equal(t, http.StatusInternalServerError, rec.Code, "the lines cannot be read")

	srv := testutil.FaultyServer(t, 1, func(r chi.Router, d deps.Deps) {
		r.Mount("/purchase-orders", purchaseorders.Routes(d))
	})
	res, err := srv.Client().Get(srv.URL + "/purchase-orders/1/labels.xlsx")
	require.NoError(t, err)
	defer func() { _ = res.Body.Close() }()
	assert.Equal(t, http.StatusInternalServerError, res.StatusCode)
}
