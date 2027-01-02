package acceptance_test

import (
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
)

// Every document this scenario touches.
const touched = `WITH q AS (SELECT unnest($1::bigint[]) AS id),
  po AS (SELECT * FROM purchase_orders WHERE quotation_id IN (SELECT id FROM q)),
  inv AS (SELECT * FROM invoices WHERE quotation_id IN (SELECT id FROM q)),
  pl AS (SELECT * FROM purchase_lines WHERE item_id = ANY($2::bigint[])),
  purchase AS (SELECT * FROM purchases WHERE id IN (SELECT purchase_id FROM pl) OR vendor_id = ANY($3::bigint[])),
  sm AS (SELECT * FROM stock_movements WHERE item_id = ANY($2::bigint[])),
  cash AS (SELECT * FROM cash_entries WHERE invoice_id IN (SELECT id FROM inv) OR purchase_id IN (SELECT id FROM purchase)) `

func (w *world) scope() []any {
	return []any{w.all.quotations, w.all.items, w.all.vendors}
}

// fingerprint changes when any document does.
func (w *world) fingerprint() (string, error) {
	if w.crowd {
		return "", nil
	}
	tables := []string{
		"quotations WHERE id IN (SELECT id FROM q)", "quotation_items WHERE quotation_id IN (SELECT id FROM q)",
		"quotation_status_history WHERE quotation_id IN (SELECT id FROM q)",
		"po", "purchase_order_items WHERE po_id IN (SELECT id FROM po)", "po_status_history WHERE po_id IN (SELECT id FROM po)",
		"inv", "invoice_items WHERE invoice_id IN (SELECT id FROM inv)", "invoice_status_history WHERE invoice_id IN (SELECT id FROM inv)",
		"purchase", "pl", "purchase_returns WHERE purchase_line_id IN (SELECT id FROM pl)", "purchase_return_notes WHERE purchase_id IN (SELECT id FROM purchase)", "purchase_status_history WHERE purchase_id IN (SELECT id FROM purchase)", "sm", "cash",
	}
	parts := make([]string, 0, len(tables))
	for _, t := range tables {
		name, _, _ := strings.Cut(t, " ")
		parts = append(parts, fmt.Sprintf("(SELECT string_agg(%[1]s::text, '|' ORDER BY id) FROM %[2]s)", name, t))
	}
	var sum string
	err := w.sql(touched+"SELECT md5(concat_ws('#', "+strings.Join(parts, ", ")+"))", w.scope(), &sum)
	return sum, err
}

// books are rules true after every move.
var books = []struct{ rule, broken string }{
	{"an accepted quotation has a single PO, others none", `
		SELECT x.quotation_no FROM quotations x JOIN q USING (id)
		WHERE (x.status = 'accepted')::int <> (SELECT COUNT(*) FROM po WHERE quotation_id = x.id)`},
	{"only a delivered PO is billed, by a single live invoice at most", `
		SELECT po.id::text FROM po LEFT JOIN inv ON inv.po_id = po.id GROUP BY po.id, po.status
		HAVING (po.status = 'DELIVERED' AND COUNT(inv.id) = 0) OR (po.status NOT IN ('DELIVERED', 'CANCELLED') AND COUNT(inv.id) > 0)
		  OR COUNT(inv.id) FILTER (WHERE inv.status <> 'cancelled') > (po.status = 'DELIVERED')::int`},
	{"an invoice carries its delivery note's number", `
		SELECT invoice_no FROM inv JOIN po ON po.id = inv.po_id
		WHERE substr(split_part(invoice_no, ' ', 1), 5) IS DISTINCT FROM substr(delivery_note_number, 4)`},
	{"an invoice total is its lines and its rounding", `
		SELECT invoice_no FROM inv WHERE total - rounding IS DISTINCT FROM
		  (SELECT SUM(l.dpp + l.ppn_amount) FROM invoice_items l WHERE l.invoice_id = inv.id)`},
	{"a PO bills what its billed lines add up to", `
		SELECT invoice_no FROM inv JOIN po ON po.id = inv.po_id
		WHERE inv.status <> 'cancelled' AND inv.dpp IS DISTINCT FROM
		  (SELECT SUM(pi.subtotal) FROM purchase_order_items pi JOIN fn_po_billed_lines(po.id) b ON b.line_id = pi.id)`},
	{"paid means settled in full", `
		SELECT invoice_no FROM inv WHERE (status <> 'cancelled' AND (status = 'paid') <> (fn_invoice_settled_amount(id) = total)) OR fn_invoice_settled_amount(id) > total`},
	{"a cancelled invoice holds money only until a cancelled PO is refunded", `
		SELECT invoice_no FROM inv JOIN po ON po.id = inv.po_id
		WHERE inv.status = 'cancelled' AND (fn_invoice_held_amount(inv.id) < 0 OR (fn_invoice_held_amount(inv.id) > 0 AND po.status <> 'CANCELLED'))`},
	{"no vendor gave back more than was paid", `
		SELECT purchase_no FROM purchase, LATERAL fn_purchase_balance(purchase.id) b WHERE b.paid < 0`},
	{"stock is never short, and none is worth nothing", `
		SELECT i.name FROM v_stock_balances b JOIN items i ON i.id = b.item_id
		WHERE b.item_id = ANY($2) AND (b.qty < 0 OR b.value < 0 OR (b.qty = 0 AND b.value <> 0))`},
	{"a PO line is never covered beyond its qty", `
		SELECT po.id || ' line ' || c.line_id FROM po, LATERAL fn_po_line_coverage(po.id) c
		WHERE c.received_qty + c.taken_qty > c.qty OR c.received_qty < 0 OR c.taken_qty < 0`},
	{"a cancelled PO holds no goods", `
		SELECT po.id::text FROM po, LATERAL fn_po_line_coverage(po.id) c
		JOIN purchase_order_items pi ON pi.id = c.line_id JOIN items it ON it.id = c.item_id
		WHERE po.status = 'CANCELLED' AND COALESCE(pi.billed_kind, it.kind) = 'goods' AND c.received_qty + c.taken_qty + c.ordered_qty > 0`},
	{"shipping is shared in full over the purchase", `
		SELECT purchase_no FROM purchase WHERE shipping_cost <> (SELECT SUM(shipping_share) FROM pl WHERE purchase_id = purchase.id)`},
	{"each received line splits its cost between PO and stock", `
		SELECT purchase.purchase_no FROM pl JOIN purchase ON purchase.id = pl.purchase_id
		WHERE purchase.status = 'received' AND pl.line_total + pl.shipping_share <>
		  fn_purchase_line_po_cost(pl.line_total, pl.shipping_share, pl.qty, pl.po_qty)
		  + COALESCE((SELECT SUM(amount) FROM sm WHERE purchase_line_id = pl.id AND kind = 'purchase'), 0)`},
	{"stock value plus PO cost is what was spent", `
		SELECT 'spent ' || spent || ' held ' || held FROM (
		  SELECT COALESCE((SELECT SUM(pl.line_total + pl.shipping_share) FROM pl JOIN purchase ON purchase.id = pl.purchase_id WHERE purchase.status = 'received'), 0)
		       + COALESCE((SELECT SUM(amount) FROM sm WHERE kind IN ('opening', 'adjust')), 0)
		       + COALESCE((SELECT SUM(amount) FROM sm JOIN pl ON pl.id = sm.purchase_line_id JOIN purchase ON purchase.id = pl.purchase_id
		                   WHERE purchase.status = 'cancelled'), 0)
		       + COALESCE((SELECT SUM(amount) FROM sm JOIN pl ON pl.id = sm.purchase_line_id JOIN purchase ON purchase.id = pl.purchase_id
		                   WHERE purchase.status = 'received' AND sm.kind = 'purchase_return'), 0) AS spent,
		         COALESCE((SELECT SUM(value) FROM v_stock_balances WHERE item_id = ANY($2)), 0)
		       + COALESCE((SELECT SUM(c.received_cost + c.taken_cost) FROM po, LATERAL fn_po_line_coverage(po.id) c), 0) AS held) t
		WHERE spent <> held`},
	{"no move is written twice", `
		SELECT 'quotation ' || quotation_id FROM quotation_status_history WHERE quotation_id IN (SELECT id FROM q) AND from_status = to_status AND note IS NULL
		UNION ALL SELECT 'PO ' || po_id FROM po_status_history WHERE po_id IN (SELECT id FROM po) AND from_status = to_status AND note IS NULL
		UNION ALL SELECT 'purchase ' || purchase_id FROM purchase_status_history WHERE purchase_id IN (SELECT id FROM purchase) AND from_status = to_status AND note IS NULL
		UNION ALL SELECT 'invoice ' || invoice_id FROM invoice_status_history WHERE invoice_id IN (SELECT id FROM inv) AND from_status = to_status AND note IS NULL`},
	{"the last history row is the status", `
		SELECT quotation_no FROM quotations JOIN q USING (id) WHERE status IS DISTINCT FROM
		  (SELECT to_status FROM quotation_status_history WHERE quotation_id = quotations.id ORDER BY changed_at DESC, id DESC LIMIT 1)
		UNION ALL SELECT 'PO ' || id FROM po WHERE status IS DISTINCT FROM
		  (SELECT to_status FROM po_status_history WHERE po_id = po.id ORDER BY changed_at DESC, id DESC LIMIT 1)
		UNION ALL SELECT purchase_no FROM purchase WHERE status IS DISTINCT FROM
		  (SELECT to_status FROM purchase_status_history WHERE purchase_id = purchase.id ORDER BY changed_at DESC, id DESC LIMIT 1)
		UNION ALL SELECT invoice_no FROM inv WHERE status IS DISTINCT FROM
		  COALESCE((SELECT to_status FROM invoice_status_history WHERE invoice_id = inv.id ORDER BY changed_at DESC, id DESC LIMIT 1), 'draft')`},
}

// balanced checks every book.
func (w *world) balanced() error {
	checks := make([]string, len(books))
	for i, b := range books {
		checks[i] = fmt.Sprintf("SELECT %d, bad::text FROM (%s) AS t%d(bad)", i, b.broken, i)
	}
	var rule int
	var bad string
	err := w.sql(touched+"SELECT * FROM ("+strings.Join(checks, " UNION ALL ")+") AS x LIMIT 1", w.scope(), &rule, &bad)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	return fmt.Errorf("broken: %s: %s", books[rule].rule, bad)
}
