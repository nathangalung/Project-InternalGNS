-- name: purchases.list_base
-- Label filled in Go.
SELECT p.id, p.purchase_no, p.vendor_id, v.name AS vendor_name, p.purchase_date::text AS purchase_date,
       p.expected_date::text AS expected_date, p.receipt_object_key,
       fn_purchase_effective_status(p.status, p.expected_date) = 'late' AS late, p.receipt_no, p.shipping_cost::text AS shipping_cost, t.goods::text AS goods_total,
       p.ppn_amount::text AS ppn_amount, t.returned::text AS returned_amount, (t.goods + p.shipping_cost + p.ppn_amount - t.returned)::text AS total, p.notes, p.status, ''::text AS status_label,
       p.cancel_reason, p.row_version, u.name AS created_by_name, p.created_at
FROM purchases p
JOIN vendors v ON v.id = p.vendor_id
JOIN users u ON u.id = p.created_by
CROSS JOIN LATERAL (
  SELECT COALESCE(SUM(pl.line_total), 0) AS goods,
         COALESCE(SUM((SELECT SUM(pr.refund_amount) FROM purchase_returns pr WHERE pr.purchase_line_id = pl.id)), 0) AS returned
  FROM purchase_lines pl WHERE pl.purchase_id = p.id
) t
WHERE 1=1;

-- name: purchases.list_count_base
SELECT COUNT(*)
FROM purchases p
JOIN vendors v ON v.id = p.vendor_id
WHERE 1=1;

-- name: purchases.get
SELECT p.id, p.purchase_no, p.vendor_id, v.name AS vendor_name, p.purchase_date::text AS purchase_date,
       p.expected_date::text AS expected_date, p.receipt_object_key,
       fn_purchase_effective_status(p.status, p.expected_date) = 'late' AS late, p.receipt_no, p.shipping_cost::text AS shipping_cost, t.goods::text AS goods_total,
       p.ppn_amount::text AS ppn_amount, t.returned::text AS returned_amount, (t.goods + p.shipping_cost + p.ppn_amount - t.returned)::text AS total, p.notes, p.status, ''::text AS status_label,
       p.cancel_reason, p.row_version, u.name AS created_by_name, p.created_at
FROM purchases p
JOIN vendors v ON v.id = p.vendor_id
JOIN users u ON u.id = p.created_by
CROSS JOIN LATERAL (
  SELECT COALESCE(SUM(pl.line_total), 0) AS goods,
         COALESCE(SUM((SELECT SUM(pr.refund_amount) FROM purchase_returns pr WHERE pr.purchase_line_id = pl.id)), 0) AS returned
  FROM purchase_lines pl WHERE pl.purchase_id = p.id
) t
WHERE p.id = $1;

-- name: purchases.lines
-- The PO side reads live.
SELECT pl.id, pl.item_id, it.name AS item_name, it.impa_code AS item_code, COALESCE(pi.billed_kind, it.kind) AS kind, pl.unit_id, un.code AS unit_code,
       pl.qty::text AS qty, pl.unit_price::text AS unit_price, pl.line_total::text AS line_total,
       pl.shipping_share::text AS shipping_share,
       ROUND((pl.line_total + pl.shipping_share) / pl.qty, 2)::text AS landed_unit_cost,
       (pl.qty - COALESCE(pl.po_qty, 0))::text AS stock_qty,
       pl.po_item_id, pl.po_qty::text AS po_qty, po.id AS po_id, pi.line_number AS po_line_number, po.quotation_id, po.po_number,
       cc.name AS client_name
FROM purchase_lines pl
JOIN items it ON it.id = pl.item_id
JOIN units un ON un.id = pl.unit_id
LEFT JOIN purchase_order_items pi ON pi.id = pl.po_item_id
LEFT JOIN purchase_orders po ON po.id = pi.po_id
LEFT JOIN company_client cc ON cc.id = po.company_client_id
WHERE pl.purchase_id = $1
ORDER BY pl.id;

-- name: purchases.history
SELECT h.from_status, h.to_status, h.note, u.name AS changed_by_name, h.changed_at
FROM purchase_status_history h
JOIN users u ON u.id = h.changed_by
WHERE h.purchase_id = $1
ORDER BY h.changed_at, h.id;

-- name: purchases.exists
SELECT EXISTS (SELECT 1 FROM purchases WHERE id = $1);

-- name: purchases.save
SELECT fn_purchase_save($1, $2, $3, $4, $5::date, $6, $7::numeric, $8, $9::jsonb, $10::date, NULLIF($11::text, '')::numeric);

-- name: purchases.change_status
SELECT fn_change_purchase_status($1, $2, $3, $4, $5);

-- name: purchases.move_to_stock
SELECT fn_purchase_move_to_stock($1, $2, $3, $4::numeric, $5);

-- name: purchases.needs_base
-- Open lines, Go adds statuses.
SELECT c.line_id AS po_item_id, po.id AS po_id, po.quotation_id, po.po_number,
       cc.name AS client_name, pi.line_number, c.item_id, COALESCE(pi.item_name, it.name) AS item_name,
       pi.item_code, qi.internal_note, c.unit_id, un.code AS unit_code, c.qty::text AS qty,
       (c.received_qty + c.taken_qty)::text AS covered_qty, c.ordered_qty::text AS ordered_qty,
       GREATEST(c.open_qty - c.ordered_qty, 0)::text AS need_qty, COALESCE(sb.qty, 0)::text AS stock_qty,
       COALESCE(pv.id, rec.vendor_id) AS vendor_id, COALESCE(pv.name, rec.vendor_name)::text AS vendor_name,
       CASE WHEN pv.id IS NOT NULL THEN NULLIF(pi.cost_price, 0)
            WHEN fn_item_sold_in_unit(c.item_id, c.unit_id) THEN COALESCE(nota.unit_price, rec.cost_price) END::text AS unit_cost
FROM purchase_orders po
CROSS JOIN LATERAL fn_po_line_coverage(po.id) c
JOIN purchase_order_items pi ON pi.id = c.line_id
JOIN items it ON it.id = c.item_id
JOIN units un ON un.id = c.unit_id
JOIN company_client cc ON cc.id = po.company_client_id
LEFT JOIN quotation_items qi ON qi.id = pi.quotation_item_id
LEFT JOIN v_stock_balances sb ON sb.item_id = c.item_id AND sb.unit_id = c.unit_id
-- Ubah PO already chose these.
LEFT JOIN vendor_products vp ON vp.id = pi.vendor_product_id
LEFT JOIN vendors pv ON pv.id = vp.vendor_id AND pv.is_active
LEFT JOIN LATERAL (
  SELECT r.vendor_id, r.vendor_name, r.cost_price, r.purchased_on
  FROM fn_recommend_lines(po.company_client_id, ARRAY[c.item_id]) r
) rec ON TRUE
-- Nota price, ongkir left out.
LEFT JOIN LATERAL (
  SELECT pl.unit_price
  FROM purchase_lines pl
  JOIN purchases p ON p.id = pl.purchase_id AND p.status <> 'cancelled'
  WHERE pl.item_id = c.item_id AND pl.unit_id = COALESCE(it.default_unit_id, pl.unit_id)
    AND p.vendor_id = rec.vendor_id AND p.purchase_date = rec.purchased_on
  ORDER BY p.id DESC, pl.id DESC LIMIT 1
) nota ON TRUE
WHERE c.billed AND c.open_qty > 0;

-- name: purchases.needs_count_base
SELECT COUNT(*)
FROM purchase_orders po
CROSS JOIN LATERAL fn_po_line_coverage(po.id) c
JOIN purchase_order_items pi ON pi.id = c.line_id
JOIN items it ON it.id = c.item_id
JOIN units un ON un.id = c.unit_id
JOIN company_client cc ON cc.id = po.company_client_id
WHERE c.billed AND c.open_qty > 0;

-- name: purchases.po_header
SELECT po.id AS po_id, po.quotation_id, po.po_number, po.po_date::date::text AS po_date, cc.name AS client_name
FROM purchase_orders po
JOIN company_client cc ON cc.id = po.company_client_id
WHERE po.id = $1;

-- name: purchases.set_receipt
UPDATE purchases SET receipt_object_key = $2, updated_by = $3 WHERE id = $1;

-- name: purchases.by_po_list_base
-- Label filled in Go.
SELECT o.po_id, o.quotation_id, o.po_number, o.po_date::text AS po_date, o.client_name, o.line_count,
       o.done_count, o.need_count, o.late_count, o.state, ''::text AS state_label
FROM v_po_purchasing o
WHERE 1=1;

-- name: purchases.by_po_list_count_base
SELECT COUNT(*) FROM v_po_purchasing o
WHERE 1=1;

-- name: purchases.by_po
-- Go drops cancelled sources.
SELECT c.line_id AS po_item_id, pi.line_number, c.item_id, COALESCE(pi.item_name, '') AS item_name,
       pi.item_code, qi.internal_note, pv.name AS planned_vendor, COALESCE(pi.billed_kind, it.kind, 'goods') AS kind, un.code AS unit_code, c.qty::text AS qty, c.billed, c.received_qty::text AS received_qty,
       c.taken_qty::text AS taken_qty, c.ordered_qty::text AS ordered_qty, c.open_qty::text AS open_qty,
       (c.received_cost + c.taken_cost)::text AS actual_cost, COALESCE(sb.qty, 0)::text AS stock_qty,
       COALESCE(src.sources, '[]'::jsonb) AS sources
FROM fn_po_line_coverage($1) c
JOIN purchase_order_items pi ON pi.id = c.line_id
LEFT JOIN quotation_items qi ON qi.id = pi.quotation_item_id
LEFT JOIN items it ON it.id = c.item_id
LEFT JOIN units un ON un.id = c.unit_id
LEFT JOIN vendor_products vp ON vp.id = pi.vendor_product_id
LEFT JOIN vendors pv ON pv.id = vp.vendor_id
LEFT JOIN v_stock_balances sb ON sb.item_id = c.item_id AND sb.unit_id = c.unit_id
LEFT JOIN LATERAL (
  SELECT jsonb_agg(x.j ORDER BY x.d, x.k, x.id) AS sources
  FROM (
    SELECT p.purchase_date AS d, 0 AS k, pl.id,
           jsonb_build_object('kind', 'purchase', 'purchaseId', p.id, 'purchaseNo', p.purchase_no,
             'purchaseLineId', pl.id, 'purchaseStatus', p.status,
             'purchaseLate', fn_purchase_effective_status(p.status, p.expected_date) = 'late',
             'vendorName', v.name, 'qty', pl.po_qty::text,
             'cost', fn_purchase_line_po_cost(pl.line_total, pl.shipping_share, pl.qty, pl.po_qty)::text,
             'ppn', ROUND(p.ppn_amount * pl.line_total * COALESCE(pl.po_qty, 0) / pl.qty
                          / NULLIF(p.shipping_cost + (SELECT SUM(a.line_total) FROM purchase_lines a WHERE a.purchase_id = p.id), 0))::text,
             'date', p.purchase_date::text) AS j
    FROM purchase_lines pl
    JOIN purchases p ON p.id = pl.purchase_id
    JOIN vendors v ON v.id = p.vendor_id
    WHERE pl.po_item_id = c.line_id
    UNION ALL
    SELECT sm.movement_date, 1, sm.id,
           jsonb_build_object('kind', 'stock', 'qty', (-sm.qty)::text, 'cost', (-sm.amount)::text,
             'date', sm.movement_date::text)
    FROM stock_movements sm
    WHERE sm.po_item_id = c.line_id AND sm.kind IN ('take', 'return')
  ) x
) src ON TRUE
ORDER BY pi.line_number;
