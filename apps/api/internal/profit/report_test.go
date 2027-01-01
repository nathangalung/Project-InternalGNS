package profit_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/xuri/excelize/v2"

	"github.com/nathangalung/internalgns/apps/api/internal/profit"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/db"
	"github.com/nathangalung/internalgns/apps/api/internal/shared/deps"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// server mounts profit over exec.
func server(t *testing.T, exec db.Executor) *httptest.Server {
	t.Helper()
	r := chi.NewRouter()
	r.Mount("/profit", profit.Routes(deps.Deps{Pool: exec, Queries: testutil.Store(t)}))
	srv := httptest.NewServer(r)
	t.Cleanup(srv.Close)
	return srv
}

// get reads status, body, header.
func get(t *testing.T, srv *httptest.Server, path string) (int, []byte, http.Header) {
	t.Helper()
	res, err := srv.Client().Get(srv.URL + path)
	require.NoError(t, err)
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	require.NoError(t, err)
	return res.StatusCode, body, res.Header
}

// client adds a report client.
func client(t *testing.T, ctx context.Context, tx pgx.Tx, name string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, tx.QueryRow(ctx, `
		INSERT INTO company_client (number, name, country_code, created_by, updated_by)
		VALUES (fn_next_client_number(), $1, 'IDN', 1, 1) RETURNING id`, name).Scan(&id))
	return id
}

// placePO sets client, date, status.
func placePO(t *testing.T, ctx context.Context, tx pgx.Tx, lines []testutil.POLine, client int64, date, status string) (int64, []int64) {
	t.Helper()
	po, ids := testutil.AcceptedPO(t, ctx, tx, lines, "")
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET company_client_id = $2, po_date = $3::date, status = $4
		WHERE id = $1`, po, client, date, status)
	require.NoError(t, err)
	return po, ids
}

// reportFixture holds the report POs.
type reportFixture struct {
	srv                     *httptest.Server
	k1, k2                  int64
	estimate, actual, other int64
	cancelled               int64
}

func newReportFixture(t *testing.T) (context.Context, pgx.Tx, reportFixture) {
	t.Helper()
	ctx, tx := testutil.BeginTx(t)
	f := reportFixture{srv: server(t, tx)}
	f.k1 = client(t, ctx, tx, "Laporan Laba Satu")
	f.k2 = client(t, ctx, tx, "Laporan Laba Dua")
	f.estimate, _ = placePO(t, ctx, tx, goodsPair, f.k1, "2035-01-10", "ON_PROGRESS")
	var lines []int64
	f.actual, lines = placePO(t, ctx, tx, singleGoods, f.k1, "2035-02-15", "DELIVERED")
	receive(t, ctx, tx, "received", lines[0], "10", "4800", "200", "10")
	f.other, _ = placePO(t, ctx, tx, singleGoods, f.k2, "2035-01-20", "PENDING")
	f.cancelled, _ = placePO(t, ctx, tx, singleGoods, f.k1, "2035-01-12", "CANCELLED")
	return ctx, tx, f
}

// ids reads report row ids.
func ids(t *testing.T, body []byte) []int64 {
	t.Helper()
	var rows []profit.ReportRow
	require.NoError(t, json.Unmarshal(body, &rows))
	out := make([]int64, len(rows))
	for i, r := range rows {
		out[i] = r.PoID
	}
	return out
}

// Report filters, sorts and pages.
func TestHandler_Report_Filters(t *testing.T) {
	_, _, f := newReportFixture(t)
	k1, k2 := strconv.FormatInt(f.k1, 10), strconv.FormatInt(f.k2, 10)
	cases := []struct {
		name  string
		query string
		want  []int64
		total string
	}{
		{"single client, newest first, no cancelled", "clientId=" + k1, []int64{f.actual, f.estimate}, "2"},
		{"from a date", "clientId=" + k1 + "&dateFrom=2035-02-01", []int64{f.actual}, "1"},
		{"up to a date", "clientId=" + k1 + "&dateTo=2035-01-31", []int64{f.estimate}, "1"},
		{"a period of another client", "clientId=" + k2 + "&dateFrom=2035-01-01&dateTo=2035-01-31", []int64{f.other}, "1"},
		{"Aktual only", "clientId=" + k1 + "&label=actual", []int64{f.actual}, "1"},
		{"Estimasi only", "clientId=" + k1 + "&label=estimate", []int64{f.estimate}, "1"},
		{"an unknown label filters nothing", "clientId=" + k1 + "&label=lain", []int64{f.actual, f.estimate}, "2"},
		{"profit low to high", "clientId=" + k1 + "&sortBy=profit&sortDir=asc", []int64{f.actual, f.estimate}, "2"},
		{"profit high to low", "clientId=" + k1 + "&sortBy=profit&sortDir=desc", []int64{f.estimate, f.actual}, "2"},
		{"margin high to low", "clientId=" + k1 + "&sortBy=margin", []int64{f.actual, f.estimate}, "2"},
		{"oldest first", "clientId=" + k1 + "&sortBy=date&sortDir=asc", []int64{f.estimate, f.actual}, "2"},
		{"second page", "clientId=" + k1 + "&limit=1&offset=1", []int64{f.estimate}, "2"},
		{"client 0 filters nothing", "clientId=0&dateFrom=2035-01-01&dateTo=2035-02-28", []int64{f.actual, f.other, f.estimate}, "3"},
		{"a bad client filters nothing", "clientId=x&dateFrom=2035-01-01&dateTo=2035-02-28", []int64{f.actual, f.other, f.estimate}, "3"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			code, body, header := get(t, f.srv, "/profit/report?"+c.query)
			require.Equal(t, http.StatusOK, code, string(body))
			assert.Equal(t, c.want, ids(t, body))
			assert.Equal(t, c.total, header.Get("X-Total-Count"))
		})
	}
}

// A row carries PO figures.
func TestHandler_Report_RowFields(t *testing.T) {
	ctx, tx, f := newReportFixture(t)
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET po_number = 'PO-LABA-9', delivery_note_number = 'DN-LABA-9'
		WHERE id = $1`, f.actual)
	require.NoError(t, err)
	code, body, _ := get(t, f.srv, "/profit/report?label=actual&clientId="+strconv.FormatInt(f.k1, 10))
	require.Equal(t, http.StatusOK, code)
	var rows []profit.ReportRow
	require.NoError(t, json.Unmarshal(body, &rows))
	require.Len(t, rows, 1)
	r := rows[0]
	var quotation int64
	require.NoError(t, tx.QueryRow(ctx, `SELECT quotation_id FROM purchase_orders WHERE id = $1`, f.actual).Scan(&quotation))
	assert.Equal(t, quotation, r.QuotationID)
	assert.Equal(t, new("PO-LABA-9"), r.PoNumber)
	assert.Equal(t, new("DN-LABA-9"), r.DeliveryNoteNumber)
	assert.Equal(t, "2035-02-15", r.PoDate)
	assert.Equal(t, "DELIVERED", r.PoStatus)
	assert.Equal(t, f.k1, r.ClientID)
	assert.Equal(t, "Laporan Laba Satu", r.ClientName)
	assert.NoError(t, sameRow(profitRow{
		sales: r.SalesValue, ship: "0", est: r.EstimatedCost, act: "48200", cost: r.Cost,
		estProfit: r.EstimatedProfit, profit: r.Profit, margin: *r.MarginPct,
		total: r.LinesTotal, covered: r.LinesCovered, actual: r.IsActual,
	}, profitRow{"100000", "0", "50000", "48200", "48200", "50000", "51800", "51.80", 1, 1, true}))
}

// Totals match the filtered rows.
func TestHandler_Summary(t *testing.T) {
	_, _, f := newReportFixture(t)
	code, body, _ := get(t, f.srv, "/profit/report/summary?clientId="+strconv.FormatInt(f.k1, 10))
	require.Equal(t, http.StatusOK, code, string(body))
	var s profit.ReportSummary
	require.NoError(t, json.Unmarshal(body, &s))
	assert.Equal(t, profit.ReportSummary{
		SalesValue: "220000.00", Profit: "111800.00", MarginPct: new("50.82"),
		ActualCount: 1, EstimateCount: 1,
	}, s)

	code, body, _ = get(t, f.srv, "/profit/report/summary?clientId=999999999")
	require.Equal(t, http.StatusOK, code)
	var none profit.ReportSummary
	require.NoError(t, json.Unmarshal(body, &none))
	assert.Equal(t, profit.ReportSummary{SalesValue: "0", Profit: "0"}, none, "no rows, no margin")
}

// Export carries the rows.
func TestHandler_Export(t *testing.T) {
	ctx, tx, f := newReportFixture(t)
	_, err := tx.Exec(ctx, `UPDATE purchase_orders SET po_number = 'PO-EKSPOR-1' WHERE id = $1`, f.actual)
	require.NoError(t, err)
	code, body, header := get(t, f.srv, "/profit/report/export.xlsx?clientId="+strconv.FormatInt(f.k1, 10))
	require.Equal(t, http.StatusOK, code, string(body))
	assert.Contains(t, header.Get("Content-Disposition"), "profit-report-export")
	book, err := excelize.OpenReader(strings.NewReader(string(body)))
	require.NoError(t, err)
	defer func() { _ = book.Close() }()
	rows, err := book.GetRows("Laporan Laba")
	require.NoError(t, err)
	require.Len(t, rows, 3)
	assert.Equal(t, []string{
		"No. PO", "No. Surat Jalan", "Tanggal PO", "Klien", "Status PO", "Nilai Penjualan",
		"Biaya Estimasi", "Biaya Terkini", "Laba Estimasi", "Laba Terkini", "Margin", "Status Laba", "Baris Tercatat",
	}, rows[0])
	assert.Equal(t, []string{
		"PO-EKSPOR-1", "", "2035-02-15", "Laporan Laba Satu", "Dikirim", "100,000.00",
		"50,000.00", "48,200.00", "50,000.00", "51,800.00", "51.80", "Aktual", "1 dari 1",
	}, rows[1])
	assert.Equal(t, []string{
		"", "", "2035-01-10", "Laporan Laba Satu", "Dalam Progres", "120,000.00",
		"60,000.00", "60,000.00", "60,000.00", "60,000.00", "50.00", "Estimasi", "0 dari 2",
	}, rows[2])
	cell, err := book.GetCellType("Laporan Laba", "F2")
	require.NoError(t, err)
	assert.NotEqual(t, excelize.CellTypeSharedString, cell, "money is a number")
}

// A PO, cancelled POs too.
func TestHandler_PO(t *testing.T) {
	ctx, tx, f := newReportFixture(t)
	code, body, _ := get(t, f.srv, "/profit/purchase-orders/"+strconv.FormatInt(f.actual, 10))
	require.Equal(t, http.StatusOK, code, string(body))
	var p profit.POProfit
	require.NoError(t, json.Unmarshal(body, &p))
	assert.Equal(t, f.actual, p.PoID)
	assert.True(t, p.IsActual)
	assert.Equal(t, "51800.00", p.Profit)
	assert.False(t, p.ServiceUncounted)

	// Planned Jasa says it waits.
	po, lines := testutil.AcceptedPO(t, ctx, tx, goodsAndService, "")
	uncounted := func() bool {
		code, body, _ := get(t, f.srv, "/profit/purchase-orders/"+strconv.FormatInt(po, 10))
		require.Equal(t, http.StatusOK, code, string(body))
		var got profit.POProfit
		require.NoError(t, json.Unmarshal(body, &got))
		return got.ServiceUncounted
	}
	assert.True(t, uncounted())
	receive(t, ctx, tx, "received", lines[1], "1", "8000", "0", "1")
	assert.False(t, uncounted())

	code, body, _ = get(t, f.srv, "/profit/purchase-orders/"+strconv.FormatInt(f.cancelled, 10))
	require.Equal(t, http.StatusOK, code, string(body))
	require.NoError(t, json.Unmarshal(body, &p))
	assert.Equal(t, f.cancelled, p.PoID)
	assert.False(t, p.IsActual)

	code, _, _ = get(t, f.srv, "/profit/purchase-orders/999999999")
	assert.Equal(t, http.StatusNotFound, code)
	code, _, _ = get(t, f.srv, "/profit/purchase-orders/abc")
	assert.Equal(t, http.StatusBadRequest, code)
}

// Read failures answer 500.
func TestHandler_ReadFaults(t *testing.T) {
	for _, path := range []string{
		"/profit/purchase-orders/1", "/profit/report", "/profit/report/summary", "/profit/report/export.xlsx",
	} {
		t.Run(path, func(t *testing.T) {
			srv := server(t, testutil.FakeExec{})
			res, err := srv.Client().Get(srv.URL + path)
			require.NoError(t, err)
			defer res.Body.Close()
			testutil.AssertInternalProblem(t, res)
		})
	}
}

// Late read failures are errors.
func TestRepo_LateReadFaults(t *testing.T) {
	ctx := context.Background()
	pool := testutil.Pool(t)
	store := testutil.Store(t)
	cases := []struct {
		name string
		call func() error
	}{
		{"report rows query", func() error {
			_, _, err := profit.NewRepo(&testutil.CountingExec{Inner: pool, FailAfter: 1}, store).
				Report(ctx, profit.ReportFilter{})
			return err
		}},
		{"report rows stream", func() error {
			_, _, err := profit.NewRepo(&testutil.BrokenStreamExec{Inner: pool}, store).Report(ctx, profit.ReportFilter{})
			return err
		}},
		{"summary stream", func() error {
			_, err := profit.NewRepo(&testutil.BrokenStreamExec{Inner: pool}, store).Summary(ctx, profit.ReportFilter{})
			return err
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			assert.ErrorIs(t, c.call(), testutil.ErrFake)
		})
	}
}

// Labels name the profit status.
func TestLabelOf(t *testing.T) {
	assert.Equal(t, "Aktual", profit.LabelOf(true))
	assert.Equal(t, "Estimasi", profit.LabelOf(false))
}
