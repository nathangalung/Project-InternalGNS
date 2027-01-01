package purchases_test

import (
	"errors"
	"net/http"
	"strconv"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nathangalung/internalgns/apps/api/internal/purchases"
	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// Pairs agree with fn_change_purchase_status.
func TestTransitions_MatchTheDatabase(t *testing.T) {
	all := []purchases.Status{purchases.StatusOrdered, purchases.StatusShipped, purchases.StatusReceived, purchases.StatusCancelled}
	for _, from := range all {
		for _, to := range all {
			t.Run(string(from)+"-"+string(to), func(t *testing.T) {
				ctx, tx := testutil.BeginTx(t)
				f := newPO(t, ctx, tx, testutil.POLine{Name: "Pasangan Uji", Qty: "2", Price: "2000", Cost: "1000"})
				id := testutil.RecordPurchase(t, ctx, tx, string(from), []testutil.PurchaseLine{
					{ItemID: f.items[0], Qty: "2", Price: "1000", PoItemID: f.lines[0], PoQty: "2"},
				})
				base, err := attachReceipt(ctx, tx, id)
				require.NoError(t, err)
				reason := "Alasan uji"
				err = repoOf(t, tx).ChangeStatus(ctx, id, base, purchases.StatusInput{To: to, Reason: &reason}, seedUser)
				allowed := false
				for _, m := range purchases.Transitions[from] {
					allowed = allowed || m.To == to
				}
				switch {
				case from == to:
					require.NoError(t, err)
					v, err := versionOf(ctx, tx, id)
					require.NoError(t, err)
					assert.Equal(t, base, v, "no move keeps the version")
				case allowed:
					require.NoError(t, err)
					v, err := versionOf(ctx, tx, id)
					require.NoError(t, err)
					assert.Equal(t, base+1, v)
				default:
					var pg *pgconn.PgError
					require.ErrorAs(t, err, &pg)
					assert.Equal(t, "P0012", pg.Code)
				}
			})
		}
	}
}

func TestStatusLabels(t *testing.T) {
	want := map[purchases.Status]string{
		purchases.StatusOrdered: "Dipesan", purchases.StatusShipped: "Dikirim", purchases.StatusReceived: "Diterima", purchases.StatusCancelled: "Dibatalkan",
	}
	for s, l := range want {
		assert.Equal(t, l, purchases.StatusLabel(s))
	}
	assert.Equal(t, "lost", purchases.StatusLabel("lost"))
	got := purchases.AllowedTransitions(purchases.StatusOrdered)
	got[0].To = purchases.StatusCancelled
	assert.Equal(t, purchases.StatusShipped, purchases.AllowedTransitions(purchases.StatusOrdered)[0].To)
	assert.Empty(t, purchases.AllowedTransitions(purchases.StatusCancelled))
	for _, moves := range purchases.Transitions {
		for _, m := range moves {
			assert.Equal(t, m.To == purchases.StatusCancelled, m.RequiresNote)
		}
	}
}

func TestCancel_Ordered(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	item := newItem(t, ctx, tx, "goods")
	var p purchases.Purchase
	code, prob := call(t, srv, http.MethodPost, "/purchases", purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(item, "1", "1", 0)), nil, &p)
	require.Equal(t, http.StatusCreated, code, prob.Detail)

	code, prob = call(t, srv, http.MethodPatch, path(p.ID, "/status"), purchases.StatusInput{To: purchases.StatusCancelled}, &p.RowVersion, nil)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	assert.Equal(t, "Isi alasan pembatalan.", prob.Fields["reason"])

	reason := "  Salah vendor  "
	var got purchases.Purchase
	code, prob = call(t, srv, http.MethodPatch, path(p.ID, "/status"), purchases.StatusInput{To: purchases.StatusCancelled, Reason: &reason}, &p.RowVersion, &got)
	require.Equal(t, http.StatusOK, code, prob.Detail)
	assert.Equal(t, "Salah vendor", *got.CancelReason)
	assert.Empty(t, got.AllowedTransitions)

	code, prob = call(t, srv, http.MethodPatch, path(p.ID, "/status"), purchases.StatusInput{To: purchases.StatusReceived}, &got.RowVersion, nil)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	assert.Equal(t, "Status pembelian ini tidak dapat diubah ke Diterima.", prob.Detail)
	stock, _, err := stockOf(ctx, tx, item)
	require.NoError(t, err)
	assert.True(t, sameDec(stock, "0"))
}

func TestCancel_ReceivedReversesStock(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Lampu Uji", Qty: "2", Price: "2000", Cost: "1000"})
	r := repoOf(t, tx)
	in := purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(f.items[0], "5", "1000", f.lines[0]), line(f.items[0], "1", "1000", 0))
	id, err := saveReceived(ctx, r, tx, in)
	require.NoError(t, err)
	stock, _, err := stockOf(ctx, tx, f.items[0])
	require.NoError(t, err)
	require.True(t, sameDec(stock, "4"))

	reason := "Barang rusak semua"
	v, err := versionOf(ctx, tx, id)
	require.NoError(t, err)
	err = r.ChangeStatus(ctx, id, v, purchases.StatusInput{To: purchases.StatusCancelled, Reason: &reason}, seedUser)
	require.NoError(t, err)
	stock, value, err := stockOf(ctx, tx, f.items[0])
	require.NoError(t, err)
	assert.True(t, sameDec(stock, "0"), stock)
	assert.True(t, sameDec(value, "0"), value)
	_, _, open, err := coverage(ctx, tx, f.po, f.lines[0])
	require.NoError(t, err)
	assert.True(t, sameDec(open, "2"), "the PO part stops counting")
	var kinds int
	require.NoError(t, tx.QueryRow(ctx, `SELECT COUNT(*) FROM stock_movements WHERE kind = 'purchase_cancel'
		AND purchase_line_id IN (SELECT id FROM purchase_lines WHERE purchase_id = $1)`, id).Scan(&kinds))
	assert.Equal(t, 2, kinds)
}

func TestCancel_RefusedWhenStockUsed(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	item := newItem(t, ctx, tx, "goods")
	in := purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(item, "5", "1000", 0))
	var p purchases.Purchase
	code, prob := call(t, srv, http.MethodPost, "/purchases", in, nil, &p)
	require.Equal(t, http.StatusCreated, code, prob.Detail)
	receiveByHTTP(t, ctx, srv, tx, &p)
	testutil.PostStock(t, ctx, tx, item, "adjust", "-3", nil, nil, nil)

	reason := "Batal"
	code, prob = call(t, srv, http.MethodPatch, path(p.ID, "/status"), purchases.StatusInput{To: purchases.StatusCancelled, Reason: &reason}, &p.RowVersion, nil)
	assert.Equal(t, http.StatusConflict, code)
	u := p.Lines[0].UnitCode
	assert.Contains(t, prob.Detail, "tinggal 2 "+u+", kurang dari 5 "+u+" yang masuk dari pembelian ini. Kembalikan atau sesuaikan dulu stoknya.")
}

func TestMoveToStock(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	srv := server(t, tx)
	f := newPO(t, ctx, tx,
		testutil.POLine{Name: "Selang Uji", Qty: "10", Price: "2000", Cost: "1000"},
		testutil.POLine{Name: "Jasa Servis Uji", Kind: "service", Qty: "1", Price: "9000", Cost: "5000"})
	in := purchaseInput(testutil.SeedVendorID, "2026-12-01", "300", line(f.items[0], "10", "1000", f.lines[0]), line(f.items[1], "1", "2000", f.lines[1]))
	var p purchases.Purchase
	code, prob := call(t, srv, http.MethodPost, "/purchases", in, nil, &p)
	require.Equal(t, http.StatusCreated, code, prob.Detail)
	goods, service := p.Lines[0].ID, p.Lines[1].ID
	move := func(lineID int64, qty string, v int32) (int, purchases.Purchase, string) {
		var out purchases.Purchase
		code, prob := call(t, srv, http.MethodPost, path(p.ID, "/lines/"+itoa(lineID)+"/to-stock"), purchases.MoveToStockInput{Qty: qty}, &v, &out)
		return code, out, prob.Detail + prob.Fields["qty"]
	}

	// Dipesan splits the line.
	code, got, msg := move(goods, "4", p.RowVersion)
	require.Equal(t, http.StatusOK, code, msg)
	assert.True(t, sameDec(*got.Lines[0].PoQty, "6"))
	assert.True(t, sameDec(got.Lines[0].StockQty, "0"))
	require.Len(t, got.Lines, 3)
	assert.True(t, sameDec(got.Lines[2].StockQty, "4"))
	stock, _, err := stockOf(ctx, tx, f.items[0])
	require.NoError(t, err)
	assert.True(t, sameDec(stock, "0"))
	var note string
	require.NoError(t, tx.QueryRow(ctx, `SELECT note FROM po_status_history WHERE po_id = $1 ORDER BY id DESC LIMIT 1`, f.po).Scan(&note))
	assert.Regexp(t, `^Dialihkan ke stok, masuk saat barang diterima: 4 \S+ .+ dari PB-\d{5}/GNS/[IVX]+/\d{4}$`, note)

	for _, c := range []struct {
		name, qty string
		lineID    int64
		version   int32
		want      int
	}{
		{"above the PO part", "7", goods, got.RowVersion, http.StatusUnprocessableEntity},
		{"service", "1", service, got.RowVersion, http.StatusUnprocessableEntity},
		{"stale", "1", goods, got.RowVersion - 1, http.StatusConflict},
		{"version before the move", "1", goods, p.RowVersion, http.StatusConflict},
		{"another purchase's line", "1", 999999999, got.RowVersion, http.StatusNotFound},
	} {
		code, _, msg := move(c.lineID, c.qty, c.version)
		assert.Equal(t, c.want, code, "%s: %s", c.name, msg)
	}

	// Diterima moves value too.
	got.RowVersion, err = attachReceipt(ctx, tx, p.ID)
	require.NoError(t, err)
	code, prob = call(t, srv, http.MethodPatch, path(p.ID, "/status"), purchases.StatusInput{To: purchases.StatusReceived}, &got.RowVersion, &got)
	require.Equal(t, http.StatusOK, code, prob.Detail)
	stock, value, err := stockOf(ctx, tx, f.items[0])
	require.NoError(t, err)
	// Landed 10000 plus 250.
	assert.True(t, sameDec(stock, "4"), stock)
	assert.True(t, sameDec(value, "4100"), value)
	code, got, msg = move(goods, "1", got.RowVersion)
	require.Equal(t, http.StatusOK, code, msg)
	stock, value, err = stockOf(ctx, tx, f.items[0])
	require.NoError(t, err)
	assert.True(t, sameDec(stock, "5"), stock)
	assert.True(t, sameDec(value, "5125"), value)
	_, cost, open, err := coverage(ctx, tx, f.po, f.lines[0])
	require.NoError(t, err)
	assert.True(t, sameDec(cost, "5125"), cost)
	assert.True(t, sameDec(open, "5"), open)
	// The whole part moves.
	code, got, msg = move(goods, "5", got.RowVersion)
	require.Equal(t, http.StatusOK, code, msg)
	assert.True(t, sameDec(*got.Lines[0].PoQty, "0"))

	reason := "Retur"
	code, prob = call(t, srv, http.MethodPatch, path(p.ID, "/status"), purchases.StatusInput{To: purchases.StatusCancelled, Reason: &reason}, &got.RowVersion, &got)
	require.Equal(t, http.StatusOK, code, prob.Detail)
	code, _, msg = move(goods, "1", got.RowVersion)
	assert.Equal(t, http.StatusConflict, code, msg)
}

func TestChangeStatus_SameStatusKeepsVersion(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	item := newItem(t, ctx, tx, "goods")
	r := repoOf(t, tx)
	id, err := r.Save(ctx, 0, 0, purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(item, "1", "1", 0)), seedUser)
	require.NoError(t, err)
	require.NoError(t, r.ChangeStatus(ctx, id, 0, purchases.StatusInput{To: purchases.StatusOrdered}, seedUser))
	v, err := versionOf(ctx, tx, id)
	require.NoError(t, err)
	assert.Zero(t, v)
	err = r.ChangeStatus(ctx, id, 3, purchases.StatusInput{To: purchases.StatusOrdered}, seedUser)
	assert.True(t, errors.Is(err, purchases.ErrVersionMismatch))
}

// A billed line keeps its kind.
func TestMoveToStock_BilledKind(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	f := newPO(t, ctx, tx,
		testutil.POLine{Name: "Selang Jenis Uji", Qty: "10", Price: "2000", Cost: "1000"},
		testutil.POLine{Name: "Servis Jenis Uji", Kind: "service", Qty: "1", Price: "9000", Cost: "5000"})
	r := repoOf(t, tx)
	id, err := r.Save(ctx, 0, 0, purchaseInput(testutil.SeedVendorID, "2026-12-01", "0",
		line(f.items[0], "10", "1000", f.lines[0]), line(f.items[1], "1", "5000", f.lines[1])), seedUser)
	require.NoError(t, err)
	version, err := attachReceipt(ctx, tx, id)
	require.NoError(t, err)
	srv := server(t, tx)
	code, prob := call(t, srv, http.MethodPatch, path(id, "/status"), purchases.StatusInput{To: purchases.StatusReceived}, &version, nil)
	require.Equal(t, http.StatusOK, code, prob.Detail)
	for i, kinds := range [][2]string{{"goods", "service"}, {"service", "goods"}} {
		_, err = tx.Exec(ctx, `UPDATE purchase_order_items SET billed_kind = $2 WHERE id = $1`, f.lines[i], kinds[0])
		require.NoError(t, err)
		_, err = tx.Exec(ctx, `UPDATE items SET kind = $2 WHERE id = $1`, f.items[i], kinds[1])
		require.NoError(t, err)
	}
	p, err := r.Get(ctx, id)
	require.NoError(t, err)
	assert.Equal(t, [2]string{"goods", "service"}, [2]string{p.Lines[0].Kind, p.Lines[1].Kind})
	code, prob = call(t, srv, http.MethodPost, path(id, "/lines/"+itoa(p.Lines[1].ID)+"/to-stock"), purchases.MoveToStockInput{Qty: "1"}, &p.RowVersion, nil)
	assert.Equal(t, http.StatusUnprocessableEntity, code)
	assert.Equal(t, "Jasa dan Pengiriman tidak bisa masuk stok.", prob.Fields["qty"])
	require.NoError(t, r.MoveToStock(ctx, id, p.Lines[0].ID, p.RowVersion, "4", seedUser))
	stock, value, err := stockOf(ctx, tx, f.items[0])
	require.NoError(t, err)
	assert.True(t, sameDec(stock, "4") && sameDec(value, "4000"), "%s %s", stock, value)
}

// A moved part is a line.
func TestMoveToStock_OrderedSplitsTheLine(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	f := newPO(t, ctx, tx, testutil.POLine{Name: "Selang Pindah Uji", Qty: "10", Price: "2000", Cost: "1000"})
	r := repoOf(t, tx)
	in := purchaseInput(testutil.SeedVendorID, "2026-12-01", "500", line(f.items[0], "10", "1000", f.lines[0]))
	id, err := r.Save(ctx, 0, 0, in, seedUser)
	require.NoError(t, err)
	p, err := r.Get(ctx, id)
	require.NoError(t, err)
	require.NoError(t, r.MoveToStock(ctx, id, p.Lines[0].ID, p.RowVersion, "4", seedUser))

	got, err := r.Get(ctx, id)
	require.NoError(t, err)
	require.Len(t, got.Lines, 2)
	po, stock := got.Lines[0], got.Lines[1]
	assert.True(t, sameDec(po.Qty, "6") && sameDec(*po.PoQty, "6") && sameDec(po.ShippingShare, "300"), "%+v", po)
	assert.True(t, sameDec(stock.Qty, "4") && sameDec(stock.ShippingShare, "200"), "%+v", stock)
	assert.Nil(t, stock.PoItemID)
	assert.True(t, sameDec(got.Total, p.Total), got.Total)
	history, err := r.History(ctx, id)
	require.NoError(t, err)
	assert.Regexp(t, `^Dialihkan ke stok, masuk saat barang diterima: 4 \S+ .+$`, *history[len(history)-1].Note)

	// Picking the PO again works.
	in.Lines = []purchases.LineInput{line(f.items[0], "6", "1000", f.lines[0]), line(f.items[0], "4", "1000", f.lines[0])}
	_, err = r.Save(ctx, id, got.RowVersion, in, seedUser)
	require.NoError(t, err)
	qtys, err := poQtys(ctx, tx, id)
	require.NoError(t, err)
	assert.True(t, sameDec(qtys[0], "6") && sameDec(qtys[1], "4"), qtys)

	// The whole line only retargets.
	got, err = r.Get(ctx, id)
	require.NoError(t, err)
	require.NoError(t, r.MoveToStock(ctx, id, got.Lines[1].ID, got.RowVersion, "4", seedUser))
	got, err = r.Get(ctx, id)
	require.NoError(t, err)
	require.Len(t, got.Lines, 2)
	assert.Nil(t, got.Lines[1].PoItemID)
	assert.True(t, sameDec(got.Lines[1].StockQty, "4"))
}

// Receive prices links, nota dated.
func TestReceive_PricesLinksAtPurchaseDate(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	r := repoOf(t, tx)
	wrong, vendor, other := newVendor(t, ctx, tx, "Toko Salah"), newVendor(t, ctx, tx, "Toko Benar"), newVendor(t, ctx, tx, "Toko Lain")
	fresh, unpriced, priced := newItem(t, ctx, tx, "goods"), newItem(t, ctx, tx, "goods"), newItem(t, ctx, tx, "goods")
	_, err := tx.Exec(ctx, `INSERT INTO vendor_products (vendor_id, item_id, cost_price, last_quoted_at, created_by, updated_by)
		VALUES ($1, $3, 0, NOW(), 1, 1), ($1, $4, 700, NOW(), 1, 1), ($2, $5, 900, NOW(), 1, 1)`,
		vendor, other, unpriced, priced, fresh)
	require.NoError(t, err)
	var today, date string
	require.NoError(t, tx.QueryRow(ctx, `SELECT CURRENT_DATE::text, (CURRENT_DATE - 330)::text`).Scan(&today, &date))

	// A typo nota, then fixed.
	id, err := r.Save(ctx, 0, 0, purchaseInput(wrong, today, "0",
		line(fresh, "1", "50000", 0), line(unpriced, "1", "60000", 0), line(priced, "1", "80000", 0)), seedUser)
	require.NoError(t, err)
	v, err := versionOf(ctx, tx, id)
	require.NoError(t, err)
	in := purchaseInput(vendor, date, "0", line(fresh, "1", "5000", 0), line(unpriced, "1", "6000", 0), line(priced, "1", "8000", 0))
	_, err = r.Save(ctx, id, v, in, seedUser)
	require.NoError(t, err)
	// Ordered notas price nothing.
	require.NoError(t, receive(ctx, r, tx, id))
	// Same vendor, date fixed.
	typo := newItem(t, ctx, tx, "goods")
	id, err = r.Save(ctx, 0, 0, purchaseInput(vendor, today, "0", line(typo, "1", "50000", 0)), seedUser)
	require.NoError(t, err)
	v, err = versionOf(ctx, tx, id)
	require.NoError(t, err)
	in = purchaseInput(vendor, date, "0", line(typo, "1", "5000", 0))
	_, err = r.Save(ctx, id, v, in, seedUser)
	require.NoError(t, err)
	require.NoError(t, receive(ctx, r, tx, id))

	for _, c := range []struct {
		vendor, item int64
		price, on    string
	}{
		{wrong, fresh, "0", today}, {wrong, unpriced, "0", today}, {wrong, priced, "0", today},
		{vendor, fresh, "5000", date}, {vendor, unpriced, "6000", date}, {vendor, priced, "700", today},
		{other, fresh, "900", today}, {vendor, typo, "5000", date},
	} {
		var price, on string
		require.NoError(t, tx.QueryRow(ctx, `SELECT cost_price::text, last_quoted_at::date::text
			FROM vendor_products WHERE vendor_id = $1 AND item_id = $2`, c.vendor, c.item).Scan(&price, &on))
		assert.True(t, sameDec(price, c.price), "%d/%d: %s", c.vendor, c.item, price)
		assert.Equal(t, c.on, on, "%d/%d", c.vendor, c.item)
	}
}

// Cancelled nota frees number.
func TestSave_CancelledReceiptNoIsFree(t *testing.T) {
	ctx, tx := testutil.BeginTx(t)
	r := repoOf(t, tx)
	item := newItem(t, ctx, tx, "goods")
	no := "NOTA-BATAL"
	in := purchaseInput(testutil.SeedVendorID, "2026-12-01", "0", line(item, "1", "1", 0))
	in.ReceiptNo = &no
	id, err := r.Save(ctx, 0, 0, in, seedUser)
	require.NoError(t, err)
	reason := "Salah input"
	err = r.ChangeStatus(ctx, id, 0, purchases.StatusInput{To: purchases.StatusCancelled, Reason: &reason}, seedUser)
	require.NoError(t, err)
	_, err = r.Save(ctx, 0, 0, in, seedUser)
	assert.NoError(t, err)
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }
