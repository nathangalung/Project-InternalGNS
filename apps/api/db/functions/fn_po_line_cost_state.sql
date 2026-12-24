-- Canonical current body of fn_po_line_cost_state (deployed by migration 00145).
CREATE OR REPLACE FUNCTION public.fn_po_line_cost_state(p_line_id bigint)
 RETURNS TABLE(live boolean, covered_qty numeric, unit_code text)
 LANGUAGE sql
 STABLE
AS $function$
  -- Works on dropped ids.
  WITH p AS (
    SELECT COALESCE(bool_or(pu.status <> 'cancelled' AND pl.po_qty > 0), FALSE) AS live,
           COALESCE(SUM(pl.po_qty) FILTER (WHERE pu.status = 'received'), 0) AS received
    FROM purchase_lines pl
    JOIN purchases pu ON pu.id = pl.purchase_id
    WHERE pl.po_item_id = p_line_id
  ), m AS (
    SELECT COALESCE(-SUM(sm.qty), 0) AS taken
    FROM stock_movements sm
    WHERE sm.po_item_id = p_line_id AND sm.kind IN ('take', 'return')
  )
  SELECT p.live OR m.taken > 0, p.received + m.taken,
         (SELECT u.code::text FROM purchase_order_items pi JOIN units u ON u.id = pi.unit_id
           WHERE pi.id = p_line_id)
  FROM p, m;
$function$
