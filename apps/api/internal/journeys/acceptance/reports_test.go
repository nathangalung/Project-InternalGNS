package acceptance_test

import (
	"fmt"
	"math/big"
)

// reportPages are what finance reads.
var reportPages = []struct {
	path string
	keys map[string]string // JSON key to figure
}{
	{"/dashboard/summary", map[string]string{"totalRevenue": "revenue", "totalExpenses": "cost", "totalProfit": "profit", "totalPpn": "paid PPN"}},
	{"/tax-recap?dateFrom=2000-01-01&dateTo=" + today(), map[string]string{"outputVat": "output PPN", "inputVat": "input PPN", "withheld": "withheld PPh"}},
	{"/receivables/summary", map[string]string{"total": "owed by clients", "overpaid": "owed to clients"}},
	{"/payables/summary", map[string]string{"total": "owed to vendors", "overpaid": "owed by vendors"}},
}

// reports reads every finance total.
func (w *world) reports() (map[string]*big.Rat, error) {
	out := map[string]*big.Rat{}
	for _, page := range reportPages {
		var body obj
		if err := w.get(page.path, &body); err != nil {
			return nil, err
		}
		for key, figure := range page.keys {
			value, ok := new(big.Rat).SetString(fmt.Sprint(body[key]))
			if !ok {
				return nil, fmt.Errorf("%s has no %s", page.path, key)
			}
			out[figure] = value
		}
	}
	return out, nil
}

// Totals worked out from the documents.
const documentTotals = touched + `, sold AS (
    SELECT COALESCE(SUM(l.dpp), 0) AS dpp FROM invoice_items l JOIN inv ON inv.id = l.invoice_id
    WHERE inv.status = 'paid' AND l.line_type = 'product'),
  spent AS (
    SELECT COALESCE(SUM(c.received_cost + c.taken_cost + CASE WHEN COALESCE(pi.billed_kind, i.kind) = 'goods'
             THEN ROUND(c.open_qty * COALESCE(c.cost_price, 0), 2) ELSE 0 END), 0) AS cost
    FROM po CROSS JOIN LATERAL fn_po_line_coverage(po.id) c
    JOIN purchase_order_items pi ON pi.id = c.line_id JOIN items i ON i.id = pi.offered_item_id
    WHERE c.billed AND EXISTS (SELECT 1 FROM inv WHERE inv.po_id = po.id AND inv.status = 'paid'))
  SELECT jsonb_object_agg(figure, total::text) FROM (VALUES
    ('revenue', (SELECT COALESCE(SUM(dpp), 0) FROM inv WHERE status = 'paid')),
    ('cost', (SELECT cost FROM spent)),
    ('profit', (SELECT dpp - cost FROM sold, spent)),
    ('paid PPN', (SELECT COALESCE(SUM(ppn_amount), 0) FROM inv WHERE status = 'paid')),
    ('output PPN', (SELECT COALESCE(SUM(ppn_amount), 0) FROM inv WHERE status IN ('sent', 'paid'))),
    ('input PPN', (SELECT COALESCE(SUM(ppn_amount), 0) FROM purchase WHERE status <> 'cancelled' AND tax_invoice_no IS NOT NULL)
      - (SELECT COALESCE(SUM(rn.ppn_amount), 0) FROM purchase_return_notes rn JOIN purchase n ON n.id = rn.purchase_id WHERE n.status <> 'cancelled')),
    ('withheld PPh', (SELECT COALESCE(SUM(pph_amount), 0) FROM cash JOIN inv ON inv.id = cash.invoice_id WHERE inv.status <> 'cancelled')),
    ('owed by clients', (SELECT COALESCE(SUM(total - fn_invoice_settled_amount(id)), 0) FROM inv WHERE status = 'sent')),
    ('owed to clients', (SELECT COALESCE(SUM(fn_invoice_held_amount(id)), 0) FROM inv WHERE status = 'cancelled')),
    ('owed to vendors', (SELECT COALESCE(SUM(GREATEST(b.due, 0)), 0) FROM purchase, LATERAL fn_purchase_balance(purchase.id) b)),
    ('owed by vendors', (SELECT COALESCE(-SUM(LEAST(b.due, 0)), 0) FROM purchase, LATERAL fn_purchase_balance(purchase.id) b))
  ) AS t(figure, total)`

// reported holds every report to the documents.
func (w *world) reported() error {
	want := map[string]string{}
	if err := w.sql(documentTotals, w.scope(), &want); err != nil {
		return err
	}
	now, err := w.reports()
	if err != nil {
		return err
	}
	for figure, total := range now {
		moved := total.Sub(total, w.figures[figure]).RatString()
		if err := same("reported "+figure, moved, want[figure]); err != nil {
			return err
		}
	}
	return nil
}
