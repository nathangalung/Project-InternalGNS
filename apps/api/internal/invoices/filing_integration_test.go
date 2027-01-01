package invoices_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/invoices"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// exportedAt reads the stamp.
func exportedAt(t *testing.T, tx pgx.Tx, id int64) *time.Time {
	t.Helper()
	var at *time.Time
	require.NoError(t, tx.QueryRow(context.Background(),
		`SELECT coretax_exported_at FROM invoices WHERE id = $1`, id).Scan(&at))
	return at
}

// The first export is kept, re-downloads change nothing.
func TestCoretaxExport_StampsFirstExport(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, _, invID := deliveredPOWithInvoice(t, tx)
	repo := invoices.NewRepo(tx, testutil.Store(t))

	det, err := repo.GetDetail(ctx, invID)
	require.NoError(t, err)
	assert.Nil(t, det.CoretaxExportedAt)

	rec := exportCoretaxXML(t, tx, invID)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.NotNil(t, exportedAt(t, tx, invID))

	first := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	_, err = tx.Exec(ctx, `UPDATE invoices SET coretax_exported_at = $2 WHERE id = $1`, invID, first)
	require.NoError(t, err)
	rec = exportCoretaxXML(t, tx, invID)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.True(t, first.Equal(*exportedAt(t, tx, invID)), "second export keeps the first time")

	det, err = repo.GetDetail(ctx, invID)
	require.NoError(t, err)
	require.NotNil(t, det.CoretaxExportedAt)
	assert.True(t, first.Equal(*det.CoretaxExportedAt))
	listed, err := repo.List(ctx, invoices.ListFilter{Q: det.InvoiceNo, Limit: 10})
	require.NoError(t, err)
	require.Len(t, listed.Rows, 1)
	require.NotNil(t, listed.Rows[0].CoretaxExportedAt)
}

// A refused export stamps nothing.
func TestCoretaxExport_RefusalStampsNothing(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	_, _, invID := deliveredPOWithInvoice(t, tx)
	_, err := tx.Exec(ctx, `UPDATE invoices SET buyer_npwp = NULL WHERE id = $1`, invID)
	require.NoError(t, err)

	rec := exportCoretaxXML(t, tx, invID)
	require.Equal(t, http.StatusUnprocessableEntity, rec.Code)
	assert.Nil(t, exportedAt(t, tx, invID))
}

// The workbook stamps only what it files.
func TestCoretaxXLSX_StampsWhatItFiles(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	require.NoError(t, testutil.ResetCommercialDomain(ctx, tx))
	repo := invoices.NewRepo(tx, testutil.Store(t))
	_, _, live := deliveredPOWithInvoice(t, tx)
	_, _, void := deliveredPOWithInvoice(t, tx)
	require.NoError(t, repo.ChangeStatus(ctx, void, move(invoices.StatusCancelled), seedUserID))

	h := coretaxRouter(t, tx, coretaxSettings, "")
	rec := serve(h, "/invoices/coretax.xlsx?effectiveStatus=draft,cancelled")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.NotNil(t, exportedAt(t, tx, live))
	assert.Nil(t, exportedAt(t, tx, void), "a cancelled invoice is never filed")

	// The web asks before a second export.
	res, err := repo.List(ctx, invoices.ListFilter{CoretaxExported: true, Limit: 10})
	require.NoError(t, err)
	require.Len(t, res.Rows, 1)
	assert.Equal(t, live, res.Rows[0].ID)

	// A Pengganti names its exported predecessor.
	require.NoError(t, repo.ChangeStatus(ctx, live, move(invoices.StatusCancelled), seedUserID))
	res, err = repo.List(ctx, invoices.ListFilter{CoretaxExported: true, Limit: 10})
	require.NoError(t, err)
	assert.Empty(t, res.Rows, "a cancelled invoice is not exported again")
	replacement, err := repo.Replace(ctx, live, seedUserID)
	require.NoError(t, err)
	assert.NotNil(t, replacement.FiledPredecessorNo)
	assert.Nil(t, replacement.CoretaxExportedAt)
	assert.False(t, replacement.FiledPredecessorBuyerChanged)
	// A second export names it too.
	require.NoError(t, repo.ChangeStatus(ctx, replacement.ID, move(invoices.StatusCancelled), seedUserID))
	_, err = tx.Exec(ctx, `UPDATE company_client SET address = 'Jl. Pindah No. 1'
		WHERE id = (SELECT company_client_id FROM invoices WHERE id = $1)`, live)
	require.NoError(t, err)
	second, err := repo.Replace(ctx, replacement.ID, seedUserID)
	require.NoError(t, err)
	require.NotNil(t, second.FiledPredecessorNo)
	assert.Equal(t, *replacement.ReplacesInvoiceNo, *second.FiledPredecessorNo)
	assert.True(t, second.FiledPredecessorBuyerChanged)
	other, err := repo.Replace(ctx, void, seedUserID)
	require.NoError(t, err)
	assert.Nil(t, other.FiledPredecessorNo)
}

// Cancelled without a Pengganti stays counted.
func TestSummary_AwaitingReplacement(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	require.NoError(t, testutil.ResetCommercialDomain(ctx, tx))
	repo := invoices.NewRepo(tx, testutil.Store(t))
	h := invoices.NewHandler(repo, nil)
	_, _, first := deliveredPOWithInvoice(t, tx)
	deliveredPOWithInvoice(t, tx)

	awaiting := func() (int64, []int64) {
		t.Helper()
		s, err := repo.Summary(ctx)
		require.NoError(t, err)
		rec := httptest.NewRecorder()
		h.List(rec, httptest.NewRequest(http.MethodGet,
			"/invoices/?awaitingReplacement=true&effectiveStatus=cancelled", nil))
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var rows []invoices.Invoice
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &rows))
		ids := make([]int64, 0, len(rows))
		for _, r := range rows {
			ids = append(ids, r.ID)
		}
		assert.Equal(t, strconv.Itoa(len(ids)), rec.Header().Get("X-Total-Count"))
		return s.AwaitingReplacement, ids
	}

	n, ids := awaiting()
	assert.Zero(t, n)
	assert.Empty(t, ids)

	require.NoError(t, repo.ChangeStatus(ctx, first, move(invoices.StatusCancelled), seedUserID))
	n, ids = awaiting()
	assert.Equal(t, int64(1), n)
	assert.Equal(t, []int64{first}, ids)

	replacement, err := repo.Replace(ctx, first, seedUserID)
	require.NoError(t, err)
	n, ids = awaiting()
	assert.Zero(t, n, "a live Pengganti clears the queue")
	assert.Empty(t, ids)

	// Only the newest cancelled invoice is listed.
	require.NoError(t, repo.ChangeStatus(ctx, replacement.ID, move(invoices.StatusCancelled), seedUserID))
	n, ids = awaiting()
	assert.Equal(t, int64(1), n)
	assert.Equal(t, []int64{replacement.ID}, ids)
}

// A filed invoice keeps its attachment.
func TestAttachment_FiledInvoiceRefuses(t *testing.T) {
	cases := []struct {
		name   string
		path   []invoices.Status
		status int
	}{
		{name: "draft", status: http.StatusNoContent},
		{name: "sent", path: []invoices.Status{invoices.StatusSent}, status: http.StatusNoContent},
		{name: "paid", path: []invoices.Status{invoices.StatusSent, invoices.StatusPaid}, status: http.StatusConflict},
		{name: "cancelled", path: []invoices.Status{invoices.StatusCancelled}, status: http.StatusConflict},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			_, _, invID := deliveredPOWithInvoice(t, tx)
			repo := invoices.NewRepo(tx, testutil.Store(t))
			for _, s := range tc.path {
				require.NoError(t, repo.ChangeStatus(ctx, invID, move(s), seedUserID))
			}
			srv := assetServer(t, tx)
			id := strconv.FormatInt(invID, 10)
			key := "invoices/" + id + "/1700000000-faktur.pdf"
			code, body := call(t, srv, http.MethodPatch, "/invoices/"+id+"/attachment", map[string]string{"objectKey": key})
			require.Equal(t, tc.status, code, body)
			if tc.status == http.StatusConflict {
				assert.Equal(t, "Lampiran invoice yang sudah lunas atau dibatalkan tidak dapat diubah.", body["detail"])
			}
		})
	}

	ctx, tx := testutil.BeginTx(t)
	err := invoices.NewRepo(tx, testutil.Store(t)).UpdateAttachment(ctx, 0, "invoices/0/x.pdf", seedUserID)
	assert.ErrorIs(t, err, invoices.ErrNotFound)
}

// proofServer mounts invoices as role with proofs.
func proofServer(t *testing.T, tx pgx.Tx, role string, proofs invoices.ProofStore) *httptest.Server {
	t.Helper()
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			ctx := deps.WithUserRole(deps.WithUserID(req.Context(), seedUserID), role)
			next.ServeHTTP(w, req.WithContext(ctx))
		})
	})
	r.Mount("/invoices", invoices.RoutesWithProofs(deps.Deps{Pool: tx, Queries: testutil.Store(t)}, proofs))
	srv := httptest.NewServer(r)
	t.Cleanup(srv.Close)
	return srv
}

// wibDay is a WIB calendar day.
func wibDay(offset int) time.Time {
	y, m, d := time.Now().In(time.FixedZone("WIB", 7*3600)).Date()
	return time.Date(y, m, d+offset, 0, 0, 0, 0, time.FixedZone("WIB", 7*3600))
}

// Lunas takes a day, never ahead or before issue.
func TestChangeStatus_PaidDate(t *testing.T) {
	day := func(n int) *time.Time { d := wibDay(n); return &d }
	cases := []struct {
		name    string
		target  invoices.Status
		paid    *time.Time
		status  int
		field   string
		wantDay time.Time
	}{
		{name: "today by default", target: invoices.StatusPaid, status: http.StatusNoContent, wantDay: wibDay(0)},
		{name: "an earlier day", target: invoices.StatusPaid, paid: day(-3), status: http.StatusNoContent, wantDay: wibDay(-3)},
		{name: "the invoice day", target: invoices.StatusPaid, paid: day(-10), status: http.StatusNoContent, wantDay: wibDay(-10)},
		{name: "tomorrow", target: invoices.StatusPaid, paid: day(1), status: http.StatusUnprocessableEntity, field: "Tanggal pembayaran tidak boleh setelah hari ini."},
		{name: "before the invoice", target: invoices.StatusPaid, paid: day(-11), status: http.StatusUnprocessableEntity, field: "Tanggal pembayaran tidak boleh sebelum tanggal invoice."},
		{name: "only with paid", target: invoices.StatusCancelled, paid: day(-3), status: http.StatusUnprocessableEntity, field: "Tanggal pembayaran hanya diisi saat invoice ditandai Dibayar."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			_, _, invID := deliveredPOWithInvoice(t, tx)
			repo := invoices.NewRepo(tx, testutil.Store(t))
			require.NoError(t, repo.ChangeStatus(ctx, invID, move(invoices.StatusSent), seedUserID))
			_, err := tx.Exec(ctx, `UPDATE invoices SET invoice_date = CURRENT_DATE - 10 WHERE id = $1`, invID)
			require.NoError(t, err)

			srv := proofServer(t, tx, roles.Superadmin, nil)
			req := move(tc.target)
			req.PaidDate = tc.paid
			res := doJSON(t, srv, http.MethodPatch, "/invoices/"+strconv.FormatInt(invID, 10)+"/status", req)
			defer res.Body.Close()
			require.Equal(t, tc.status, res.StatusCode)
			if tc.field != "" {
				var p httperr.Error
				require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
				assert.Equal(t, map[string]string{"paidDate": tc.field}, p.Fields)
				return
			}
			var paidDay string
			var midnight bool
			require.NoError(t, tx.QueryRow(ctx, `
				SELECT (paid_at AT TIME ZONE 'Asia/Jakarta')::date::text,
				       (paid_at AT TIME ZONE 'Asia/Jakarta')::time = '00:00'
				FROM invoices WHERE id = $1`, invID).Scan(&paidDay, &midnight))
			assert.Equal(t, tc.wantDay.Format(time.DateOnly), paidDay)
			assert.True(t, midnight, "stored at WIB midnight")

			// A retry with the same day is a no-op.
			res = doJSON(t, srv, http.MethodPatch, "/invoices/"+strconv.FormatInt(invID, 10)+"/status", req)
			defer res.Body.Close()
			assert.Equal(t, http.StatusNoContent, res.StatusCode)
			other := wibDay(-5)
			req.PaidDate = &other
			res = doJSON(t, srv, http.MethodPatch, "/invoices/"+strconv.FormatInt(invID, 10)+"/status", req)
			defer res.Body.Close()
			if !tc.wantDay.Equal(other) {
				assert.Equal(t, http.StatusUnprocessableEntity, res.StatusCode, "another day is refused")
			}
		})
	}
}

// Finance input attaches proof, heads may not.
func TestChangeStatus_FinanceInputNeedsProof(t *testing.T) {
	cases := []struct {
		name   string
		role   string
		proof  bool
		status int
	}{
		{name: "finance input without proof", role: roles.FinanceInput, status: http.StatusUnprocessableEntity},
		{name: "finance input with proof", role: roles.FinanceInput, proof: true, status: http.StatusNoContent},
		{name: "finance head without proof", role: roles.Finance, status: http.StatusNoContent},
		{name: "superadmin without proof", role: roles.Superadmin, status: http.StatusNoContent},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, tx := testutil.BeginTx(t)
			_, _, invID := deliveredPOWithInvoice(t, tx)
			require.NoError(t, invoices.NewRepo(tx, testutil.Store(t)).ChangeStatus(ctx, invID, move(invoices.StatusSent), seedUserID))
			id := strconv.FormatInt(invID, 10)
			key := "invoices/" + id + "/payment/1700000000-bukti.pdf"
			srv := proofServer(t, tx, tc.role, &fakeProofs{keys: map[string]bool{key: true}})
			req := move(invoices.StatusPaid)
			if tc.proof {
				req.PaymentProofKey = &key
			}
			res := doJSON(t, srv, http.MethodPatch, "/invoices/"+id+"/status", req)
			defer res.Body.Close()
			require.Equal(t, tc.status, res.StatusCode)
			if tc.status == http.StatusUnprocessableEntity {
				var p httperr.Error
				require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
				assert.Equal(t, map[string]string{
					"paymentProofKey": "Lampirkan bukti pembayaran untuk mencatat pembayaran invoice.",
				}, p.Fields)
			}
		})
	}
}
