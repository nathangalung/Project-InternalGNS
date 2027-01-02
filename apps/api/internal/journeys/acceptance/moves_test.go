package acceptance_test

import (
	"fmt"
	"math/big"
	"net/http"
	"strconv"
	"strings"

	"github.com/cucumber/godog"

	"github.com/nathangalung/internalgns/apps/api/internal/testutil"
)

// saleLine is an ordered product.
type saleLine struct{ item, kind, qty, cost, price, vendor string }

var stages = map[string]int{"draft": 0, "sent": 1, "accepted": 2, "working": 3, "delivered": 4, "billed": 5}

func saleLines(tbl *godog.Table) []saleLine {
	out := make([]saleLine, 0, len(tbl.Rows)-1)
	for _, r := range tbl.Rows[1:] {
		c := r.Cells
		out = append(out, saleLine{c[0].Value, c[1].Value, c[2].Value, c[3].Value, c[4].Value, c[5].Value})
	}
	return out
}

func (w *world) givenOrder(stage, alias, client, shipping string, tbl *godog.Table) error {
	return w.sell(stage, alias, client, shipping, saleLines(tbl))
}

// sell brings a sale to a stage.
func (w *world) sell(stage, alias, client, shipping string, lines []saleLine) error {
	setup := w.trail
	if err := w.client(client); err != nil {
		return err
	}
	contact, err := w.contact(client)
	if err != nil {
		return err
	}
	items := make([]obj, 0, len(lines))
	for _, l := range lines {
		item, err := w.item(l.item, l.kind)
		if err != nil {
			return err
		}
		vendor, err := w.vendor(l.vendor)
		if err != nil {
			return err
		}
		items = append(items, obj{
			"requestedName": l.item, "offeredItemId": item, "vendorId": vendor, "unitId": testutil.FixtureUnitID,
			"qty": l.qty, "costPrice": l.cost, "sellingPrice": l.price,
		})
	}
	body := obj{
		"companyClientId": w.clients[client], "contactId": contact, "validityDays": 30, "discountPct": "0",
		"paymentTerms": "30 days", "shippingAddress": "Gudang Priok", "items": items,
	}
	if shipping != "" {
		body["shippingCost"] = shipping
	}
	var q struct {
		ID int64 `json:"id"`
	}
	if err := w.must(http.MethodPost, "/quotations", body, -1, &q); err != nil {
		return err
	}
	w.track(q.ID)
	w.orders[alias] = &order{client: client, quotation: q.ID}
	steps := []func(string) error{w.send, w.accept, w.start, w.deliver, w.sendInvoice}
	for _, step := range steps[:stages[stage]] {
		if err := step(alias); err != nil {
			return err
		}
		if w.refused {
			return fmt.Errorf("setup refused: %s", w.reason())
		}
	}
	w.ready(setup, stage)
	return nil
}

// ready leaves only the state reached.
func (w *world) ready(before []string, state string) {
	if w.trail = before; len(before) == 0 || strings.HasPrefix(before[0], "given ") && len(before) == 1 {
		w.trail = []string{"given " + state}
	}
}

func (w *world) track(quotation int64) {
	w.cleaner.Quotation(quotation)
	w.all.quotations = append(w.all.quotations, quotation)
}

func (w *world) quotationVersion(o *order) (int, error) {
	var err error
	var q struct {
		RowVersion int `json:"rowVersion"`
	}
	err = w.get(fmt.Sprintf("/quotations/%d", o.quotation), &q)
	return q.RowVersion, err
}

func (w *world) quotationMove(alias, kind, method, path string, body any) error {
	o, err := w.order(alias)
	if err != nil {
		return err
	}
	v, err := w.quotationVersion(o)
	if err != nil {
		return err
	}
	return w.act(kind, method, fmt.Sprintf("/quotations/%d%s", o.quotation, path), body, v)
}

func (w *world) send(alias string) error {
	return w.quotationMove(alias, "quotation sent", http.MethodPost, "/send", nil)
}

func (w *world) accept(alias string) error {
	if err := w.quotationMove(alias, "quotation accepted", http.MethodPatch, "/status", obj{"status": "accepted"}); err != nil || w.refused {
		return err
	}
	o := w.orders[alias]
	if err := w.sql(`SELECT id FROM purchase_orders WHERE quotation_id = $1`, []any{o.quotation}, &o.po); err != nil {
		return err
	}
	p, err := w.po(alias)
	if err != nil {
		return err
	}
	if err := w.must(http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/details", o.po),
		obj{"poNumber": fmt.Sprintf("PO-%d", o.po), "poDate": p.PoDate[:10]}, p.RowVersion, nil); err != nil {
		return err
	}
	return w.must(http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/file", o.po),
		obj{"fileName": "po.pdf", "fileSize": 100, "objectKey": fmt.Sprintf("po/%d/po.pdf", o.po)}, p.RowVersion+1, nil)
}

func (w *world) cancelQuotation(alias string) error {
	return w.quotationMove(alias, "quotation cancelled", http.MethodPatch, "/status", obj{"status": "cancelled", "note": "Uji alur"})
}

// revise makes alias's new draft known.
func (w *world) revise(alias, draft string) error {
	if err := w.quotationMove(alias, "quotation revised", http.MethodPost, "/revise", obj{}); err != nil || w.refused {
		return err
	}
	var q struct {
		ID int64 `json:"id"`
	}
	if err := w.last.decode(&q); err != nil {
		return err
	}
	w.track(q.ID)
	w.orders[draft] = &order{client: w.orders[alias].client, quotation: q.ID}
	return nil
}

func (w *world) offer(item, alias, not string) error {
	o, err := w.order(alias)
	if err != nil {
		return err
	}
	var line int64
	if err := w.sql(`SELECT id FROM quotation_items WHERE quotation_id = $1 AND offered_item_id = $2`,
		[]any{o.quotation, w.items[item]}, &line); err != nil {
		return err
	}
	return w.quotationMove(alias, "line offer"+not, http.MethodPatch, fmt.Sprintf("/lines/%d/offer", line), obj{"isAvailable": not == ""})
}

func (w *world) poStatus(alias, kind, status string) error {
	p, err := w.po(alias)
	if err != nil {
		return err
	}
	body := obj{"status": status}
	if status == "CANCELLED" {
		body["note"] = "Uji alur"
	}
	return w.act(kind, http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/status", p.ID), body, p.RowVersion)
}

func (w *world) start(alias string) error   { return w.poStatus(alias, "PO started", "ON_PROGRESS") }
func (w *world) deliver(alias string) error { return w.poStatus(alias, "PO delivered", "DELIVERED") }
func (w *world) back(alias string) error    { return w.poStatus(alias, "PO sent back", "UPLOADED") }
func (w *world) cancelPO(alias string) error {
	return w.poStatus(alias, "PO cancelled", "CANCELLED")
}

// cancelDelivered voids it, returning named goods.
func (w *world) cancelDelivered(alias string, returns map[string]string) error {
	p, err := w.po(alias)
	if err != nil {
		return err
	}
	kind, back := "delivered PO cancelled", make([]obj, 0, len(returns))
	for item, refund := range returns {
		kind = "delivered PO cancelled with a return"
		var line int64
		if err := w.sql(`SELECT pl.id FROM purchase_lines pl JOIN purchase_order_items pi ON pi.id = pl.po_item_id
			JOIN purchases n ON n.id = pl.purchase_id AND n.status = 'received'
			WHERE pi.po_id = $1 AND pl.item_id = $2 AND pl.po_qty > 0 ORDER BY pl.id LIMIT 1`, []any{p.ID, w.items[item]}, &line); err != nil {
			return err
		}
		back = append(back, obj{"purchaseLineId": line, "refundAmount": refund})
	}
	return w.act(kind, http.MethodPost, fmt.Sprintf("/purchase-orders/%d/cancel-delivered", p.ID), obj{
		"reason": "Uji alur", "documentKey": fmt.Sprintf("po/%d/cancel/berita.pdf", p.ID), "refundNote": "Uji refund", "returns": back,
	}, p.RowVersion)
}

func (w *world) toClient(alias, client string) error {
	if err := w.client(client); err != nil {
		return err
	}
	contact, err := w.contact(client)
	if err != nil {
		return err
	}
	body := obj{"clientId": w.clients[client], "contactId": contact}
	if w.orders[alias] != nil && w.orders[alias].po == 0 {
		if err := w.must(http.MethodPost, fmt.Sprintf("/quotations/%d/locks", w.orders[alias].quotation), obj{"part": "header"}, -1, nil); err != nil {
			return err
		}
		return w.quotationMove(alias, "quotation client changed", http.MethodPatch, "/client", body)
	}
	p, err := w.po(alias)
	if err != nil {
		return err
	}
	return w.act("PO client changed", http.MethodPatch, fmt.Sprintf("/purchase-orders/%d/client", p.ID), body, p.RowVersion)
}

// editPO resends the PO with a change.
func (w *world) editPO(alias, kind string, change func(head obj, items []obj) []obj) error {
	p, err := w.po(alias)
	if err != nil {
		return err
	}
	var head obj
	if err := w.get(fmt.Sprintf("/purchase-orders/%d", p.ID), &head); err != nil {
		return err
	}
	var rows, items []obj
	if err := w.get(fmt.Sprintf("/purchase-orders/%d/items", p.ID), &rows); err != nil {
		return err
	}
	body := obj{"discountPct": head["discountPct"], "discountSteps": head["discountSteps"], "ppnEnabled": head["ppnEnabled"], "notes": head["notes"]}
	for _, r := range rows {
		if r["itemType"] == "shipping" {
			body["shippingAddress"], body["shippingDays"], body["shippingCost"] = r["shipDestination"], r["shippingDays"], r["sellingPrice"]
			continue
		}
		items = append(items, r)
	}
	body["items"] = change(body, items)
	return w.act(kind, http.MethodPut, fmt.Sprintf("/purchase-orders/%d/items", p.ID), body, p.RowVersion)
}

func (w *world) editLine(alias, field, item, value string) error {
	key := map[string]string{"qty": "qty", "cost": "costPrice", "selling price": "sellingPrice"}[field]
	return w.editPO(alias, "PO "+field+" changed", func(_ obj, items []obj) []obj {
		for _, i := range items {
			if id, _ := i["offeredItemId"].(float64); int64(id) == w.items[item] {
				i[key] = value
			}
		}
		return items
	})
}

func (w *world) dropLine(alias, item string) error {
	return w.editPO(alias, "PO line dropped", func(_ obj, items []obj) []obj {
		kept := items[:0]
		for _, i := range items {
			if id, _ := i["offeredItemId"].(float64); int64(id) != w.items[item] {
				kept = append(kept, i)
			}
		}
		return kept
	})
}

func (w *world) addLine(alias, qty, item, price, vendor string) error {
	id, err := w.item(item, "")
	if err != nil {
		return err
	}
	from, err := w.vendor(vendor)
	if err != nil {
		return err
	}
	return w.editPO(alias, "PO line added", func(_ obj, items []obj) []obj {
		return append(items, obj{"offeredItemId": id, "itemName": item, "qty": qty, "unitId": testutil.FixtureUnitID,
			"sellingPrice": price, "costPrice": "1000", "vendorId": from})
	})
}

func (w *world) noPPN(alias string) error {
	return w.editPO(alias, "PO without PPN", func(head obj, items []obj) []obj {
		head["ppnEnabled"] = false
		return items
	})
}

// purchaseLine buys for an order, or stock.
type purchaseLine struct{ item, qty, price, order string }

func purchaseLines(tbl *godog.Table) []purchaseLine {
	out := make([]purchaseLine, 0, len(tbl.Rows)-1)
	for _, r := range tbl.Rows[1:] {
		c := r.Cells
		out = append(out, purchaseLine{c[0].Value, c[1].Value, c[2].Value, c[3].Value})
	}
	return out
}

func (w *world) givenPurchase(state, alias, vendor, shipping string, tbl *godog.Table) error {
	setup := w.trail
	if err := w.buy(alias, vendor, shipping, purchaseLines(tbl)); err != nil {
		return err
	}
	if state == "arrived" && !w.refused {
		if err := w.arrive(alias); err != nil {
			return err
		}
	}
	if w.refused {
		return fmt.Errorf("setup refused: %s", w.reason())
	}
	w.ready(setup, state+" purchase")
	return nil
}

func (w *world) orderPurchase(alias, vendor, shipping string, tbl *godog.Table) error {
	return w.buy(alias, vendor, shipping, purchaseLines(tbl))
}

func (w *world) buy(alias, vendor, shipping string, lines []purchaseLine) error {
	from, err := w.vendor(vendor)
	if err != nil {
		return err
	}
	rows := make([]obj, 0, len(lines))
	for _, l := range lines {
		item, err := w.item(l.item, "")
		if err != nil {
			return err
		}
		row := obj{"itemId": item, "unitId": testutil.FixtureUnitID, "qty": l.qty, "unitPrice": l.price}
		if l.order != "stock" {
			if row["poItemId"], err = w.poLine(l.order, l.item); err != nil {
				return err
			}
		}
		rows = append(rows, row)
	}
	if shipping == "" {
		shipping = "0"
	}
	if err := w.act("purchase ordered", http.MethodPost, "/purchases",
		obj{"vendorId": from, "purchaseDate": today(), "shippingCost": shipping, "lines": rows}, -1); err != nil || w.refused {
		return err
	}
	var n purchaseRow
	if err := w.last.decode(&n); err != nil {
		return err
	}
	w.purchases[alias] = n.ID
	return nil
}

func (w *world) purchaseStatus(alias, kind, to string) error {
	n, err := w.purchase(alias)
	if err != nil {
		return err
	}
	body := obj{"to": to}
	if to == "cancelled" {
		body["reason"] = "Uji alur"
	}
	return w.act(kind, http.MethodPatch, fmt.Sprintf("/purchases/%d/status", n.ID), body, n.RowVersion)
}

func (w *world) arrive(alias string) error {
	n, err := w.purchase(alias)
	if err != nil {
		return err
	}
	if n.Status == "ordered" || n.Status == "shipped" {
		if _, err := w.withFile(n); err != nil {
			return err
		}
	}
	return w.purchaseStatus(alias, "purchase arrived", "received")
}

// withFile attaches the nota's file.
func (w *world) withFile(n purchaseRow) (purchaseRow, error) {
	if err := w.must(http.MethodPatch, fmt.Sprintf("/purchases/%d/receipt", n.ID),
		obj{"objectKey": fmt.Sprintf("purchases/%d/nota.pdf", n.ID)}, n.RowVersion, nil); err != nil {
		return n, err
	}
	err := w.get(fmt.Sprintf("/purchases/%d", n.ID), &n)
	return n, err
}

func (w *world) ship(alias string) error {
	return w.purchaseStatus(alias, "purchase shipped", "shipped")
}
func (w *world) cancelPurchase(alias string) error {
	return w.purchaseStatus(alias, "purchase cancelled", "cancelled")
}

func (w *world) moveToStock(qty, item, alias string) error {
	n, err := w.purchase(alias)
	if err != nil {
		return err
	}
	for _, l := range n.Lines {
		if id, _ := l["itemId"].(float64); int64(id) == w.items[item] && l["poItemId"] != nil {
			return w.act("moved to stock", http.MethodPost,
				fmt.Sprintf("/purchases/%d/lines/%.0f/to-stock", n.ID, l["id"]), obj{"qty": qty}, n.RowVersion)
		}
	}
	return fmt.Errorf("%s has no PO line of %s", alias, item)
}

// editPurchase resends the nota with a change.
func (w *world) editPurchase(alias, kind string, change func(head obj, lines []obj)) error {
	n, err := w.purchase(alias)
	if err != nil {
		return err
	}
	head := obj{"vendorId": n.VendorID, "purchaseDate": n.Date, "shippingCost": n.Shipping, "ppnAmount": n.PpnAmount, "lines": n.Lines}
	change(head, n.Lines)
	return w.act(kind, http.MethodPut, fmt.Sprintf("/purchases/%d", n.ID), head, n.RowVersion)
}

func (w *world) purchaseQty(alias, item, qty, price string) error {
	return w.editPurchase(alias, "purchase edited", func(_ obj, lines []obj) {
		for _, l := range lines {
			if id, _ := l["itemId"].(float64); int64(id) == w.items[item] {
				l["qty"], l["unitPrice"] = qty, price
			}
		}
	})
}

func (w *world) purchaseVendor(alias, vendor string) error {
	id, err := w.vendor(vendor)
	if err != nil {
		return err
	}
	return w.editPurchase(alias, "purchase vendor changed", func(head obj, _ []obj) { head["vendorId"] = id })
}

func (w *world) payPurchase(amount, alias string) error {
	return w.movePurchaseMoney("vendor paid", "out", amount, alias)
}

func (w *world) refundPurchase(amount, alias string) error {
	return w.movePurchaseMoney("vendor refunded", "in", amount, alias)
}

func (w *world) movePurchaseMoney(kind, direction, amount, alias string) error {
	n, err := w.purchase(alias)
	if err != nil {
		return err
	}
	return w.act(kind, http.MethodPost, fmt.Sprintf("/payables/%d/payments", n.ID),
		obj{"entryDate": today(), "direction": direction, "amount": amount}, n.RowVersion)
}

func (w *world) taxInvoice(no, ppn, alias string) error {
	n, err := w.purchase(alias)
	if err != nil {
		return err
	}
	body := obj{"ppnAmount": ppn}
	if no != "" {
		body["taxInvoiceNo"], body["taxInvoiceDate"] = no, today()
	}
	return w.act("tax invoice set", http.MethodPut, fmt.Sprintf("/payables/%d/tax", n.ID), body, n.RowVersion)
}

// returnNote records what a cancelled PO returned.
func (w *world) returnNote(no, ppn, alias, order string) error {
	n, err := w.purchase(alias)
	if err != nil {
		return err
	}
	p, err := w.po(order)
	if err != nil {
		return err
	}
	return w.act("return note set", http.MethodPut, fmt.Sprintf("/payables/%d/returns/%d/note", n.ID, p.ID),
		obj{"ppnAmount": ppn, "noteNo": no, "noteDate": today()}, n.RowVersion)
}

func (w *world) clearTaxInvoice(alias string) error { return w.taxInvoice("", "0", alias) }

func (w *world) opening(qty, item, cost string) error {
	id, err := w.item(item, "")
	if err != nil {
		return err
	}
	return w.act("stock opened", http.MethodPost, "/stock/opening",
		obj{"itemId": id, "unitId": testutil.FixtureUnitID, "qty": qty, "unitCost": cost}, -1)
}

func (w *world) take(alias, qty, item string) error {
	return w.stockMove("stock taken", "/stock/takes", alias, qty, item)
}

func (w *world) giveBack(alias, qty, item string) error {
	return w.stockMove("stock returned", "/stock/returns", alias, qty, item)
}

func (w *world) stockMove(kind, path, alias, qty, item string) error {
	line, err := w.poLine(alias, item)
	if err != nil {
		return err
	}
	return w.act(kind, http.MethodPost, path, obj{"poItemId": line, "qty": qty}, -1)
}

func (w *world) count(item, counted string) error {
	have, _, err := w.stock(item)
	if err != nil {
		return err
	}
	return w.act("stock counted", http.MethodPost, "/stock/adjustments", obj{
		"itemId": w.items[item], "unitId": testutil.FixtureUnitID, "expectedQty": have, "countedQty": counted, "reason": "Uji alur",
	}, -1)
}

func (w *world) stock(item string) (qty, value string, err error) {
	err = w.sql(`SELECT COALESCE(SUM(qty), 0)::text, COALESCE(SUM(value), 0)::text FROM v_stock_balances WHERE item_id = $1`,
		[]any{w.items[item]}, &qty, &value)
	return qty, value, err
}

func (w *world) invoiceStatus(alias, kind, status string) error {
	i, err := w.invoice(alias)
	if err != nil {
		return err
	}
	body := obj{"status": status}
	if status == "cancelled" {
		body["note"] = "Uji alur"
	}
	return w.act(kind, http.MethodPatch, fmt.Sprintf("/invoices/%d/status", i.ID), body, i.RowVersion)
}

func (w *world) sendInvoice(alias string) error {
	return w.invoiceStatus(alias, "invoice sent", "sent")
}

func (w *world) cancelInvoice(alias string) error {
	return w.invoiceStatus(alias, "invoice cancelled", "cancelled")
}

func (w *world) settle(alias string) error {
	return w.invoiceStatus(alias, "invoice marked paid", "paid")
}

func (w *world) replaceInvoice(alias string) error {
	i, err := w.invoice(alias)
	if err != nil {
		return err
	}
	return w.act("replacement issued", http.MethodPost, fmt.Sprintf("/invoices/%d/replacement", i.ID), nil, i.RowVersion)
}

func (w *world) pay(amount, alias, pph string) error {
	i, err := w.invoice(alias)
	if err != nil {
		return err
	}
	kind, body := "client paid", obj{"entryDate": today(), "amount": amount}
	if w.account != 0 {
		kind, body["accountId"] = "client paid into account", w.account
	}
	if pph != "" {
		kind, body["pphAmount"] = "client paid less PPh", pph
	}
	if w.role == "finance_input" {
		body["paymentProofKey"] = fmt.Sprintf("invoices/%d/payment/bukti.pdf", i.ID)
	}
	return w.act(kind, http.MethodPost, fmt.Sprintf("/receivables/%d/payments", i.ID), body, i.RowVersion)
}

// refundClient returns a cancelled bill's money.
func (w *world) refundClient(amount, alias string) error {
	i, err := w.invoice(alias)
	if err != nil {
		return err
	}
	return w.act("client refunded", http.MethodPost, fmt.Sprintf("/receivables/%d/payments", i.ID),
		obj{"entryDate": today(), "direction": "out", "amount": amount}, i.RowVersion)
}

func (w *world) roundInvoiceTotal(alias, total string) error {
	i, err := w.invoice(alias)
	if err != nil {
		return err
	}
	return w.act("invoice total corrected", http.MethodPatch, fmt.Sprintf("/invoices/%d/rounding", i.ID), obj{"total": total}, i.RowVersion)
}

func (w *world) openAccount(alias string) error {
	if err := w.act("account opened", http.MethodPost, "/bank-accounts",
		obj{"name": w.unique(alias), "openingBalance": "0", "openingDate": today(), "isActive": true}, -1); err != nil || w.refused {
		return err
	}
	var id int64
	err := w.sql(`SELECT MAX(id) FROM bank_accounts`, nil, &id)
	w.accounts[alias] = id
	return err
}

func (w *world) retireAccount(alias string) error {
	var name string
	var version int
	if err := w.sql(`SELECT name, row_version FROM bank_accounts WHERE id = $1`, []any{w.accounts[alias]}, &name, &version); err != nil {
		return err
	}
	return w.act("account retired", http.MethodPut, fmt.Sprintf("/bank-accounts/%d", w.accounts[alias]),
		obj{"name": name, "openingBalance": "0", "openingDate": today(), "isActive": false}, version)
}

func (w *world) payInto(amount, alias, account string) error {
	w.account = w.accounts[account]
	defer func() { w.account = 0 }()
	return w.pay(amount, alias, "")
}

// undo deletes the newest payment.
func (w *world) undo(alias string) error {
	column, id := "purchase_id", w.purchases[alias]
	if id == 0 {
		i, err := w.invoice(alias)
		if err != nil {
			return err
		}
		column, id = "invoice_id", i.ID
	}
	return w.undoRow(column, id, "id DESC")
}

// undoFirst deletes the oldest payment.
func (w *world) undoFirst(alias string) error {
	return w.undoRow("purchase_id", w.purchases[alias], "id")
}

func (w *world) undoRow(column string, doc int64, order string) error {
	var entry int64
	if err := w.sql("SELECT id FROM cash_entries WHERE "+column+" = $1 ORDER BY "+order+" LIMIT 1", []any{doc}, &entry); err != nil {
		return err
	}
	return w.act("payment deleted", http.MethodDelete, "/cash-entries/"+strconv.FormatInt(entry, 10), nil, -1)
}

func (w *world) slip(no, alias string) error {
	i, err := w.invoice(alias)
	if err != nil {
		return err
	}
	var id int64
	var version int
	if err := w.sql(`SELECT id, row_version FROM cash_entries WHERE invoice_id = $1 AND pph_amount > 0 ORDER BY id DESC LIMIT 1`,
		[]any{i.ID}, &id, &version); err != nil {
		return err
	}
	return w.act("bukti potong set", http.MethodPut, fmt.Sprintf("/receivables/%d/payments/%d/withholding-slip", i.ID, id), obj{"pphDocNo": no}, version)
}

// retire resends a master row, changed.
func (w *world) retire(kind, name string) error {
	return w.editMaster(kind, name, " deactivated", func(o obj) { o["isActive"] = false })
}

func (w *world) rename(kind, name, to string) error {
	return w.editMaster(kind, name, " renamed", func(o obj) { o["name"] = w.unique(to) })
}

func (w *world) changeKind(item, kind string) error {
	return w.editMaster("item", item, " kind changed", func(o obj) { o["kind"] = kind })
}

// numberNote asks for the delivery note's number.
func (w *world) numberNote(alias string) error {
	o, err := w.order(alias)
	if err != nil {
		return err
	}
	return w.act("delivery note numbered", http.MethodGet, fmt.Sprintf("/purchase-orders/%d/delivery-note/number", o.po), nil, -1)
}

func (w *world) editMaster(kind, name, did string, change func(obj)) error {
	ids := map[string]map[string]int64{"client": w.clients, "vendor": w.vendors, "item": w.items}[kind]
	path := fmt.Sprintf("/%ss/%d", kind, ids[name])
	var row obj
	if err := w.get(path, &row); err != nil {
		return err
	}
	change(row)
	return w.act(kind+did, http.MethodPut, path, row, -1)
}

func same(what, got, want string) error {
	g, ok1 := new(big.Rat).SetString(got)
	e, ok2 := new(big.Rat).SetString(want)
	if !ok1 || !ok2 || g.Cmp(e) != 0 {
		return fmt.Errorf("%s: want %s got %s", what, want, got)
	}
	return nil
}

// doubleClick repeats every later change.
func (w *world) doubleClick() {
	w.twice = true
	w.trail = append(w.trail, "double clicks")
}
