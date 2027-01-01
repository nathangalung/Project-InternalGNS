package stock_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/roles"
	"github.com/nathangalung/internalgns/apps/api/internal/stock"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

const unit = testutil.FixtureUnitID

// mount serves on exec.
func mount(t *testing.T, exec db.Executor) *httptest.Server {
	t.Helper()
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			ctx := deps.WithUserRole(deps.WithUserID(req.Context(), 1), roles.Superadmin)
			next.ServeHTTP(w, req.WithContext(ctx))
		})
	})
	r.Mount("/stock", stock.Routes(deps.Deps{Pool: exec, Queries: testutil.Store(t)}))
	srv := httptest.NewServer(r)
	t.Cleanup(srv.Close)
	return srv
}

// swapExec targets request savepoint.
type swapExec struct{ pgx.Tx }

// server savepoints each request.
func server(t *testing.T) (*httptest.Server, context.Context, pgx.Tx) {
	t.Helper()
	ctx, tx := testutil.BeginTx(t)
	sw := &swapExec{tx}
	inner := mount(t, sw).Config.Handler
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		sp, err := tx.Begin(ctx)
		require.NoError(t, err)
		sw.Tx = sp
		rec := httptest.NewRecorder()
		inner.ServeHTTP(rec, req)
		sw.Tx = tx
		// Refused writes leave tx usable.
		if rec.Code >= http.StatusBadRequest {
			require.NoError(t, sp.Rollback(ctx))
		} else {
			require.NoError(t, sp.Commit(ctx))
		}
		for k, v := range rec.Header() {
			w.Header()[k] = v
		}
		w.WriteHeader(rec.Code)
		_, _ = w.Write(rec.Body.Bytes())
	}))
	t.Cleanup(srv.Close)
	return srv, ctx, tx
}

type problem struct {
	Detail string            `json:"detail"`
	Code   string            `json:"code"`
	Fields map[string]string `json:"fields"`
}

// call sends, reads JSON.
func call(t *testing.T, srv *httptest.Server, method, path string, body any) (int, []byte, http.Header) {
	t.Helper()
	var rdr io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		require.NoError(t, err)
		rdr = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, srv.URL+path, rdr)
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	res, err := srv.Client().Do(req)
	require.NoError(t, err)
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	require.NoError(t, err)
	return res.StatusCode, raw, res.Header
}

// write posts a movement.
func write(t *testing.T, srv *httptest.Server, path string, body any) stock.Movement {
	t.Helper()
	code, raw, _ := call(t, srv, http.MethodPost, path, body)
	require.Equal(t, http.StatusCreated, code, string(raw))
	var m stock.Movement
	require.NoError(t, json.Unmarshal(raw, &m))
	return m
}

// refused posts, reads problem.
func refused(t *testing.T, srv *httptest.Server, path string, body any, want int) problem {
	t.Helper()
	code, raw, _ := call(t, srv, http.MethodPost, path, body)
	require.Equal(t, want, code, string(raw))
	var p problem
	require.NoError(t, json.Unmarshal(raw, &p))
	return p
}

// named adds a goods product.
func named(t *testing.T, ctx context.Context, tx pgx.Tx, name, kind string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO items (name, default_unit_id, kind, created_by, updated_by)
		VALUES ($1, $2, $3, 1, 1) RETURNING id`, name, unit, kind).Scan(&id))
	return id
}

func opening(item int64, qty, cost string) stock.OpeningInput {
	return stock.OpeningInput{ItemID: item, UnitID: unit, Qty: qty, UnitCost: cost}
}

func unitCode(t *testing.T, ctx context.Context, tx pgx.Tx) string {
	t.Helper()
	var code string
	require.NoError(t, tx.QueryRow(ctx, `SELECT code FROM units WHERE id = $1`, unit).Scan(&code))
	return code
}

// Stok Awal is recorded once.
func TestHandler_OpeningOnce(t *testing.T) {
	srv, ctx, tx := server(t)
	item := named(t, ctx, tx, "Stok Awal Tali", "goods")
	today := time.Now().Format(time.DateOnly)
	in := opening(item, "5", "2500")
	in.MovementDate = &today
	m := write(t, srv, "/stock/opening", in)
	assert.Equal(t, stock.KindOpening, m.Kind)
	assert.Equal(t, "Stok Awal", m.KindLabel)
	assert.Equal(t, "5.00", m.Qty)
	assert.Equal(t, "12500.00", m.Amount)
	assert.Equal(t, "5.00", m.BalanceQty)
	assert.Equal(t, "12500.00", m.BalanceValue)
	assert.Equal(t, today, m.MovementDate)
	assert.NotEmpty(t, m.CreatedByName)

	p := refused(t, srv, "/stock/opening", opening(item, "1", "1"), http.StatusConflict)
	assert.Equal(t, "Stok awal Stok Awal Tali ("+unitCode(t, ctx, tx)+") sudah tercatat atau stoknya sudah bergerak. Pakai Sesuaikan untuk mengubah jumlahnya.", p.Detail)

	code, raw, _ := call(t, srv, http.MethodGet, fmt.Sprintf("/stock/%d/%d", item, unit), nil)
	require.Equal(t, http.StatusOK, code, string(raw))
	var b stock.Balance
	require.NoError(t, json.Unmarshal(raw, &b))
	assert.Equal(t, "Stok Awal Tali", b.ItemName)
	require.NotNil(t, b.AvgCost)
	assert.Equal(t, "2500.00", *b.AvgCost)
	assert.Equal(t, "12500.00", b.Value)
}

// Refused openings name fields.
func TestHandler_OpeningRefusals(t *testing.T) {
	srv, ctx, tx := server(t)
	goods := named(t, ctx, tx, "Stok Tolak Barang", "goods")
	service := named(t, ctx, tx, "Stok Tolak Jasa", "service")
	inactive := named(t, ctx, tx, "Stok Tolak Nonaktif", "goods")
	_, err := tx.Exec(ctx, `UPDATE items SET is_active = FALSE WHERE id = $1`, inactive)
	require.NoError(t, err)
	var retired int16
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO units (code, name, is_active)
		VALUES ('UJIRT', 'Uji Pensiun', FALSE) RETURNING id`).Scan(&retired))
	future := time.Now().AddDate(0, 0, 2).Format(time.DateOnly)
	bad, typo := "15/12/2026", "0026-12-15"

	cases := []struct {
		name  string
		in    stock.OpeningInput
		field string
		msg   string
	}{
		{"no product", stock.OpeningInput{UnitID: unit, Qty: "1", UnitCost: "1"}, "itemId", "Pilih produk."},
		{"no unit", stock.OpeningInput{ItemID: goods, Qty: "1", UnitCost: "1"}, "unitId", "Pilih satuan."},
		{"qty 0", opening(goods, "0", "1"), "qty", "Jumlah harus berupa angka lebih dari 0."},
		{"more than 2 decimals", opening(goods, "1.255", "1"), "qty", "Jumlah paling banyak 2 angka di belakang koma."},
		{"negative cost", opening(goods, "1", "-1"), "unitCost", "Harga per satuan harus berupa angka 0 atau lebih."},
		{"bad date", stock.OpeningInput{ItemID: goods, UnitID: unit, Qty: "1", UnitCost: "1", MovementDate: &bad},
			"movementDate", "Tanggal wajib diisi dengan format yang benar."},
		{"future date", stock.OpeningInput{ItemID: goods, UnitID: unit, Qty: "1", UnitCost: "1", MovementDate: &future},
			"movementDate", "Tanggal stok awal tidak boleh setelah hari ini."},
		{"year typo", stock.OpeningInput{ItemID: goods, UnitID: unit, Qty: "1", UnitCost: "1", MovementDate: &typo},
			"movementDate", "Tanggal stok awal terlalu lama. Cek tahunnya."},
		{"service", opening(service, "1", "1"), "itemId", "Stok hanya untuk produk jenis Barang."},
		{"inactive", opening(inactive, "1", "1"), "itemId", "Produk tidak ditemukan atau sudah nonaktif."},
		{"missing unit", stock.OpeningInput{ItemID: goods, UnitID: 32000, Qty: "1", UnitCost: "1"}, "unitId", "Satuan tidak ditemukan."},
		{"retired unit", stock.OpeningInput{ItemID: goods, UnitID: retired, Qty: "1", UnitCost: "1"}, "unitId",
			"Satuan UJIRT sudah tidak dipakai. Pilih satuan lain."},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p := refused(t, srv, "/stock/opening", c.in, http.StatusUnprocessableEntity)
			assert.Equal(t, c.msg, p.Fields[c.field], "%+v", p)
		})
	}
	code, _, _ := call(t, srv, http.MethodPost, "/stock/opening", "x")
	assert.Equal(t, http.StatusBadRequest, code)
}

// Adjust values at average.
func TestHandler_Adjust(t *testing.T) {
	srv, ctx, tx := server(t)
	item := named(t, ctx, tx, "Stok Penyesuaian Kabel", "goods")
	write(t, srv, "/stock/opening", opening(item, "3", "33.33"))
	cost := " 40 "
	adjust := func(expected, counted string, unitCost *string) stock.AdjustInput {
		return stock.AdjustInput{ItemID: item, UnitID: unit, ExpectedQty: expected, CountedQty: counted,
			Reason: " Rusak kena air ", UnitCost: unitCost}
	}

	m := write(t, srv, "/stock/adjustments", adjust("3", "1", &cost))
	assert.Equal(t, stock.KindAdjust, m.Kind)
	assert.Equal(t, "Penyesuaian", m.KindLabel)
	assert.Equal(t, "-2.00", m.Qty)
	assert.Equal(t, "-66.66", m.Amount)
	require.NotNil(t, m.Reason)
	assert.Equal(t, "Rusak kena air", *m.Reason)

	p := refused(t, srv, "/stock/adjustments", adjust("3", "2", nil), http.StatusConflict)
	assert.Equal(t, "version_conflict", p.Code)
	p = refused(t, srv, "/stock/adjustments", adjust("1", "1", nil), http.StatusUnprocessableEntity)
	assert.Equal(t, "Jumlah fisik sama dengan stok tercatat.", p.Fields["countedQty"])

	// Gains take average.
	m = write(t, srv, "/stock/adjustments", adjust("1", "2", &cost))
	assert.Equal(t, "33.33", m.Amount)

	// Empty stock needs cost.
	empty := named(t, ctx, tx, "Stok Penyesuaian Kosong", "goods")
	in := adjust("0", "2", nil)
	in.ItemID = empty
	p = refused(t, srv, "/stock/adjustments", in, http.StatusUnprocessableEntity)
	assert.Equal(t, "Isi harga per satuan karena stok sedang kosong.", p.Fields["unitCost"])
	in.UnitCost = &cost
	m = write(t, srv, "/stock/adjustments", in)
	assert.Equal(t, "80.00", m.Amount)
	assert.Equal(t, "80.00", m.BalanceValue)

	var retired int16
	require.NoError(t, tx.QueryRow(ctx, `INSERT INTO units (code, name, is_active)
		VALUES ('UJIRA', 'Uji Pensiun', FALSE) RETURNING id`).Scan(&retired))
	neg := "-1"
	negFrac := "-1.234"
	edge := string(bytes.Repeat([]byte("a"), 500))
	long := string(bytes.Repeat([]byte("a"), 501))
	cases := []struct {
		name  string
		in    stock.AdjustInput
		field string
		msg   string
	}{
		{"blank reason", stock.AdjustInput{ItemID: item, UnitID: unit, ExpectedQty: "2", CountedQty: "1"}, "reason", "Isi alasan penyesuaian."},
		{"long reason", stock.AdjustInput{ItemID: item, UnitID: unit, ExpectedQty: "2", CountedQty: "1", Reason: long}, "reason",
			"Alasan paling banyak 500 karakter."},
		{"bad count", adjust("2", "x", nil), "countedQty", "Jumlah fisik harus berupa angka 0 atau lebih."},
		{"bad cost", adjust("2", "3", &neg), "unitCost", "Harga per satuan harus berupa angka 0 atau lebih."},
		{"negative fraction", adjust("2", "3", &negFrac), "unitCost", "Harga per satuan harus berupa angka 0 atau lebih."},
		{"missing item", stock.AdjustInput{ItemID: 999999999, UnitID: unit, ExpectedQty: "0", CountedQty: "1", Reason: "x"},
			"itemId", "Produk tidak ditemukan."},
		{"retired unit", stock.AdjustInput{ItemID: item, UnitID: retired, ExpectedQty: "0", CountedQty: "1", Reason: "x", UnitCost: &cost},
			"unitId", "Satuan UJIRA sudah tidak dipakai. Pilih satuan lain."},
	}
	// Exactly 500 characters still fit.
	ok := adjust("2", "1", nil)
	ok.Reason = edge
	write(t, srv, "/stock/adjustments", ok)

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p := refused(t, srv, "/stock/adjustments", c.in, http.StatusUnprocessableEntity)
			assert.Equal(t, c.msg, p.Fields[c.field], "%+v", p)
		})
	}
}

// takeFixture: need 10, stock 20.
func takeFixture(t *testing.T, srv *httptest.Server, ctx context.Context, tx pgx.Tx) (int64, int64, int64) {
	t.Helper()
	po, lines := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{
		{Name: "Ambil Uji Baut", Qty: "10", Price: "2000", Cost: "1200"},
		{Name: "Ambil Uji Ongkir", Kind: "delivery", Qty: "1", Price: "5000", Cost: "4000"},
	}, "")
	var item int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT offered_item_id FROM purchase_order_items WHERE id = $1`, lines[0]).Scan(&item))
	write(t, srv, "/stock/opening", opening(item, "20", "1000"))
	return po, lines[0], lines[1]
}

// Takes and returns move cost.
func TestHandler_TakeReturn(t *testing.T) {
	srv, ctx, tx := server(t)
	po, line, _ := takeFixture(t, srv, ctx, tx)
	u := unitCode(t, ctx, tx)

	m := write(t, srv, "/stock/takes", stock.TakeInput{PoItemID: line, Qty: "4"})
	assert.Equal(t, stock.KindTake, m.Kind)
	assert.Equal(t, "Ambil untuk PO", m.KindLabel)
	assert.Equal(t, "-4.00", m.Qty)
	assert.Equal(t, "-4000.00", m.Amount)
	assert.Equal(t, "16.00", m.BalanceQty)
	require.NotNil(t, m.PoID)
	assert.Equal(t, po, *m.PoID)
	assert.NotNil(t, m.QuotationID)

	p := refused(t, srv, "/stock/takes", stock.TakeInput{PoItemID: line, Qty: "7"}, http.StatusUnprocessableEntity)
	assert.Equal(t, "Jumlah melebihi sisa kebutuhan baris ini (6 "+u+").", p.Fields["qty"])
	p = refused(t, srv, "/stock/returns", stock.TakeInput{PoItemID: line, Qty: "5"}, http.StatusUnprocessableEntity)
	assert.Equal(t, "Jumlah melebihi yang diambil dari stok (4 "+u+").", p.Fields["qty"])

	m = write(t, srv, "/stock/returns", stock.TakeInput{PoItemID: line, Qty: "1"})
	assert.Equal(t, stock.KindReturn, m.Kind)
	assert.Equal(t, "Kembali dari PO", m.KindLabel)
	assert.Equal(t, "1000.00", m.Amount)

	var notes []string
	rows, err := tx.Query(ctx, `SELECT note FROM po_status_history WHERE po_id = $1 AND note IS NOT NULL ORDER BY id`, po)
	require.NoError(t, err)
	notes, err = pgx.CollectRows(rows, pgx.RowTo[string])
	require.NoError(t, err)
	assert.Contains(t, notes, "Ambil dari stok 4 "+u+" Ambil Uji Baut")
	assert.Contains(t, notes, "Dikembalikan ke stok: 1 "+u+" Ambil Uji Baut")
}

// Each refused take names why.
func TestHandler_TakeRefusals(t *testing.T) {
	srv, ctx, tx := server(t)
	_, line, delivery := takeFixture(t, srv, ctx, tx)

	p := refused(t, srv, "/stock/takes", stock.TakeInput{PoItemID: delivery, Qty: "1"}, http.StatusUnprocessableEntity)
	assert.Equal(t, "Baris ini tidak bisa diambil dari stok.", p.Fields["poItemId"])
	p = refused(t, srv, "/stock/takes", stock.TakeInput{Qty: "0"}, http.StatusUnprocessableEntity)
	assert.Equal(t, "Pilih baris PO.", p.Fields["poItemId"])
	assert.Equal(t, "Jumlah harus berupa angka lebih dari 0.", p.Fields["qty"])
	p = refused(t, srv, "/stock/takes", stock.TakeInput{PoItemID: 999999999, Qty: "1"}, http.StatusNotFound)
	assert.Equal(t, "Baris PO tidak ditemukan. Muat ulang halaman.", p.Detail)
	p = refused(t, srv, "/stock/returns", stock.TakeInput{PoItemID: 999999999, Qty: "1"}, http.StatusNotFound)
	assert.Equal(t, "Baris PO tidak ditemukan. Muat ulang halaman.", p.Detail)

	// Short stock refused.
	short, lines := testutil.AcceptedPO(t, ctx, tx, []testutil.POLine{{Name: "Ambil Uji Kosong", Qty: "3", Price: "10", Cost: "5"}}, "")
	p = refused(t, srv, "/stock/takes", stock.TakeInput{PoItemID: lines[0], Qty: "1"}, http.StatusUnprocessableEntity)
	assert.Equal(t, "Stok Ambil Uji Kosong tidak cukup. Tersedia 0 "+unitCode(t, ctx, tx)+".", p.Fields["qty"])

	_, err := tx.Exec(ctx, `SELECT fn_change_po_status($1, 'CANCELLED', 1, 'Batal uji')`, short)
	require.NoError(t, err)
	p = refused(t, srv, "/stock/takes", stock.TakeInput{PoItemID: lines[0], Qty: "1"}, http.StatusConflict)
	assert.Equal(t, "PO yang dibatalkan tidak dapat diubah.", p.Detail)
	p = refused(t, srv, "/stock/returns", stock.TakeInput{PoItemID: line, Qty: "1.001"}, http.StatusUnprocessableEntity)
	assert.Equal(t, "Jumlah paling banyak 2 angka di belakang koma.", p.Fields["qty"])
}

// listed reads list, total.
func listed(t *testing.T, srv *httptest.Server, path string) ([]stock.Balance, string) {
	t.Helper()
	code, raw, h := call(t, srv, http.MethodGet, path, nil)
	require.Equal(t, http.StatusOK, code, string(raw))
	var rows []stock.Balance
	require.NoError(t, json.Unmarshal(raw, &rows))
	return rows, h.Get("X-Total-Count")
}

// The list hides empty balances.
func TestHandler_ListAndSummary(t *testing.T) {
	srv, ctx, tx := server(t)
	tag := "Daftar" + strconv.FormatInt(time.Now().UnixNano(), 36)
	a := named(t, ctx, tx, tag+" Alfa", "goods")
	b := named(t, ctx, tx, tag+" Beta", "goods")
	c := named(t, ctx, tx, tag+" Gamma", "goods")
	write(t, srv, "/stock/opening", opening(a, "2", "100"))
	write(t, srv, "/stock/opening", opening(b, "1", "500"))
	write(t, srv, "/stock/opening", opening(c, "1", "50"))
	// Outside the search, never listed.
	write(t, srv, "/stock/opening", opening(named(t, ctx, tx, "Diluar Pencarian", "goods"), "9", "9"))
	write(t, srv, "/stock/adjustments", stock.AdjustInput{ItemID: c, UnitID: unit, ExpectedQty: "1", CountedQty: "0", Reason: "Hilang"})

	rows, total := listed(t, srv, "/stock?q="+tag)
	assert.Equal(t, "2", total)
	require.Len(t, rows, 2)
	assert.Equal(t, a, rows[0].ItemID)

	rows, total = listed(t, srv, "/stock?q="+tag+"&empty=1&sortBy=value&sortDir=desc&limit=2")
	assert.Equal(t, "3", total)
	require.Len(t, rows, 2)
	assert.Equal(t, []int64{b, a}, []int64{rows[0].ItemID, rows[1].ItemID})
	rows, _ = listed(t, srv, "/stock?q="+tag+"&empty=1&sortBy=qty&sortDir=asc")
	assert.Equal(t, c, rows[0].ItemID)
	assert.Nil(t, rows[0].AvgCost, "absent at 0 qty")
	assert.Equal(t, "0.00", rows[0].Value)

	code, raw, _ := call(t, srv, http.MethodGet, "/stock/summary?q="+tag, nil)
	require.Equal(t, http.StatusOK, code)
	var s stock.Summary
	require.NoError(t, json.Unmarshal(raw, &s))
	assert.Equal(t, stock.Summary{TotalValue: "700.00"}, s)
}

// Ledger keeps running balance.
func TestHandler_Movements(t *testing.T) {
	srv, ctx, tx := server(t)
	item := named(t, ctx, tx, "Stok Riwayat Cat", "goods")
	write(t, srv, "/stock/opening", opening(item, "3", "100"))
	write(t, srv, "/stock/adjustments", stock.AdjustInput{ItemID: item, UnitID: unit, ExpectedQty: "3", CountedQty: "2", Reason: "Tumpah"})

	path := fmt.Sprintf("/stock/%d/%d/movements", item, unit)
	code, raw, h := call(t, srv, http.MethodGet, path, nil)
	require.Equal(t, http.StatusOK, code, string(raw))
	assert.Equal(t, "2", h.Get("X-Total-Count"))
	var ms []stock.Movement
	require.NoError(t, json.Unmarshal(raw, &ms))
	require.Len(t, ms, 2)
	assert.Equal(t, []string{"2.00", "3.00"}, []string{ms[0].BalanceQty, ms[1].BalanceQty})
	assert.Equal(t, []string{"200.00", "300.00"}, []string{ms[0].BalanceValue, ms[1].BalanceValue})

	code, raw, _ = call(t, srv, http.MethodGet, path+"?limit=1&offset=1", nil)
	require.Equal(t, http.StatusOK, code)
	require.NoError(t, json.Unmarshal(raw, &ms))
	require.Len(t, ms, 1)
	assert.Equal(t, stock.KindOpening, ms[0].Kind)

	for path, want := range map[string]int{
		fmt.Sprintf("/stock/%d/%d/movements", item, 32000): http.StatusNotFound,
		fmt.Sprintf("/stock/%d/%d", item, 32000):           http.StatusNotFound,
		fmt.Sprintf("/stock/x/%d", unit):                   http.StatusBadRequest,
		fmt.Sprintf("/stock/%d/x", item):                   http.StatusBadRequest,
		fmt.Sprintf("/stock/%d/40000/movements", item):     http.StatusBadRequest,
	} {
		code, _, _ := call(t, srv, http.MethodGet, path, nil)
		assert.Equal(t, want, code, path)
	}
}

// Failing database is 500.
func TestHandler_ErrorPaths(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	item := named(t, ctx, tx, "Stok Gagal Baut", "goods")
	_, err := tx.Exec(ctx, `SELECT fn_stock_opening($1, $2, 2, 10, NULL, 1)`, item, unit)
	require.NoError(t, err)
	key := fmt.Sprintf("/stock/%d/%d", item, unit)
	open := opening(named(t, ctx, tx, "Stok Gagal Mur", "goods"), "1", "1")
	for _, c := range []struct {
		name, method, path string
		body               any
		after              int
	}{
		{"list", http.MethodGet, "/stock", nil, 0},
		{"list data", http.MethodGet, "/stock", nil, 1},
		{"summary", http.MethodGet, "/stock/summary", nil, 0},
		{"get", http.MethodGet, key, nil, 0},
		{"movements key", http.MethodGet, key + "/movements", nil, 0},
		{"movements count", http.MethodGet, key + "/movements", nil, 1},
		{"movements data", http.MethodGet, key + "/movements", nil, 2},
		{"opening", http.MethodPost, "/stock/opening", open, 0},
		{"opening read", http.MethodPost, "/stock/opening", open, 1},
		{"opening rows", http.MethodPost, "/stock/opening", open, 2},
		{"adjust", http.MethodPost, "/stock/adjustments", stock.AdjustInput{ItemID: item, UnitID: unit, ExpectedQty: "2", CountedQty: "1", Reason: "x"}, 0},
		{"take", http.MethodPost, "/stock/takes", stock.TakeInput{PoItemID: 1, Qty: "1"}, 0},
		{"return", http.MethodPost, "/stock/returns", stock.TakeInput{PoItemID: 1, Qty: "1"}, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			sp, err := tx.Begin(ctx)
			require.NoError(t, err)
			defer func() { _ = sp.Rollback(ctx) }()
			srv := mount(t, &testutil.CountingExec{Inner: sp, FailAfter: c.after})
			code, raw, _ := call(t, srv, c.method, c.path, c.body)
			assert.Equal(t, http.StatusInternalServerError, code, string(raw))
		})
	}
}

// Opening follows its unit's product.
func TestHandler_Opening_UsesProductOfItsUnit(t *testing.T) {
	srv, ctx, tx := server(t)
	box := named(t, ctx, tx, "Sarung Tangan Stok Uji", "goods")
	in := opening(box, "50", "2000")
	in.UnitID = testutil.UnitID(t, ctx, tx, "PCS")
	require.NotEqual(t, unit, in.UnitID)
	m := write(t, srv, "/stock/opening", in)

	var held, sibling int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT item_id, fn_item_unit_sibling($2, $3) FROM stock_movements WHERE id = $1`,
		m.ID, box, in.UnitID).Scan(&held, &sibling))
	assert.NotEqual(t, box, held)
	assert.Equal(t, sibling, held, "where a new PCS line points")
	p := refused(t, srv, "/stock/opening", in, http.StatusConflict)
	assert.Contains(t, p.Detail, "sudah tercatat")
}
