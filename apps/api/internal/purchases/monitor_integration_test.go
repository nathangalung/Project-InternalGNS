package purchases_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/storage"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// fileServer adds storage and templates.
func fileServer(t testing.TB, exec db.Executor, objects deps.ObjectStore, root string) *httptest.Server {
	t.Helper()
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			next.ServeHTTP(w, req.WithContext(deps.WithUserID(req.Context(), seedUser)))
		})
	})
	r.Mount("/purchases", purchases.Routes(deps.Deps{
		Pool: exec, Queries: testutil.Store(t), Storage: &storage.Client{}, Objects: objects, TemplatesRoot: root,
	}))
	srv := httptest.NewServer(r)
	t.Cleanup(srv.Close)
	return srv
}

// day shifts today in WIB.
func day(t testing.TB, ctx context.Context, exec db.Executor, shift int) string {
	t.Helper()
	var d string
	require.NoError(t, exec.QueryRow(ctx, `SELECT (CURRENT_DATE + $1::int)::text`, shift).Scan(&d))
	return d
}

// due builds a nota with Perkiraan Tiba.
func due(date, expected string, lines ...purchases.LineInput) purchases.Input {
	in := purchaseInput(testutil.SeedVendorID, date, "0", lines...)
	in.ExpectedDate = &expected
	return in
}

// rowText is "no status qty".
func rowText(rows []purchases.MonitorRow) []string {
	out := make([]string, len(rows))
	for i, r := range rows {
		out[i] = fmt.Sprintf("%d %s %s", r.LineNumber, r.StatusLabel, dec(r.Qty))
	}
	return out
}

func moveTo(t *testing.T, ctx context.Context, q db.Executor, r *purchases.Repo, id int64, to purchases.Status) {
	t.Helper()
	if to == purchases.StatusReceived {
		_, err := attachReceipt(ctx, q, id)
		require.NoError(t, err)
	}
	p, err := r.Get(ctx, id)
	require.NoError(t, err)
	reason := "Uji"
	require.NoError(t, r.ChangeStatus(ctx, id, p.RowVersion, purchases.StatusInput{To: to, Reason: &reason}, seedUser))
}

// Late only while still open.
func TestLate_FollowsExpectedDate(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	r := repoOf(t, tx)
	item := newItem(t, ctx, tx, "goods")
	past, yesterday, today := day(t, ctx, tx, -5), day(t, ctx, tx, -1), day(t, ctx, tx, 0)
	for _, c := range []struct {
		name, expected string
		status         purchases.Status
		label          string
	}{
		{"past", yesterday, purchases.StatusOrdered, "Terlambat"},
		{"past while shipped", yesterday, purchases.StatusShipped, "Terlambat"},
		{"due today", today, purchases.StatusOrdered, "Dipesan"},
		{"shipped on time", today, purchases.StatusShipped, "Dikirim"},
		{"arrived", yesterday, purchases.StatusReceived, "Diterima"},
		{"cancelled", yesterday, purchases.StatusCancelled, "Dibatalkan"},
	} {
		t.Run(c.name, func(t *testing.T) {
			id, err := r.Save(ctx, 0, 0, due(past, c.expected, line(item, "1", "1", 0)), seedUser)
			require.NoError(t, err)
			moveTo(t, ctx, tx, r, id, c.status)
			p, err := r.Get(ctx, id)
			require.NoError(t, err)
			assert.Equal(t, c.label, p.StatusLabel)
			assert.Equal(t, c.label == "Terlambat", p.Late)
			assert.Equal(t, c.status, p.Status)
			assert.Equal(t, c.expected, *p.ExpectedDate)
			// The filter follows the label.
			for _, s := range []string{"late", string(c.status)} {
				rows, _, err := r.List(ctx, purchases.ListFilter{Q: p.PurchaseNo, Statuses: []string{s}, Limit: 5})
				require.NoError(t, err)
				assert.Equal(t, (s == "late") == p.Late, len(rows) == 1, s)
			}
		})
	}
}

func TestSave_ExpectedDate(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	item := newItem(t, ctx, tx, "goods")
	for bad, msg := range map[string]string{
		"2026-11-30": "Perkiraan tiba tidak boleh sebelum tanggal pembelian.",
		"besok":      "Perkiraan tiba harus tanggal yang benar.",
	} {
		code, prob := call(t, srv, http.MethodPost, "/purchases", due("2026-12-01", bad, line(item, "1", "1", 0)), nil, nil)
		assert.Equal(t, http.StatusUnprocessableEntity, code)
		assert.Equal(t, msg, prob.Fields["expectedDate"])
	}
	var p purchases.Purchase
	code, prob := call(t, srv, http.MethodPost, "/purchases", due("2026-12-01", "2026-12-01", line(item, "1", "1", 0)), nil, &p)
	require.Equal(t, http.StatusCreated, code, prob.Detail)
	// A shipped nota stays editable.
	moveTo(t, ctx, tx, repoOf(t, tx), p.ID, purchases.StatusShipped)
	v, err := versionOf(ctx, tx, p.ID)
	require.NoError(t, err)
	in := purchaseInput(testutil.SeedVendorID, "2026-12-01", "500", line(item, "2", "7", 0))
	var got purchases.Purchase
	code, prob = call(t, srv, http.MethodPut, path(p.ID, ""), in, &v, &got)
	require.Equal(t, http.StatusOK, code, prob.Detail)
	assert.Equal(t, purchases.StatusShipped, got.Status)
	assert.Nil(t, got.ExpectedDate, "a blank date clears it")
}

func TestShipped_CountsAsOrdered(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Kirim Uji", Qty: "5", Price: "2000", Cost: "1000"})
	r := repoOf(t, tx)
	id, err := r.Save(ctx, 0, 0, purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(f.items[0], "7", "1000", f.lines[0])), seedUser)
	require.NoError(t, err)
	for _, to := range []purchases.Status{purchases.StatusShipped, purchases.StatusOrdered, purchases.StatusShipped} {
		moveTo(t, ctx, tx, r, id, to)
		cov, err := r.ByPO(ctx, f.po)
		require.NoError(t, err)
		assert.True(t, sameDec(cov.Lines[0].OrderedQty, "7"), "%s", to)
	}
	moveTo(t, ctx, tx, r, id, purchases.StatusReceived)
	stock, _, err := stockOf(ctx, tx, f.items[0])
	require.NoError(t, err)
	assert.True(t, sameDec(stock, "2"), "the surplus still reaches stock")
}

// Rows follow PO order.
func TestByPO_MonitorRows(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	f := newPO(t, ctx, tx,
		testutil.POLine{Name: "Baris A", Qty: "10", Price: "2000", Cost: "1000"},
		testutil.POLine{Name: "Baris B", Qty: "4", Price: "2000", Cost: "1000"},
		testutil.POLine{Name: "Baris C", Qty: "3", Price: "2000", Cost: "1000"},
		testutil.POLine{Name: "Ongkir D", Kind: "delivery", Qty: "1", Price: "500", Cost: "0"})
	r := repoOf(t, tx)
	past, yesterday := day(t, ctx, tx, -5), day(t, ctx, tx, -1)
	late, err := r.Save(ctx, 0, 0, due(past, yesterday, line(f.items[0], "6", "1000", f.lines[0])), seedUser)
	require.NoError(t, err)
	dropped, err := r.Save(ctx, 0, 0, purchaseInput(testutil.SeedVendorID, past, "0", line(f.items[1], "4", "1000", f.lines[1])), seedUser)
	require.NoError(t, err)
	moveTo(t, ctx, tx, r, dropped, purchases.StatusCancelled)
	part, err := r.Save(ctx, 0, 0, purchaseInput(testutil.SeedVendorID, past, "0", line(f.items[2], "2", "1000", f.lines[2])), seedUser)
	require.NoError(t, err)
	moveTo(t, ctx, tx, r, part, purchases.StatusCancelled)
	amount := "3000"
	testutil.PostStock(t, ctx, tx, f.items[0], "opening", "3", &amount, nil, nil)
	testutil.PostStock(t, ctx, tx, f.items[0], "take", "-3", nil, &f.po, &f.lines[0])

	cov, err := r.ByPO(ctx, f.po)
	require.NoError(t, err)
	assert.Equal(t, []string{
		"1 Terlambat 6", "1 Dari Stok 3", "1 Belum Dipesan 1", "2 Dibatalkan 4", "3 Dibatalkan 2", "3 Belum Dipesan 1",
	}, rowText(cov.Rows))
	assert.Equal(t, late, *cov.Rows[0].PurchaseID)
	assert.Equal(t, dropped, *cov.Rows[3].PurchaseID)
	assert.NotNil(t, cov.Rows[5].VendorName, "the PO's own vendor")
	assert.Empty(t, cov.Lines[1].Sources, "a cancelled nota is no source")
	require.Len(t, cov.Purchases, 3)
	assert.NotEmpty(t, cov.Purchases[0].AllowedTransitions)

	// Bought again, the cancelled row goes.
	again, err := r.Save(ctx, 0, 0, purchaseInput(testutil.SeedVendorID, past, "0", line(f.items[1], "4", "1000", f.lines[1])), seedUser)
	require.NoError(t, err)
	moveTo(t, ctx, tx, r, again, purchases.StatusReceived)
	cov, err = r.ByPO(ctx, f.po)
	require.NoError(t, err)
	assert.Equal(t, "2 Diterima 4", rowText(cov.Rows)[3])

	_, err = r.ByPO(ctx, 999999999)
	assert.ErrorIs(t, err, purchases.ErrNotFound)
}

func TestHandler_ListByPO(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	r := repoOf(t, tx)
	f := newPO(t, ctx, tx,
		testutil.POLine{Name: "Pesan A", Qty: "2", Price: "2000", Cost: "1000"},
		testutil.POLine{Name: "Pesan B", Qty: "2", Price: "2000", Cost: "1000"})
	number := fmt.Sprintf("PO-MONITOR-%d", f.po)
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET po_number = $1 WHERE id = $2`, number, f.po)
	require.NoError(t, err)
	get := func(extra string) []purchases.PoProgress {
		var rows []purchases.PoProgress
		code, prob := call(t, srv, http.MethodGet, "/purchases/by-po?q="+number+extra, nil, nil, &rows)
		require.Equal(t, http.StatusOK, code, prob.Detail)
		return rows
	}
	rows := get("")
	require.Len(t, rows, 1)
	assert.Equal(t, "Perlu Dibeli", rows[0].StateLabel)
	assert.Equal(t, int32(2), rows[0].NeedCount)
	assert.Empty(t, get("-LAIN"))

	past, yesterday := day(t, ctx, tx, -5), day(t, ctx, tx, -1)
	id, err := r.Save(ctx, 0, 0, due(past, yesterday,
		line(f.items[0], "2", "1000", f.lines[0]), line(f.items[1], "2", "1000", f.lines[1])), seedUser)
	require.NoError(t, err)
	rows = get("&state=waiting&late=1")
	require.Len(t, rows, 1)
	assert.Equal(t, "Menunggu Barang", rows[0].StateLabel)
	assert.Equal(t, int32(1), rows[0].LateCount)
	assert.Empty(t, get("&state=need,done"))

	moveTo(t, ctx, tx, r, id, purchases.StatusReceived)
	rows = get("&state=done")
	require.Len(t, rows, 1)
	assert.Equal(t, "Lengkap", rows[0].StateLabel)
	assert.Equal(t, rows[0].LineCount, rows[0].DoneCount)
	assert.Empty(t, get("&late=1"))

	// Old POs show once bought.
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET purchase_tracked = FALSE WHERE id = $1`, f.po)
	require.NoError(t, err)
	assert.Len(t, get(""), 1)
	old := newPO(t, ctx, tx, testutil.POLine{Name: "PO Lama", Qty: "1", Price: "2000", Cost: "1000"})
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET purchase_tracked = FALSE, po_number = $1 WHERE id = $2`, number+"-LAMA", old.po)
	require.NoError(t, err)
	assert.Len(t, get(""), 1)
}

func TestReceiptFile(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := fileServer(t, tx, testutil.StoredObjects{}, "")
	r := repoOf(t, tx)
	id, err := r.Save(ctx, 0, 0, purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(newItem(t, ctx, tx, "goods"), "1", "1", 0)), seedUser)
	require.NoError(t, err)

	code, prob := call(t, srv, http.MethodGet, path(id, "/receipt/download-url"), nil, nil, nil)
	assert.Equal(t, http.StatusNotFound, code)
	assert.Equal(t, "Berkas nota belum diunggah.", prob.Detail)
	for name, want := range map[string]int{
		"nota.pdf": http.StatusOK, "nota.JPG": http.StatusOK, "nota.png": http.StatusOK,
		"nota.xlsx": http.StatusUnprocessableEntity, "nota.exe": http.StatusUnprocessableEntity,
	} {
		var up struct {
			ExpiresAt int64 `json:"expiresAt"`
		}
		code, _ = call(t, srv, http.MethodGet, path(id, "/receipt/upload-url?fileName="+name), nil, nil, &up)
		assert.Equal(t, want, code, name)
		if want == http.StatusOK {
			assert.InDelta(t, time.Now().Add(15*time.Minute).Unix(), up.ExpiresAt, 60)
		}
	}
	key := fmt.Sprintf("purchases/%d/1-nota.pdf", id)
	code, prob = call(t, srv, http.MethodPatch, path(id, "/receipt"), map[string]string{"objectKey": "purchases/999/1-nota.pdf"}, nil, nil)
	assert.Equal(t, http.StatusUnprocessableEntity, code, prob.Detail)
	code, prob = call(t, srv, http.MethodPatch, path(id, "/receipt"), map[string]string{"objectKey": key}, nil, nil)
	require.Equal(t, http.StatusNoContent, code, prob.Detail)
	p, err := r.Get(ctx, id)
	require.NoError(t, err)
	assert.Equal(t, key, *p.ReceiptObjectKey)
	code, _ = call(t, srv, http.MethodGet, path(id, "/receipt/download-url"), nil, nil, nil)
	assert.Equal(t, http.StatusOK, code)

	for _, tail := range []string{"/receipt/download-url", "/receipt/upload-url?fileName=a.pdf"} {
		code, _ = call(t, srv, http.MethodGet, path(999999999, tail), nil, nil, nil)
		assert.Equal(t, http.StatusNotFound, code, tail)
	}
	assert.ErrorIs(t, r.SetReceipt(ctx, 999999999, key, seedUser), purchases.ErrNotFound)
	broken := repoOf(t, &testutil.CountingExec{Inner: tx})
	err = broken.SetReceipt(ctx, id, key, seedUser)
	assert.Error(t, err)
	assert.False(t, errors.Is(err, purchases.ErrNotFound))
}

func TestExport_PDF_PurchaseList(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Cetak & Uji", Qty: "2", Price: "2000", Cost: "1000"})
	_, err := tx.Exec(ctx, `UPDATE purchase_order_items SET vendor_product_id = NULL WHERE id = $1`, f.lines[0])
	require.NoError(t, err)
	templates, err := filepath.Abs("../../templates/documents")
	require.NoError(t, err)
	get := func(root string, po any) (int, http.Header) {
		srv := fileServer(t, tx, testutil.StoredObjects{}, root)
		res := testutil.DoJSON(t, srv, http.MethodGet, fmt.Sprintf("/purchases/by-po/%v/pdf", po), nil, nil)
		require.NoError(t, res.Body.Close())
		return res.StatusCode, res.Header
	}
	code, _ := get(templates, "abc")
	assert.Equal(t, http.StatusBadRequest, code)
	code, _ = get(templates, 999999999)
	assert.Equal(t, http.StatusNotFound, code)
	code, _ = get(t.TempDir(), f.po)
	assert.Equal(t, http.StatusInternalServerError, code)

	if _, err := exec.LookPath("lualatex"); err != nil {
		t.Skip("lualatex not installed")
	}
	for _, number := range []any{nil, "PO/2026/1"} {
		_, err := tx.Exec(ctx, `UPDATE purchase_orders SET po_number = $1 WHERE id = $2`, number, f.po)
		require.NoError(t, err)
		code, header := get(templates, f.po)
		require.Equal(t, http.StatusOK, code)
		assert.Equal(t, "application/pdf", header.Get("Content-Type"))
		assert.Contains(t, header.Get("Content-Disposition"), "Purchase_List")
	}
}

type goneWriter struct{ *httptest.ResponseRecorder }

func (goneWriter) Write([]byte) (int, error) { return 0, errors.New("client went away") }

// A finished PDF logs nothing.
func TestExport_PDF_LogsOnlyFailedWrites(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Cetak", Qty: "2", Price: "2000", Cost: "1000"})
	templates, err := filepath.Abs("../../templates/documents")
	require.NoError(t, err)
	// Fake lualatex, first on PATH.
	dir := t.TempDir()
	script := "#!/usr/bin/env bash\nfor a in \"$@\"; do case \"$a\" in -output-directory=*) echo stub > \"${a#*=}/doc.pdf\";; esac; done\n"
	require.NoError(t, os.WriteFile(filepath.Join(dir, "lualatex"), []byte(script), 0o755))
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	var logs bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(prev) })

	h := fileServer(t, tx, testutil.StoredObjects{}, templates).Config.Handler
	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/purchases/by-po/%d/pdf", f.po), nil)
	ok := httptest.NewRecorder()
	h.ServeHTTP(ok, req)
	assert.Equal(t, http.StatusOK, ok.Code)
	assert.Contains(t, ok.Body.String(), "stub")
	assert.NotContains(t, logs.String(), "pdf write failed")

	h.ServeHTTP(goneWriter{httptest.NewRecorder()}, req)
	assert.Contains(t, logs.String(), "client went away")
}

func TestInternalNote_ReachesPurchasing(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Catatan Uji", Qty: "2", Price: "2000", Cost: "1000"})
	note := "Beli di toko langganan"
	_, err := tx.Exec(ctx, `UPDATE quotation_items SET internal_note = $2
		WHERE id = (SELECT quotation_item_id FROM purchase_order_items WHERE id = $1)`, f.lines[0], note)
	require.NoError(t, err)

	needs, _ := needsOf(t, server(t, tx), fmt.Sprintf("poId=%d", f.po))
	require.Len(t, needs, 1)
	assert.Equal(t, &note, needs[0].InternalNote)
	cov, err := repoOf(t, tx).ByPO(ctx, f.po)
	require.NoError(t, err)
	assert.Equal(t, &note, cov.Rows[0].InternalNote)
}
