package invoices_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"github.com/jackc/pgx/v5"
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
	id := twoLineInvoice(t, tx) // 250.000 plus 27.500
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
	id := twoLineInvoice(t, tx)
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
