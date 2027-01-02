package purchases_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// nos lists purchase numbers.
func nos(rows []purchases.Purchase) []string {
	out := make([]string, len(rows))
	for i, r := range rows {
		out[i] = r.PurchaseNo
	}
	return out
}

func TestHandler_List(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	vendor := newVendor(t, ctx, tx, "Toko Daftar")
	item := newItem(t, ctx, tx, "goods")
	var itemName string
	require.NoError(t, tx.QueryRow(ctx, `SELECT name FROM items WHERE id = $1`, item).Scan(&itemName))
	mk := func(date, receipt, price string, receive bool) purchases.Purchase {
		in := purchaseInput(vendor, date, "0", line(item, "1", price, 0))
		in.ReceiptNo = &receipt
		var p purchases.Purchase
		code, prob := call(t, srv, http.MethodPost, "/purchases", in, nil, &p)
		require.Equal(t, http.StatusCreated, code, prob.Detail)
		if receive {
			receiveByHTTP(t, ctx, srv, tx, &p)
		}
		return p
	}
	a := mk("2026-11-01", "NOTA-A", "300", false)
	b := mk("2026-11-15", "NOTA-B", "100", true)
	c := mk("2026-12-01", "NOTA-C", "200", false)
	base := fmt.Sprintf("/purchases?vendorId=%d", vendor)
	// PB-00001/GNS/XII/2026 -> XII/2026
	period := strings.SplitN(a.PurchaseNo, "/", 3)[2]

	for _, tc := range []struct {
		query string
		want  []purchases.Purchase
		total string
	}{
		{"", []purchases.Purchase{c, b, a}, "3"},
		{"&sortBy=total&sortDir=asc", []purchases.Purchase{b, c, a}, "3"},
		{"&sortBy=no&sortDir=asc", []purchases.Purchase{a, b, c}, "3"},
		{"&status=ordered", []purchases.Purchase{c, a}, "2"},
		{"&status=received,cancelled", []purchases.Purchase{b}, "1"},
		{"&dateFrom=2026-11-10&dateTo=2026-11-30", []purchases.Purchase{b}, "1"},
		{"&q=nota-c", []purchases.Purchase{c}, "1"},
		{"&q=" + url.QueryEscape(period), []purchases.Purchase{c, b, a}, "3"},
		{"&q=" + url.QueryEscape("1/1999"), nil, "0"},
		{"&noReceipt=1", []purchases.Purchase{c, a}, "2"},
		{"&limit=1&offset=2", []purchases.Purchase{a}, "3"},
	} {
		t.Run(tc.query, func(t *testing.T) {
			res := testutil.DoJSON(t, srv, http.MethodGet, base+tc.query, nil, nil)
			defer res.Body.Close()
			require.Equal(t, http.StatusOK, res.StatusCode)
			assert.Equal(t, tc.total, res.Header.Get("X-Total-Count"))
			var rows []purchases.Purchase
			require.NoError(t, decode(res, &rows))
			assert.Equal(t, nos(tc.want), nos(rows))
		})
	}

	// Search spans vendor, item, number.
	const code6 = "790269"
	_, err := tx.Exec(ctx, `UPDATE items SET impa_code = NULL WHERE impa_code = $1`, code6)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE items SET impa_code = $1 WHERE id = $2`, code6, item)
	require.NoError(t, err)
	for _, q := range []string{itemName, a.VendorName, a.PurchaseNo, code6} {
		var rows []purchases.Purchase
		code, _ := call(t, srv, http.MethodGet, "/purchases?q="+urlQuery(q), nil, nil, &rows)
		require.Equal(t, http.StatusOK, code)
		assert.Contains(t, nos(rows), a.PurchaseNo, q)
	}
	// Vendor 0 is no filter.
	var rows []purchases.Purchase
	code, _ := call(t, srv, http.MethodGet, "/purchases?vendorId=0&q="+urlQuery(a.PurchaseNo), nil, nil, &rows)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, nos([]purchases.Purchase{a}), nos(rows))
	code, _ = call(t, srv, http.MethodGet, base+"&status=received", nil, nil, &rows)
	require.Equal(t, http.StatusOK, code)
	require.Len(t, rows, 1)
	assert.Equal(t, "Diterima", rows[0].StatusLabel)
	assert.Nil(t, rows[0].Lines, "the list carries no lines")
}

// needsOf lists needs and total.
func needsOf(t *testing.T, srv *httptest.Server, query string) ([]purchases.Need, string) {
	t.Helper()
	res := testutil.DoJSON(t, srv, http.MethodGet, "/purchases/needs?"+query, nil, nil)
	defer res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
	var needs []purchases.Need
	require.NoError(t, decode(res, &needs))
	return needs, res.Header.Get("X-Total-Count")
}

// kindOf reads a line's kind.
func kindOf(t *testing.T, srv *httptest.Server, po, line int64) string {
	t.Helper()
	var cov purchases.PoCoverage
	code, _ := call(t, srv, http.MethodGet, fmt.Sprintf("/purchases/by-po/%d", po), nil, nil, &cov)
	require.Equal(t, http.StatusOK, code)
	for _, l := range cov.Lines {
		if l.PoItemID == line {
			return l.Kind
		}
	}
	t.Fatalf("line %d not covered", line)
	return ""
}

// needIDs lists PO line ids.
func needIDs(needs []purchases.Need) []int64 {
	out := make([]int64, len(needs))
	for i, n := range needs {
		out[i] = n.PoItemID
	}
	return out
}

func TestHandler_Needs(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	f := newPO(t, ctx, tx,
		testutil.POLine{Name: "Butuh Uji", Qty: "10", Price: "2000", Cost: "1000"},
		testutil.POLine{Name: "Jasa Butuh Uji", Kind: "service", Qty: "2", Price: "9000", Cost: "5000"},
		testutil.POLine{Name: "Pesan Penuh Uji", Qty: "3", Price: "2000", Cost: "1000"},
		testutil.POLine{Name: "Ongkir Butuh Uji", Kind: "delivery", Qty: "1", Price: "500", Cost: "100"})
	r := repoOf(t, tx)
	_, err := r.Save(ctx, 0, 0, purchaseInput(testutil.SeedVendorID, "2026-12-01", "0",
		line(f.items[0], "4", "1000", f.lines[0]), line(f.items[2], "3", "1000", f.lines[2])), seedUser)
	require.NoError(t, err)
	in := purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(f.items[0], "3", "1000", f.lines[0]))
	_, err = saveReceived(ctx, r, tx, in)
	require.NoError(t, err)
	amount := "5000"
	testutil.PostStock(t, ctx, tx, f.items[0], "opening", "5", &amount, nil, nil)

	// Ordered and unbilled lines drop.
	needs, total := needsOf(t, srv, fmt.Sprintf("poId=%d", f.po))
	assert.Equal(t, "2", total)
	require.Equal(t, []int64{f.lines[0], f.lines[1]}, needIDs(needs))
	n := needs[0]
	for what, pair := range map[string][2]string{
		"qty": {n.Qty, "10"}, "covered": {n.CoveredQty, "3"}, "ordered": {n.OrderedQty, "4"},
		"need": {n.NeedQty, "3"}, "stock": {n.StockQty, "5"},
	} {
		assert.True(t, sameDec(pair[0], pair[1]), "%s %s", what, pair[0])
	}
	assert.True(t, sameDec(needs[1].NeedQty, "2"), "an outsourced service is bought too")
	needs, total = needsOf(t, srv, "q="+urlQuery(n.ItemName))
	assert.Equal(t, "1", total)
	assert.Equal(t, []int64{f.lines[0]}, needIDs(needs))

	_, err = tx.Exec(ctx, `UPDATE purchase_order_items SET item_code = '790269' WHERE id = $1`, f.lines[0])
	require.NoError(t, err)
	needs, _ = needsOf(t, srv, fmt.Sprintf("q=790269&poId=%d", f.po))
	assert.Equal(t, []int64{f.lines[0]}, needIDs(needs))

	// A single product and unit.
	needs, _ = needsOf(t, srv, fmt.Sprintf("itemId=%d", f.items[0]))
	assert.Equal(t, []int64{f.lines[0]}, needIDs(needs))
	assert.Equal(t, "goods", kindOf(t, srv, f.po, f.lines[0]))
	assert.Equal(t, "service", kindOf(t, srv, f.po, f.lines[1]))
	needs, _ = needsOf(t, srv, fmt.Sprintf("itemId=%d&unitId=%d", f.items[0], n.UnitID))
	assert.Equal(t, []int64{f.lines[0]}, needIDs(needs))
	needs, _ = needsOf(t, srv, fmt.Sprintf("itemId=%d&unitId=%d", f.items[0], n.UnitID+1))
	assert.Empty(t, needs)

	// Linking still sees ordered lines.
	needs, _ = needsOf(t, srv, fmt.Sprintf("linkable=1&poId=%d", f.po))
	require.Equal(t, []int64{f.lines[0], f.lines[1], f.lines[2]}, needIDs(needs))
	assert.True(t, sameDec(needs[2].NeedQty, "0"), "already ordered")
	assert.True(t, sameDec(needs[2].OrderedQty, "3"))
	needs, _ = needsOf(t, srv, fmt.Sprintf("linkable=1&itemId=%d", f.items[2]))
	assert.Equal(t, []int64{f.lines[2]}, needIDs(needs))
	// No unit holds this id.
	needs, _ = needsOf(t, srv, fmt.Sprintf("poId=%d&unitId=40000", f.po))
	assert.Empty(t, needs)

	// Untracked POs list by name.
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET purchase_tracked = FALSE WHERE id = $1`, f.po)
	require.NoError(t, err)
	needs, _ = needsOf(t, srv, "q="+urlQuery(n.ItemName))
	assert.Empty(t, needs)
	needs, _ = needsOf(t, srv, fmt.Sprintf("ids=%d,x&clientId=1", f.lines[1]))
	assert.Equal(t, []int64{f.lines[1]}, needIDs(needs))

	// Delivered POs list by name only.
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET status = 'DELIVERED', purchase_tracked = TRUE WHERE id = $1`, f.po)
	require.NoError(t, err)
	needs, _ = needsOf(t, srv, "q="+urlQuery(n.ItemName))
	assert.Empty(t, needs)
	// Ordered lines never fill the page.
	needs, _ = needsOf(t, srv, fmt.Sprintf("poId=%d", f.po))
	assert.Equal(t, []int64{f.lines[0], f.lines[1]}, needIDs(needs))
	// A late nota still links.
	needs, _ = needsOf(t, srv, fmt.Sprintf("linkable=1&poId=%d", f.po))
	assert.Len(t, needs, 3)
	_, err = tx.Exec(ctx, `UPDATE purchase_orders SET status = 'CANCELLED' WHERE id = $1`, f.po)
	require.NoError(t, err)
	needs, _ = needsOf(t, srv, fmt.Sprintf("linkable=1&poId=%d", f.po))
	assert.Empty(t, needs)
}

func TestHandler_ByPO(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	f := newPO(t, ctx, tx,
		testutil.POLine{Name: "Sumber Uji", Qty: "10", Price: "2000", Cost: "1000"},
		testutil.POLine{Name: "Sumber Dua Uji", Qty: "1", Price: "2000", Cost: "1000"})
	var today string
	require.NoError(t, tx.QueryRow(ctx, `SELECT CURRENT_DATE::text`).Scan(&today))
	in := purchaseInput(testutil.SeedVendorID, today, "0", line(f.items[0], "6", "1100", f.lines[0]))
	r := repoOf(t, tx)
	id, err := saveReceived(ctx, r, tx, in)
	require.NoError(t, err)
	// Cancelled notas are no source.
	gone, err := r.Save(ctx, 0, 0, purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(f.items[1], "1", "900", f.lines[1])), seedUser)
	require.NoError(t, err)
	reason := "Batal"
	err = r.ChangeStatus(ctx, gone, 0, purchases.StatusInput{To: purchases.StatusCancelled, Reason: &reason}, seedUser)
	require.NoError(t, err)
	amount := "4000"
	testutil.PostStock(t, ctx, tx, f.items[0], "opening", "4", &amount, nil, nil)
	testutil.PostStock(t, ctx, tx, f.items[0], "take", "-4", nil, &f.po, &f.lines[0])

	var cov purchases.PoCoverage
	code, _ := call(t, srv, http.MethodGet, fmt.Sprintf("/purchases/by-po/%d", f.po), nil, nil, &cov)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, f.po, cov.PoID)
	require.Len(t, cov.Lines, 2)
	l := cov.Lines[0]
	assert.True(t, l.Billed)
	assert.True(t, sameDec(l.ReceivedQty, "6"))
	assert.True(t, sameDec(l.TakenQty, "4"))
	assert.True(t, sameDec(l.OpenQty, "0"))
	assert.True(t, sameDec(l.ActualCost, "10600"), l.ActualCost)
	require.Len(t, l.Sources, 2)
	assert.Equal(t, "purchase", l.Sources[0].Kind)
	assert.Equal(t, id, *l.Sources[0].PurchaseID)
	assert.Equal(t, purchases.StatusReceived, *l.Sources[0].PurchaseStatus)
	assert.True(t, sameDec(l.Sources[0].Cost, "6600"))
	assert.Equal(t, "stock", l.Sources[1].Kind)
	assert.True(t, sameDec(l.Sources[1].Qty, "4"))
	assert.True(t, sameDec(l.Sources[1].Cost, "4000"))
	assert.Equal(t, today, l.Sources[0].Date)
	assert.Equal(t, today, l.Sources[1].Date)
	assert.Empty(t, cov.Lines[1].Sources)
}

func decode(res *http.Response, out any) error { return json.NewDecoder(res.Body).Decode(out) }

func urlQuery(s string) string { return url.QueryEscape(s) }

// Ongkir never enters a nota price.
func TestHandler_Needs_PriceExcludesShipping(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Ongkir Ganda Uji", Qty: "10", Price: "20000", Cost: "1"})
	r := repoOf(t, tx)
	vendor := newVendor(t, ctx, tx, "Toko Ongkir")
	for _, price := range []string{"9000", "10000"} {
		_, err := r.Save(ctx, 0, 0, purchaseInput(vendor, time.Now().Format(time.DateOnly), "6000", line(f.items[0], "4", price, 0)), seedUser)
		require.NoError(t, err)
	}
	// The PO names its own first.
	needs, _ := needsOf(t, srv, fmt.Sprintf("poId=%d", f.po))
	require.Len(t, needs, 1)
	assert.Equal(t, testutil.SeedVendorID, *needs[0].VendorID)
	assert.True(t, sameDec(*needs[0].UnitCost, "1"), *needs[0].UnitCost)

	_, err := tx.Exec(ctx, `UPDATE purchase_order_items SET vendor_product_id = NULL WHERE id = $1`, f.lines[0])
	require.NoError(t, err)
	needs, _ = needsOf(t, srv, fmt.Sprintf("poId=%d", f.po))
	require.Len(t, needs, 1)
	require.NotNil(t, needs[0].UnitCost)
	assert.Equal(t, vendor, *needs[0].VendorID)
	assert.True(t, sameDec(*needs[0].UnitCost, "10000"), *needs[0].UnitCost)
}

// Prices keep to their unit.
func TestHandler_Needs_PriceKeepsToItsUnit(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Beda Satuan Uji", Qty: "10", Price: "20000", Cost: "12000"})
	vendor := newVendor(t, ctx, tx, "Toko Satuan")
	_, err := repoOf(t, tx).Save(ctx, 0, 0, purchaseInput(vendor, time.Now().Format(time.DateOnly), "0", line(f.items[0], "4", "120000", 0)), seedUser)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE purchase_order_items SET vendor_product_id = NULL, unit_id = unit_id + 1 WHERE id = $1`, f.lines[0])
	require.NoError(t, err)
	needs, _ := needsOf(t, srv, fmt.Sprintf("poId=%d", f.po))
	require.Len(t, needs, 1)
	assert.Equal(t, vendor, *needs[0].VendorID)
	assert.Nil(t, needs[0].UnitCost, "another unit's price")
}

// Totals sort as shown.
func TestHandler_List_SortsByShownTotal(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	vendor, item := newVendor(t, ctx, tx, "Toko Retur"), newItem(t, ctx, tx, "goods")
	r := repoOf(t, tx)
	for _, price := range []string{"9000", "5000"} {
		_, err := r.Save(ctx, 0, 0, purchaseInput(vendor, "2026-12-01", "0", line(item, "1", price, 0)), seedUser)
		require.NoError(t, err)
	}
	po := newPO(t, ctx, tx, testutil.POLine{Name: "Retur Uji", Qty: "1", Price: "20000", Cost: "9000"}).po
	_, err := tx.Exec(ctx, `
		INSERT INTO purchase_returns (purchase_line_id, po_id, qty, refund_amount, created_by)
		SELECT pl.id, $2, 1, 8000, 1 FROM purchase_lines pl JOIN purchases p ON p.id = pl.purchase_id
		WHERE p.vendor_id = $1 AND pl.unit_price = 9000`, vendor, po)
	require.NoError(t, err)
	var rows []purchases.Purchase
	code, _ := call(t, srv, http.MethodGet, fmt.Sprintf("/purchases?vendorId=%d&sortBy=total&sortDir=desc", vendor), nil, nil, &rows)
	require.Equal(t, http.StatusOK, code)
	require.Len(t, rows, 2)
	assert.Equal(t, []string{"5000.00", "1000.00"}, []string{rows[0].Total, rows[1].Total})
}

// An old price stays blank.
func TestHandler_Needs_ExpiredPriceIsBlank(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Harga Lama Uji", Qty: "10", Price: "20000", Cost: "1"})
	vendor := newVendor(t, ctx, tx, "Toko Harga Lama")
	r := repoOf(t, tx)
	_, err := tx.Exec(ctx, `UPDATE purchase_order_items SET vendor_product_id = NULL WHERE id = $1`, f.lines[0])
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `UPDATE vendor_products SET last_quoted_at = NOW() - INTERVAL '8 months' WHERE item_id = $1`, f.items[0])
	require.NoError(t, err)

	for _, tc := range []struct {
		age, price string
		cost       *string
	}{
		{"INTERVAL '6 months' + INTERVAL '1 day'", "9000", nil},
		{"INTERVAL '6 months'", "9500", new("9500.00")},
	} {
		var day string
		require.NoError(t, tx.QueryRow(ctx, `SELECT (CURRENT_DATE - (`+tc.age+`))::date::text`).Scan(&day))
		_, err := r.Save(ctx, 0, 0, purchaseInput(vendor, day, "0", line(f.items[0], "1", tc.price, 0)), seedUser)
		require.NoError(t, err)
		needs, _ := needsOf(t, srv, fmt.Sprintf("poId=%d", f.po))
		require.Len(t, needs, 1)
		assert.Equal(t, vendor, *needs[0].VendorID, "the last vendor is still named")
		assert.Equal(t, tc.cost, needs[0].UnitCost, tc.age)
	}
}

// January restarts the count.
func TestHandler_List_NumbersAcrossNewYear(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Tahun Baru Uji", Qty: "10", Price: "2000", Cost: "1000"})
	vendor := newVendor(t, ctx, tx, "Toko Tahun Baru")
	r := repoOf(t, tx)
	order := func(qty string) int64 {
		t.Helper()
		id, err := r.Save(ctx, 0, 0, purchaseInput(vendor, "2026-12-01", "0", line(f.items[0], qty, "1000", f.lines[0])), seedUser)
		require.NoError(t, err)
		return id
	}
	var year int
	require.NoError(t, tx.QueryRow(ctx, `SELECT EXTRACT(YEAR FROM CURRENT_DATE)::int`).Scan(&year))
	december := order("4")
	last := fmt.Sprintf("PB-00150/GNS/XII/%d", year-1)
	_, err := tx.Exec(ctx, `UPDATE purchases SET purchase_no = $2 WHERE id = $1`, december, last)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `DELETE FROM doc_counters WHERE doc_type = 'PB' AND year >= $1 - 1`, year)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `INSERT INTO doc_counters (doc_type, year, last_seq) VALUES ('PB', $1 - 1, 150)`, year)
	require.NoError(t, err)

	order("6")
	// Arriving later keeps the old number.
	require.NoError(t, receive(ctx, r, tx, december))
	var rows []purchases.Purchase
	code, _ := call(t, srv, http.MethodGet, fmt.Sprintf("/purchases?vendorId=%d&sortBy=no&sortDir=asc", vendor), nil, nil, &rows)
	require.Equal(t, http.StatusOK, code)
	require.Len(t, rows, 2)
	assert.Equal(t, last, rows[0].PurchaseNo)
	assert.Regexp(t, fmt.Sprintf(`^PB-00001/GNS/[IVX]+/%d$`, year), rows[1].PurchaseNo)

	code, _ = call(t, srv, http.MethodGet, fmt.Sprintf("/purchases?vendorId=%d&q=%s", vendor, urlQuery(fmt.Sprintf("12/%d", year-1))), nil, nil, &rows)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, []string{last}, nos(rows))
}
