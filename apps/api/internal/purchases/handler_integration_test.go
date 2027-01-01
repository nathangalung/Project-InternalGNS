package purchases_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/httperr"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// spExec runs on the savepoint.
type spExec struct{ cur pgx.Tx }

func (s *spExec) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	return s.cur.Query(ctx, sql, args...)
}

func (s *spExec) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	return s.cur.QueryRow(ctx, sql, args...)
}

func (s *spExec) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	return s.cur.Exec(ctx, sql, args...)
}

// statusWriter keeps the status.
type statusWriter struct {
	http.ResponseWriter
	code int
}

func (w *statusWriter) WriteHeader(code int) {
	w.code = code
	w.ResponseWriter.WriteHeader(code)
}

// server wraps requests in savepoints.
func server(t *testing.T, tx pgx.Tx) *httptest.Server {
	t.Helper()
	exec := &spExec{}
	// A long answer arrives before its rollback.
	var txLock sync.Mutex
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			txLock.Lock()
			defer txLock.Unlock()
			sp, err := tx.Begin(req.Context())
			require.NoError(t, err)
			exec.cur = sp
			sw := &statusWriter{ResponseWriter: w, code: http.StatusOK}
			next.ServeHTTP(sw, req.WithContext(deps.WithUserID(req.Context(), seedUser)))
			// Failed writes leave nothing.
			if sw.code >= 400 {
				require.NoError(t, sp.Rollback(req.Context()))
				return
			}
			require.NoError(t, sp.Commit(req.Context()))
		})
	})
	r.Mount("/purchases", purchases.Routes(deps.Deps{Pool: exec, Queries: testutil.Store(t)}))
	srv := httptest.NewServer(r)
	t.Cleanup(srv.Close)
	return srv
}

// call sends and decodes JSON.
func receiveByHTTP(t *testing.T, ctx context.Context, srv *httptest.Server, q db.Executor, p *purchases.Purchase) {
	t.Helper()
	v, err := attachReceipt(ctx, q, p.ID)
	require.NoError(t, err)
	code, prob := call(t, srv, http.MethodPatch, path(p.ID, "/status"), purchases.StatusInput{To: purchases.StatusReceived}, &v, p)
	require.Equal(t, http.StatusOK, code, prob.Detail)
}

func call(t *testing.T, srv *httptest.Server, method, path string, body any, ifMatch *int32, out any) (int, httperr.Error) {
	t.Helper()
	var h map[string]string
	if ifMatch != nil {
		h = map[string]string{"If-Match": strconv.Itoa(int(*ifMatch))}
	}
	res := testutil.DoJSON(t, srv, method, path, body, h)
	defer res.Body.Close()
	var p httperr.Error
	if res.StatusCode >= 400 {
		require.NoError(t, json.NewDecoder(res.Body).Decode(&p))
		return res.StatusCode, p
	}
	if out != nil {
		require.NoError(t, json.NewDecoder(res.Body).Decode(out))
	}
	return res.StatusCode, p
}

func path(id int64, rest string) string { return fmt.Sprintf("/purchases/%d%s", id, rest) }

func TestHandler_CreateGetAndEdit(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Pipa Uji", Qty: "5", Price: "3000", Cost: "2000"})
	receipt := "  NOTA-77  "
	in := purchaseInput(testutil.SeedVendorID, "2026-12-15", "", line(f.items[0], "5", "2000", f.lines[0]), line(f.items[0], "2", "1000", 0))
	in.ReceiptNo = &receipt

	var p purchases.Purchase
	code, prob := call(t, srv, http.MethodPost, "/purchases", in, nil, &p)
	require.Equal(t, http.StatusCreated, code, prob.Detail)
	assert.Regexp(t, `^PB-\d{5}/GNS/[IVX]+/\d{4}$`, p.PurchaseNo)
	assert.Equal(t, "NOTA-77", *p.ReceiptNo)
	assert.Equal(t, purchases.StatusOrdered, p.Status)
	assert.Equal(t, "Dipesan", p.StatusLabel)
	assert.True(t, sameDec(p.GoodsTotal, "12000"))
	assert.True(t, sameDec(p.Total, "12000"))
	require.Len(t, p.Lines, 2)
	assert.Equal(t, f.po, *p.Lines[0].PoID)
	assert.True(t, sameDec(p.Lines[0].StockQty, "0"))
	assert.Nil(t, p.Lines[1].PoItemID)
	assert.True(t, sameDec(p.Lines[1].StockQty, "2"))
	assert.Equal(t, purchases.AllowedTransitions(purchases.StatusOrdered), p.AllowedTransitions)

	// Edits replace the lines.
	in.ShippingCost = "700"
	in.Lines = in.Lines[:1]
	in.Lines[0].Qty = "4"
	stale := p.RowVersion + 5
	code, prob = call(t, srv, http.MethodPut, path(p.ID, ""), in, &stale, nil)
	assert.Equal(t, http.StatusConflict, code)
	assert.Equal(t, httperr.VersionConflictCode, prob.Code)
	code, _ = call(t, srv, http.MethodPut, path(p.ID, ""), in, nil, nil)
	assert.Equal(t, http.StatusBadRequest, code)
	var edited purchases.Purchase
	code, prob = call(t, srv, http.MethodPut, path(p.ID, ""), in, &p.RowVersion, &edited)
	require.Equal(t, http.StatusOK, code, prob.Detail)
	require.Len(t, edited.Lines, 1)
	assert.True(t, sameDec(edited.Lines[0].ShippingShare, "700"))
	assert.True(t, sameDec(edited.Lines[0].LandedUnitCost, "2175"))
	assert.Equal(t, p.RowVersion+1, edited.RowVersion)

	// Receiving needs the nota file.
	var got purchases.Purchase
	code, prob = call(t, srv, http.MethodPatch, path(p.ID, "/status"), purchases.StatusInput{To: purchases.StatusReceived}, &edited.RowVersion, nil)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	assert.Equal(t, "Unggah berkas nota dulu sebelum barang diterima.", prob.Fields["receipt"])
	version, err := attachReceipt(ctx, tx, p.ID)
	require.NoError(t, err)

	// Receive, then edits are refused.
	code, prob = call(t, srv, http.MethodPatch, path(p.ID, "/status"), purchases.StatusInput{To: purchases.StatusReceived}, &version, &got)
	require.Equal(t, http.StatusOK, code, prob.Detail)
	assert.Equal(t, "Diterima", got.StatusLabel)
	code, prob = call(t, srv, http.MethodPut, path(p.ID, ""), in, &got.RowVersion, nil)
	assert.Equal(t, http.StatusConflict, code)
	assert.Equal(t, "Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah.", prob.Detail)

	var hist []purchases.HistoryEntry
	code, _ = call(t, srv, http.MethodGet, path(p.ID, "/history"), nil, nil, &hist)
	require.Equal(t, http.StatusOK, code)
	require.Len(t, hist, 2)
	assert.Nil(t, hist[0].FromStatus)
	assert.Equal(t, "Pembelian dibuat", *hist[0].Note)
	assert.Equal(t, purchases.StatusReceived, hist[1].ToStatus)
	assert.Equal(t, "Barang diterima", *hist[1].Note)
	assert.Equal(t, "Test Superadmin", hist[1].ChangedByName)

	// The vendor now sells it.
	var linked int
	require.NoError(t, tx.QueryRow(ctx, `SELECT COUNT(*) FROM vendor_products WHERE vendor_id = $1 AND item_id = $2`,
		testutil.SeedVendorID, f.items[0]).Scan(&linked))
	assert.Equal(t, 1, linked)
}

func TestHandler_BadRequests(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	v := int32(0)
	for _, c := range []struct {
		method, path string
		body         any
		ifMatch      *int32
		want         int
	}{
		{http.MethodGet, "/purchases/abc", nil, nil, http.StatusBadRequest},
		{http.MethodGet, "/purchases/abc/history", nil, nil, http.StatusBadRequest},
		{http.MethodGet, "/purchases/by-po/abc", nil, nil, http.StatusBadRequest},
		{http.MethodPut, "/purchases/abc", nil, &v, http.StatusBadRequest},
		{http.MethodPatch, "/purchases/abc/status", nil, &v, http.StatusBadRequest},
		{http.MethodPatch, "/purchases/1/status", nil, nil, http.StatusBadRequest},
		{http.MethodPatch, "/purchases/1/status", "x", &v, http.StatusBadRequest},
		{http.MethodPost, "/purchases/abc/lines/1/to-stock", nil, &v, http.StatusBadRequest},
		{http.MethodPost, "/purchases/1/lines/abc/to-stock", nil, &v, http.StatusBadRequest},
		{http.MethodPost, "/purchases/1/lines/1/to-stock", nil, nil, http.StatusBadRequest},
		{http.MethodPost, "/purchases/1/lines/1/to-stock", "x", &v, http.StatusBadRequest},
		{http.MethodPost, "/purchases", "x", nil, http.StatusBadRequest},
		{http.MethodGet, "/purchases/999999999", nil, nil, http.StatusNotFound},
		{http.MethodGet, "/purchases/999999999/history", nil, nil, http.StatusNotFound},
		{http.MethodGet, "/purchases/by-po/999999999", nil, nil, http.StatusNotFound},
		{http.MethodPatch, "/purchases/999999999/status", purchases.StatusInput{To: purchases.StatusReceived}, &v, http.StatusNotFound},
		{http.MethodPost, "/purchases/999999999/lines/1/to-stock", purchases.MoveToStockInput{Qty: "1"}, &v, http.StatusNotFound},
	} {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			code, _ := call(t, srv, c.method, c.path, c.body, c.ifMatch, nil)
			assert.Equal(t, c.want, code)
		})
	}
}

func TestHandler_FieldErrors(t *testing.T) {
	_, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	long := func(n int) *string {
		s := fmt.Sprintf("%0*d", n, 0)
		return &s
	}
	neg := int64(-1)
	lines := make([]purchases.LineInput, 201)
	for _, c := range []struct {
		name  string
		in    purchases.Input
		field string
	}{
		{"no vendor", purchases.Input{PurchaseDate: "2026-12-01", Lines: []purchases.LineInput{line(1, "1", "1", 0)}}, "vendorId"},
		{"bad date", purchases.Input{VendorID: 1, PurchaseDate: "1/12/2026", Lines: []purchases.LineInput{line(1, "1", "1", 0)}}, "purchaseDate"},
		{"long receipt number", purchases.Input{VendorID: 1, PurchaseDate: "2026-12-01", ReceiptNo: long(101), Lines: []purchases.LineInput{line(1, "1", "1", 0)}}, "receiptNo"},
		{"long notes", purchases.Input{VendorID: 1, PurchaseDate: "2026-12-01", Notes: long(1001), Lines: []purchases.LineInput{line(1, "1", "1", 0)}}, "notes"},
		{"bad shipping", purchases.Input{VendorID: 1, PurchaseDate: "2026-12-01", ShippingCost: "-5", Lines: []purchases.LineInput{line(1, "1", "1", 0)}}, "shippingCost"},
		{"no lines", purchases.Input{VendorID: 1, PurchaseDate: "2026-12-01"}, "lines"},
		{"too many lines", purchases.Input{VendorID: 1, PurchaseDate: "2026-12-01", Lines: lines}, "lines"},
		{"no item", purchases.Input{VendorID: 1, PurchaseDate: "2026-12-01", Lines: []purchases.LineInput{line(0, "1", "1", 0)}}, "lines[0].itemId"},
		{"no unit", purchases.Input{VendorID: 1, PurchaseDate: "2026-12-01", Lines: []purchases.LineInput{{ItemID: 1, Qty: "1", UnitPrice: "1"}}}, "lines[0].unitId"},
		{"qty 0", purchases.Input{VendorID: 1, PurchaseDate: "2026-12-01", Lines: []purchases.LineInput{line(1, "0", "1", 0)}}, "lines[0].qty"},
		{"more than 2 decimals", purchases.Input{VendorID: 1, PurchaseDate: "2026-12-01", Lines: []purchases.LineInput{line(1, "1.005", "1", 0)}}, "lines[0].qty"},
		{"bad price", purchases.Input{VendorID: 1, PurchaseDate: "2026-12-01", Lines: []purchases.LineInput{line(1, "1", "abc", 0)}}, "lines[0].unitPrice"},
		{"bad PO line", purchases.Input{VendorID: 1, PurchaseDate: "2026-12-01", Lines: []purchases.LineInput{{ItemID: 1, UnitID: 1, Qty: "1", UnitPrice: "1", PoItemID: &neg}}}, "lines[0].poItemId"},
	} {
		t.Run(c.name, func(t *testing.T) {
			code, p := call(t, srv, http.MethodPost, "/purchases", c.in, nil, nil)
			assert.Equal(t, http.StatusUnprocessableEntity, code)
			assert.NotEmpty(t, p.Fields[c.field], p.Fields)
		})
	}
	// Go answers blanks, limits pass.
	poItem0 := int64(0)
	atLimit := purchases.Input{
		VendorID: 1, PurchaseDate: "2026-12-01", ReceiptNo: long(100), Notes: long(1000),
		Lines: make([]purchases.LineInput, 200),
	}
	atLimit.Lines[0] = purchases.LineInput{Qty: "1", UnitPrice: "1", PoItemID: &poItem0}
	code, p := call(t, srv, http.MethodPost, "/purchases", atLimit, nil, nil)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	for field, want := range map[string]string{
		"receiptNo": "", "notes": "", "lines": "",
		"lines[0].itemId": "Pilih produk.", "lines[0].unitId": "Pilih satuan.",
		"lines[0].poItemId": "Baris PO tidak ditemukan.",
	} {
		assert.Equal(t, want, p.Fields[field], field)
	}
	v := int32(0)
	code, p = call(t, srv, http.MethodPut, "/purchases/1", purchases.Input{}, &v, nil)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	assert.NotEmpty(t, p.Fields["vendorId"])
	code, p = call(t, srv, http.MethodPatch, "/purchases/1/status", purchases.StatusInput{To: "lost", Reason: long(501)}, &v, nil)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	assert.NotEmpty(t, p.Fields["to"])
	assert.NotEmpty(t, p.Fields["reason"])
	code, p = call(t, srv, http.MethodPost, "/purchases/1/lines/1/to-stock", purchases.MoveToStockInput{Qty: "-1"}, &v, nil)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	assert.NotEmpty(t, p.Fields["qty"])
}

// saveRefusal is an SQL refusal.
type saveRefusal struct {
	name   string
	in     func(f fixture, other int64) purchases.Input
	field  string
	detail string
}

func TestSave_Refusals(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	f := newPO(t, ctx, tx,
		testutil.POLine{Name: "Kabel Uji", Qty: "5", Price: "3000", Cost: "2000"},
		testutil.POLine{Name: "Jasa Pasang Uji", Kind: "service", Qty: "1", Price: "9000", Cost: "5000"})
	other := newItem(t, ctx, tx, "goods")
	inactive := newVendor(t, ctx, tx, "Toko Tutup")
	_, err := tx.Exec(ctx, `UPDATE vendors SET is_active = FALSE WHERE id = $1`, inactive)
	require.NoError(t, err)
	gone := newItem(t, ctx, tx, "goods")
	_, err = tx.Exec(ctx, `UPDATE items SET is_active = FALSE WHERE id = $1`, gone)
	require.NoError(t, err)
	var retired int16
	require.NoError(t, tx.QueryRow(ctx, `SELECT id FROM units WHERE code = 'OTH'`).Scan(&retired))
	_, err = tx.Exec(ctx, `UPDATE units SET is_active = FALSE WHERE id = $1`, retired)
	require.NoError(t, err)
	var otherUnit int16
	require.NoError(t, tx.QueryRow(ctx, `SELECT id FROM units WHERE is_active AND id <> $1 ORDER BY id LIMIT 1`,
		testutil.FixtureUnitID).Scan(&otherUnit))
	dup := "INV-DUP"
	first := purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(other, "1", "1", 0))
	first.ReceiptNo = &dup
	code, p := call(t, srv, http.MethodPost, "/purchases", first, nil, nil)
	require.Equal(t, http.StatusCreated, code, p.Detail)

	at := func(l purchases.LineInput) func(fixture, int64) purchases.Input {
		return func(fixture, int64) purchases.Input {
			return purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", l)
		}
	}
	cancelled := newPO(t, ctx, tx, testutil.POLine{Name: "Batal Uji", Qty: "1", Price: "1", Cost: "1"})
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET status = 'CANCELLED' WHERE id = $1`, cancelled.po)
	require.NoError(t, err)
	noUnit := newPO(t, ctx, tx, testutil.POLine{Name: "Tanpa Satuan Uji", Qty: "1", Price: "1", Cost: "1"})
	_, err = tx.Exec(ctx, `UPDATE purchase_order_items SET unit_id = NULL WHERE id = $1`, noUnit.lines[0])
	require.NoError(t, err)
	delivery := newPO(t, ctx, tx,
		testutil.POLine{Name: "Barang Kirim Uji", Qty: "1", Price: "5000", Cost: "1"},
		testutil.POLine{Name: "Ongkir Uji", Kind: "delivery", Qty: "1", Price: "500", Cost: "100"})

	for _, c := range []saveRefusal{
		{"receipt number repeats", func(fixture, int64) purchases.Input {
			in := purchaseInput(testutil.SeedVendorID, "2026-12-02", "0", line(other, "1", "1", 0))
			lower := "inv-dup"
			in.ReceiptNo = &lower
			return in
		}, "receiptNo", ""},
		{"inactive vendor", func(fixture, int64) purchases.Input {
			return purchaseInput(inactive, "2026-12-01", "0", line(other, "1", "1", 0))
		}, "vendorId", ""},
		{"future date", func(fixture, int64) purchases.Input {
			return purchaseInput(testutil.SeedVendorID, "2999-01-01", "0", line(other, "1", "1", 0))
		}, "purchaseDate", ""},
		{"year typo", func(fixture, int64) purchases.Input {
			return purchaseInput(testutil.SeedVendorID, "0002-12-28", "0", line(other, "1", "1", 0))
		}, "purchaseDate", "Tanggal pembelian terlalu lama. Cek tahunnya."},
		{"shipping on free goods", func(fixture, int64) purchases.Input {
			return purchaseInput(testutil.SeedVendorID, "2026-12-01", "100", line(other, "1", "0", 0))
		}, "shippingCost", ""},
		{"inactive item", at(line(gone, "1", "1", 0)), "lines[0].itemId", ""},
		{"unknown unit", at(purchases.LineInput{ItemID: other, UnitID: 32000, Qty: "1", UnitPrice: "1"}), "lines[0].unitId", ""},
		{"retired unit", at(purchases.LineInput{ItemID: other, UnitID: retired, Qty: "1", UnitPrice: "1"}), "lines[0].unitId", "Satuan OTH sudah tidak dipakai. Pilih satuan lain."},
		{"service to stock", at(line(f.items[1], "1", "1", 0)), "lines[0].poItemId", ""},
		{"unknown PO line", at(line(other, "1", "1", 999999999)), "lines[0].poItemId", ""},
		{"cancelled PO", at(line(cancelled.items[0], "1", "1", cancelled.lines[0])), "lines[0].poItemId",
			"PO ini sudah dibatalkan atau barisnya sudah dihapus. Pilih Stok atau baris PO lain."},
		{"PO line without unit", at(line(noUnit.items[0], "1", "1", noUnit.lines[0])), "lines[0].poItemId", ""},
		{"other product", at(line(other, "1", "1", f.lines[0])), "lines[0].poItemId", ""},
		{"other unit", at(purchases.LineInput{ItemID: f.items[0], UnitID: otherUnit, Qty: "1", UnitPrice: "1", PoItemID: &f.lines[0]}),
			"lines[0].poItemId", ""},
		{"unbilled delivery", at(line(delivery.items[1], "1", "1", delivery.lines[1])),
			"lines[0].poItemId", "Baris ini ditagih lewat PO jasanya sendiri. Catat pembeliannya di PO itu."},
	} {
		t.Run(c.name, func(t *testing.T) {
			code, p := call(t, srv, http.MethodPost, "/purchases", c.in(f, other), nil, nil)
			assert.Equal(t, http.StatusUnprocessableEntity, code, p.Detail)
			require.NotEmpty(t, p.Fields[c.field], "%+v", p)
			if c.detail != "" {
				assert.Equal(t, c.detail, p.Fields[c.field])
			}
		})
	}

	// A PO line keeps its retired unit.
	_, err = tx.Exec(ctx, `UPDATE purchase_order_items SET unit_id = $2 WHERE id = $1`, f.lines[0], retired)
	require.NoError(t, err)
	code, p = call(t, srv, http.MethodPost, "/purchases", purchaseInput(testutil.SeedVendorID, "2026-12-01", "0",
		purchases.LineInput{ItemID: f.items[0], UnitID: retired, Qty: "1", UnitPrice: "1", PoItemID: &f.lines[0]}), nil, nil)
	assert.Equal(t, http.StatusCreated, code, p.Detail)

	// The function checks input too.
	for _, c := range []struct {
		field string
		in    purchases.Input
	}{
		{"lines", purchases.Input{VendorID: testutil.SeedVendorID, PurchaseDate: "2026-12-01", ShippingCost: "0"}},
		{"lines", purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", make([]purchases.LineInput, 201)...)},
		{"shippingCost", purchaseInput(testutil.SeedVendorID, "2026-12-01", "-1", line(other, "1", "1", 0))},
		{"lines[0].qty", purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(other, "0", "1", 0))},
		{"lines[0].unitPrice", purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(other, "1", "-1", 0))},
	} {
		err := inSavepoint(ctx, tx, func(q pgx.Tx) error {
			_, err := repoOf(t, q).Save(ctx, 0, 0, c.in, seedUser)
			return err
		})
		assert.Equal(t, c.field, columnOf(err), "%v", err)
	}
}

// columnOf names a field refusal.
func columnOf(err error) string {
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		return pg.ColumnName
	}
	return ""
}
