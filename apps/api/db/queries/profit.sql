-- name: profit.po
-- A PO, cancelled POs too.
SELECT po.id                  AS po_id,
       p.sales_value::text    AS sales_value,
       p.estimated_cost::text AS estimated_cost,
       p.cost::text           AS cost,
       p.estimated_profit::text AS estimated_profit,
       p.profit::text         AS profit,
       p.margin_pct::text     AS margin_pct,
       p.is_actual, p.lines_total, p.lines_covered,
       -- Planned Jasa not bought yet.
       po.purchase_tracked AND EXISTS (
         SELECT 1 FROM fn_po_line_coverage(po.id) c
         JOIN purchase_order_items pi ON pi.id = c.line_id
         JOIN items it ON it.id = c.item_id AND COALESCE(pi.billed_kind, it.kind) <> 'goods'
         WHERE c.billed AND c.open_qty > 0 AND c.cost_price > 0) AS service_uncounted
FROM purchase_orders po
CROSS JOIN LATERAL fn_po_profit(po.id) p
WHERE po.id = $1;

-- name: profit.report_base
-- Live POs, figures from v_po_profit.
SELECT v.po_id, po.quotation_id, po.po_number, po.delivery_note_number,
       po.po_date::text       AS po_date,
       po.status              AS po_status,
       po.company_client_id   AS client_id,
       cc.name                AS client_name,
       v.sales_value::text    AS sales_value,
       v.estimated_cost::text AS estimated_cost,
       v.cost::text           AS cost,
       v.estimated_profit::text AS estimated_profit,
       v.profit::text         AS profit,
       v.margin_pct::text     AS margin_pct,
       v.is_actual, v.lines_total, v.lines_covered
FROM v_po_profit v
JOIN purchase_orders po ON po.id = v.po_id
JOIN company_client cc ON cc.id = po.company_client_id
WHERE 1=1;

-- name: profit.report_count_base
SELECT COUNT(*)
FROM v_po_profit v
JOIN purchase_orders po ON po.id = v.po_id
WHERE 1=1;

-- name: profit.report_summary_base
-- Totals before paging, summed margin.
SELECT COALESCE(SUM(v.sales_value), 0)::text      AS sales_value,
       COALESCE(SUM(v.profit), 0)::text           AS profit,
       CASE WHEN SUM(v.sales_value) > 0
            THEN ROUND(SUM(v.profit) * 100 / SUM(v.sales_value), 2)::text END AS margin_pct,
       COUNT(*) FILTER (WHERE v.is_actual)     AS actual_count,
       COUNT(*) FILTER (WHERE NOT v.is_actual) AS estimate_count
FROM v_po_profit v
JOIN purchase_orders po ON po.id = v.po_id
WHERE 1=1;
