-- Canonical current body of fn_po_line_coverage (deployed by migration 00149).
CREATE OR REPLACE FUNCTION public.fn_po_line_coverage(p_po_id bigint)
 RETURNS TABLE(line_id bigint, item_id bigint, unit_id smallint, qty numeric, cost_price numeric, billed boolean, received_qty numeric, received_cost numeric, taken_qty numeric, taken_cost numeric, ordered_qty numeric, open_qty numeric)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT pi.id, pi.offered_item_id, pi.unit_id, pi.qty, pi.cost_price,
         b.line_id IS NOT NULL,
         COALESCE(r.qty, 0), COALESCE(r.cost, 0),
         COALESCE(m.qty, 0), COALESCE(m.cost, 0),
         COALESCE(o.qty, 0),
         GREATEST(pi.qty - COALESCE(r.qty, 0) - COALESCE(m.qty, 0), 0)
  FROM purchase_order_items pi
  LEFT JOIN fn_po_billed_lines(p_po_id) b ON b.line_id = pi.id
  LEFT JOIN LATERAL (
    SELECT SUM(pl.po_qty) AS qty,
           SUM(fn_purchase_line_po_cost(pl.line_total, pl.shipping_share, pl.qty, pl.po_qty)) AS cost
    FROM purchase_lines pl
    JOIN purchases p ON p.id = pl.purchase_id AND p.status = 'received'
    WHERE pl.po_item_id = pi.id
  ) r ON TRUE
  LEFT JOIN LATERAL (
    -- Takes are negative, returns positive.
    SELECT -SUM(sm.qty) AS qty, -SUM(sm.amount) AS cost
    FROM stock_movements sm
    WHERE sm.po_item_id = pi.id AND sm.kind IN ('take', 'return')
  ) m ON TRUE
  LEFT JOIN LATERAL (
    SELECT SUM(pl.po_qty) AS qty
    FROM purchase_lines pl
    JOIN purchases p ON p.id = pl.purchase_id AND p.status IN ('ordered', 'shipped')
    WHERE pl.po_item_id = pi.id
  ) o ON TRUE
  WHERE pi.po_id = p_po_id AND pi.item_type = 'product'
  ORDER BY pi.line_number;
$function$
