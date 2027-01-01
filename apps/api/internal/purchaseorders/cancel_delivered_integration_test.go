package purchaseorders_test

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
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
		"same line twice": {func(r *purchaseorders.CancelDeliveredRequest) {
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
	assert.Equal(t, "cancellation-report.pdf", down.FileName)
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

// Old paid invoices stay refundable.
func TestRepo_CancelDelivered_RecordsMissingPayment(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, id := poAt(t, tx, purchaseorders.StatusDelivered)
	var inv int64
	var total, paidOn string
	require.NoError(t, tx.QueryRow(ctx, `UPDATE invoices SET status = 'paid', paid_at = NOW() - interval '40 days',
		payment_proof_key = 'invoices/1/payment/bukti.pdf'
		WHERE po_id = $1 RETURNING id, total::text, (paid_at::date)::text`, id).Scan(&inv, &total, &paidOn))
	var v int32
	require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM purchase_orders WHERE id = $1`, id).Scan(&v))
	require.NoError(t, purchaseorders.NewRepo(tx, testutil.Store(t)).CancelDelivered(ctx, id, v,
		purchaseorders.CancelDeliveredRequest{Reason: "Klien batal", DocumentKey: fmt.Sprintf("po/%d/cancel/berita.pdf", id)}, seedUserID))

	var held, day, note, proof string
	require.NoError(t, tx.QueryRow(ctx, `SELECT fn_invoice_held_amount($1)::text, entry_date::text, description, COALESCE(proof_key, '')
		FROM cash_entries WHERE invoice_id = $1`, inv).Scan(&held, &day, &note, &proof))
	assert.Equal(t, total, held)
	assert.Equal(t, paidOn, day)
	assert.Contains(t, note, "Pembayaran INV-")
	assert.Equal(t, "invoices/1/payment/bukti.pdf", proof)
	require.NoError(t, tx.QueryRow(ctx, `SELECT row_version FROM invoices WHERE id = $1`, inv).Scan(&v))
	_, err := tx.Exec(ctx, `SELECT fn_invoice_refund($1, $2, NULL, CURRENT_DATE, $3::numeric, NULL, NULL, 1)`, inv, v, total)
	require.NoError(t, err, "the whole payment can go back")
}

// A new Pengganti stops cancelling.
func TestRepo_CancelDelivered_RefusedOnceReplaced(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	id := committedPO(t, pool, func(tx pgx.Tx) int64 {
		po := completePOInProgress(t, tx)
		reachStatus(t, tx, po, purchaseorders.StatusDelivered)
		_, err := tx.Exec(ctx, `SELECT fn_change_invoice_status(id, 'cancelled', 1, 'Salah data') FROM invoices WHERE po_id = $1`, po)
		require.NoError(t, err)
		return po
	})
	var v int32
	require.NoError(t, pool.QueryRow(ctx, `SELECT row_version FROM purchase_orders WHERE id = $1`, id).Scan(&v))
	held, pid := holder(t, pool)
	_, err := held.Exec(ctx, `SELECT fn_replace_invoice(id, 1) FROM invoices WHERE po_id = $1`, id)
	require.NoError(t, err)

	done := make(chan error, 1)
	go func() {
		done <- purchaseorders.NewRepo(pool, testutil.Store(t)).CancelDelivered(ctx, id, v,
			purchaseorders.CancelDeliveredRequest{Reason: "Klien batal", DocumentKey: fmt.Sprintf("po/%d/cancel/berita.pdf", id)}, seedUserID)
	}()
	require.Eventually(t, func() bool {
		var waiting bool
		_ = pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
		return waiting
	}, 5*time.Second, 10*time.Millisecond, "the cancel waits for the Pengganti")
	require.NoError(t, held.Commit(ctx))
	require.ErrorIs(t, <-done, purchaseorders.ErrVersionMismatch)
	var status string
	require.NoError(t, pool.QueryRow(ctx, `SELECT status FROM purchase_orders WHERE id = $1`, id).Scan(&status))
	assert.Equal(t, "DELIVERED", status)
}

// A payment in flight is kept once.
func TestRepo_CancelDelivered_WaitsForPayment(t *testing.T) {
	pool := testutil.Pool(t)
	ctx := context.Background()
	id := committedPO(t, pool, func(tx pgx.Tx) int64 {
		po := completePOInProgress(t, tx)
		reachStatus(t, tx, po, purchaseorders.StatusDelivered)
		_, err := tx.Exec(ctx, `SELECT fn_change_invoice_status(id, 'sent', 1) FROM invoices WHERE po_id = $1`, po)
		require.NoError(t, err)
		return po
	})
	var v int32
	require.NoError(t, pool.QueryRow(ctx, `SELECT row_version FROM purchase_orders WHERE id = $1`, id).Scan(&v))
	held, pid := holder(t, pool)
	var total string
	require.NoError(t, held.QueryRow(ctx, `SELECT total::text FROM invoices WHERE po_id = $1`, id).Scan(&total))
	_, err := held.Exec(ctx, `SELECT fn_invoice_pay(id, row_version, NULL, CURRENT_DATE, total, 0, NULL, NULL, NULL, 1)
		FROM invoices WHERE po_id = $1`, id)
	require.NoError(t, err)

	done := make(chan error, 1)
	go func() {
		done <- purchaseorders.NewRepo(pool, testutil.Store(t)).CancelDelivered(ctx, id, v,
			purchaseorders.CancelDeliveredRequest{Reason: "Klien batal", DocumentKey: fmt.Sprintf("po/%d/cancel/berita.pdf", id)}, seedUserID)
	}()
	require.Eventually(t, func() bool {
		var waiting bool
		_ = pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
		return waiting
	}, 5*time.Second, 10*time.Millisecond, "the cancel waits for the payment")
	require.NoError(t, held.Commit(ctx))
	require.NoError(t, <-done)

	var entries int
	var owed, from string
	require.NoError(t, pool.QueryRow(ctx, `SELECT fn_invoice_held_amount(i.id)::text,
		(SELECT COUNT(*) FROM cash_entries WHERE invoice_id = i.id),
		(SELECT from_status FROM invoice_status_history WHERE invoice_id = i.id AND to_status = 'cancelled')
		FROM invoices i WHERE po_id = $1`, id).Scan(&owed, &entries, &from))
	assert.Equal(t, total, owed, "the client gets it all back")
	assert.Equal(t, 1, entries)
	assert.Equal(t, "paid", from, "the history starts from the payment")
}
