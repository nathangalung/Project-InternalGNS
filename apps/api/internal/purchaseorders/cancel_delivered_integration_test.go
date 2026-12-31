package purchaseorders_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchaseorders"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Every refused cancel leaves the PO delivered.
func TestHandler_CancelDelivered(t *testing.T) {
	ctx, tx, srv := txServer(t)
	_, id := poAt(t, tx, purchaseorders.StatusDelivered)
	doc := fmt.Sprintf("po/%d/cancel/1700000000-berita.pdf", id)
	version := func() string {
		var v int32
		require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM purchase_orders WHERE id = $1`, id).Scan(&v))
		return fmt.Sprint(v)
	}
	send := func(po int64, ifMatch string, in any) (int, problem) {
		headers := map[string]string{}
		if ifMatch != "" {
			headers["If-Match"] = ifMatch
		}
		_, err := tx.Exec(ctx, `SAVEPOINT try`)
		require.NoError(t, err)
		res := testutil.DoJSON(t, srv, http.MethodPost, fmt.Sprintf("/purchase-orders/%d/cancel-delivered", po), in, headers)
		defer func() { _ = res.Body.Close() }()
		if res.StatusCode == http.StatusNoContent {
			return res.StatusCode, problem{}
		}
		_, err = tx.Exec(ctx, `ROLLBACK TO SAVEPOINT try`)
		require.NoError(t, err)
		return res.StatusCode, readProblem(t, res)
	}
	good := func() purchaseorders.CancelDeliveredRequest {
		return purchaseorders.CancelDeliveredRequest{Reason: "Klien batal", DocumentKey: doc}
	}
	long := strings.Repeat("a", 501)
	for name, c := range map[string]struct {
		change func(*purchaseorders.CancelDeliveredRequest)
		field  string
	}{
		"no reason":        {func(r *purchaseorders.CancelDeliveredRequest) { r.Reason = " " }, "reason"},
		"long reason":      {func(r *purchaseorders.CancelDeliveredRequest) { r.Reason = long }, "reason"},
		"long refund note": {func(r *purchaseorders.CancelDeliveredRequest) { r.RefundNote = &long }, "refundNote"},
		"no document":      {func(r *purchaseorders.CancelDeliveredRequest) { r.DocumentKey = "" }, "documentKey"},
		"the PO's own file": {func(r *purchaseorders.CancelDeliveredRequest) {
			r.DocumentKey = fmt.Sprintf("po/%d/1700000000-po.pdf", id)
		}, "documentKey"},
		"a program": {func(r *purchaseorders.CancelDeliveredRequest) { r.DocumentKey = fmt.Sprintf("po/%d/cancel/x.exe", id) }, "documentKey"},
		"a stranger's line": {func(r *purchaseorders.CancelDeliveredRequest) {
			r.Returns = []purchaseorders.CancelReturn{{PurchaseLineID: 999999999, RefundAmount: "1"}}
		}, "returns[0].purchaseLineId"},
		"one line twice": {func(r *purchaseorders.CancelDeliveredRequest) {
			r.Returns = []purchaseorders.CancelReturn{{PurchaseLineID: 1, RefundAmount: "1"}, {PurchaseLineID: 1, RefundAmount: "1"}}
		}, "returns[1].purchaseLineId"},
		"a negative refund": {func(r *purchaseorders.CancelDeliveredRequest) {
			r.Returns = []purchaseorders.CancelReturn{{PurchaseLineID: 1, RefundAmount: "-1"}}
		}, "returns[0].refundAmount"},
	} {
		in := good()
		c.change(&in)
		code, p := send(id, version(), in)
		assert.Equal(t, http.StatusUnprocessableEntity, code, name)
		assert.Contains(t, p.Fields, c.field, name)
	}
	code, _ := send(id, "", good())
	assert.Equal(t, http.StatusBadRequest, code)
	code, _ = send(id, version(), "not a cancel")
	assert.Equal(t, http.StatusBadRequest, code)
	code, p := send(id, "-1", good())
	assert.Equal(t, http.StatusConflict, code)
	assert.Equal(t, "version_conflict", p.Code)
	other := good()
	other.DocumentKey = "po/999999999/cancel/berita.pdf"
	code, _ = send(999999999, "0", other)
	assert.Equal(t, http.StatusNotFound, code)
	_, running := poAt(t, tx, purchaseorders.StatusOnProgress)
	other.DocumentKey = fmt.Sprintf("po/%d/cancel/berita.pdf", running)
	var v int32
	require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM purchase_orders WHERE id = $1`, running).Scan(&v))
	code, p = send(running, fmt.Sprint(v), other)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	assert.Contains(t, p.Detail+p.Fields["status"], "sudah dikirim")

	in, note := good(), " Uang kembali 30 hari "
	in.RefundNote = &note
	code, p = send(id, version(), in)
	require.Equal(t, http.StatusNoContent, code, p.Detail)
	repo := purchaseorders.NewRepo(tx, testutil.Store(t))
	po, err := repo.GetByID(ctx, id)
	require.NoError(t, err)
	assert.Equal(t, purchaseorders.StatusCancelled, po.Status)
	assert.Equal(t, doc, *po.CancelDocKey)
	assert.Equal(t, "Uang kembali 30 hari", *po.CancelRefundNote)
	res := testutil.DoJSON(t, srv, http.MethodGet, fmt.Sprintf("/purchase-orders/%d/cancel-document/download-url", id), nil, nil)
	var down struct{ DownloadURL, FileName string }
	readJSON(t, res, &down)
	require.NoError(t, res.Body.Close())
	assert.Contains(t, down.DownloadURL, "berita.pdf")
	assert.Equal(t, "berita-acara.pdf", down.FileName)
	var bill string
	require.NoError(t, tx.QueryRow(ctx, `SELECT status FROM invoices WHERE po_id = $1`, id).Scan(&bill))
	assert.Equal(t, "cancelled", bill)
	code, _ = send(id, version(), good())
	assert.Equal(t, http.StatusUnprocessableEntity, code, "only once")
}

// The document must have been uploaded.
func TestHandler_CancelDelivered_ObjectMustExist(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	_, id := poAt(t, tx, purchaseorders.StatusDelivered)
	srv := objectsServer(t, tx, &fakeObjects{})
	res := testutil.DoJSON(t, srv, http.MethodPost, fmt.Sprintf("/purchase-orders/%d/cancel-delivered", id),
		purchaseorders.CancelDeliveredRequest{Reason: "Batal", DocumentKey: fmt.Sprintf("po/%d/cancel/berita.pdf", id)},
		map[string]string{"If-Match": "1"})
	defer func() { _ = res.Body.Close() }()
	assert.Contains(t, readProblem(t, res).Fields, "documentKey")
}
