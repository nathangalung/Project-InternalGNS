package invoices_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// round corrects the total in a savepoint.
func round(t *testing.T, tx pgx.Tx, invID int64, ifMatch, total string) (int, httperr.Error) {
	t.Helper()
	sp, err := tx.Begin(context.Background())
	require.NoError(t, err)
	raw, err := json.Marshal(invoices.RoundingRequest{Total: total})
	require.NoError(t, err)
	req, err := http.NewRequest(http.MethodPatch, fmt.Sprintf("%s/invoices/%d/rounding", assetServer(t, sp).URL, invID), bytes.NewReader(raw))
	require.NoError(t, err)
	if ifMatch != "" {
		req.Header.Set("If-Match", ifMatch)
	}
	res, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer res.Body.Close()
	var e httperr.Error
	if res.StatusCode != http.StatusNoContent {
		require.NoError(t, json.NewDecoder(res.Body).Decode(&e))
		require.NoError(t, sp.Rollback(context.Background()))
		return res.StatusCode, e
	}
	require.NoError(t, sp.Commit(context.Background()))
	return res.StatusCode, e
}

// A correction keeps number, lines and tax.
func TestRounding(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	id := invoiceOf2Lines(t, tx) // Total 250.000 plus 27.500
	repo := invoices.NewRepo(tx, testutil.Store(t))
	before, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)
	require.Equal(t, "277500.00", *before.Total)
	try := func(total string) (int, httperr.Error) {
		return round(t, tx, id, fmt.Sprint(invoiceVersion(t, tx, id)), total)
	}
	for _, total := range []string{"278500", "276500", "0", "-5", "1.005", "", "seribu"} {
		code, e := try(total)
		assert.Equal(t, http.StatusUnprocessableEntity, code, total)
		assert.Contains(t, e.Fields, "total", total)
	}
	code, _ := try("278499.99")
	require.Equal(t, http.StatusNoContent, code)
	code, _ = try("277499.50")
	require.Equal(t, http.StatusNoContent, code)
	code, _ = try("277499.50")
	require.Equal(t, http.StatusNoContent, code)

	got, err := repo.GetDetail(ctx, id)
	require.NoError(t, err)
	assert.Equal(t, []string{before.InvoiceNo, "277499.50", "-0.50"}, []string{got.InvoiceNo, *got.Total, got.Rounding})
	assert.Equal(t, []string{*before.Dpp, *before.PpnAmount}, []string{*got.Dpp, *got.PpnAmount}, "the faktur is untouched")
	assert.Len(t, got.History, len(before.History)+2, "saving the same total writes nothing")
	assert.Equal(t, "Total disesuaikan dari Rp278.499,99 menjadi Rp277.499,50", *got.History[len(got.History)-1].Note)

	code, _ = round(t, tx, id, "", "277500")
	assert.Equal(t, http.StatusBadRequest, code)
	code, _ = round(t, tx, id, "0", "277500")
	assert.Equal(t, http.StatusConflict, code)
	code, _ = round(t, tx, 999999999, "0", "277500")
	assert.Equal(t, http.StatusNotFound, code)
}

// A filed or paid total stands.
func TestRounding_PaidAndClosed(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	id := invoiceOf2Lines(t, tx)
	repo := invoices.NewRepo(tx, testutil.Store(t))
	_, err := tx.Exec(ctx, `SELECT fn_change_invoice_status($1, 'sent', 1, NULL, NULL, NULL)`, id)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `SELECT fn_invoice_pay($1, $2, NULL, CURRENT_DATE, 277499, 0, NULL, NULL, NULL, 1)`, id, invoiceVersion(t, tx, id))
	require.NoError(t, err)
	try := func(total string) (int, httperr.Error) {
		return round(t, tx, id, fmt.Sprint(invoiceVersion(t, tx, id)), total)
	}
	_, e := try("277498")
	assert.Contains(t, e.Fields["total"], "sudah dibayar Rp277.499")
	code, _ := try("277499")
	require.Equal(t, http.StatusNoContent, code)
	got, err := repo.GetByID(ctx, id)
	require.NoError(t, err)
	assert.Equal(t, invoices.StatusPaid, got.Status, "paid in full now")
	code, e = try("277500")
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	assert.Contains(t, e.Detail, "sebelum invoice dibayar lunas")
}

// A payment in flight stops the correction.
func TestRounding_WaitsForPayment(t *testing.T) {
	ctx := context.Background()
	pool := testutil.Pool(t)
	_, invID := committedInvoice(t, testutil.NewCleaner(t))
	repo := invoices.NewRepo(pool, testutil.Store(t))
	require.NoError(t, repo.ChangeStatus(ctx, invID, move(invoices.StatusSent), seedUserID))
	before, err := repo.GetByID(ctx, invID)
	require.NoError(t, err)

	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	var pid int32
	require.NoError(t, tx.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&pid))
	_, err = tx.Exec(ctx, `SELECT fn_invoice_pay($1, $2, NULL, CURRENT_DATE, $3::numeric, 0, NULL, NULL, NULL, 1)`,
		invID, before.RowVersion, *before.Total)
	require.NoError(t, err)

	done := make(chan error, 1)
	go func() {
		done <- repo.Round(ctx, invID, before.RowVersion, decimal.RequireFromString(*before.Total).Sub(decimal.NewFromInt(1)).String(), seedUserID)
	}()
	require.Eventually(t, func() bool {
		var waiting bool
		_ = pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)))`, pid).Scan(&waiting)
		return waiting
	}, 5*time.Second, 10*time.Millisecond, "the correction waits for the payment")
	require.NoError(t, tx.Commit(ctx))
	require.ErrorIs(t, <-done, invoices.ErrVersionMismatch)

	after, err := repo.GetByID(ctx, invID)
	require.NoError(t, err)
	assert.Equal(t, invoices.StatusPaid, after.Status)
	assert.Equal(t, *before.Total, *after.Total, "never below what was paid")
}
