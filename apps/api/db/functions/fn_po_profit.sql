-- Canonical current body of fn_po_profit (deployed by migration 00156).
CREATE OR REPLACE FUNCTION public.fn_po_profit(p_po_id bigint)
 RETURNS TABLE(sales_value numeric, shipping_value numeric, estimated_cost numeric, actual_cost numeric, cost numeric, estimated_profit numeric, profit numeric, margin_pct numeric, lines_total integer, lines_covered integer, is_actual boolean)
 LANGUAGE sql
 STABLE
AS $function$
  WITH s AS (
    SELECT COALESCE(SUM(pi.subtotal) FILTER (WHERE pi.item_type = 'product'), 0) AS sales,
           COALESCE(SUM(pi.subtotal) FILTER (WHERE pi.item_type = 'shipping'), 0) AS ship
    FROM purchase_order_items pi
    JOIN fn_po_billed_lines(p_po_id) b ON b.line_id = pi.id
  ), t AS (
    SELECT COALESCE((SELECT purchase_tracked FROM purchase_orders WHERE id = p_po_id), FALSE) AS tracked
  ), l AS (
    -- No offered item is goods.
    SELECT c.*, COALESCE(pi.billed_kind, it.kind, 'goods') = 'goods' AS goods
    FROM fn_po_line_coverage(p_po_id) c
    JOIN purchase_order_items pi ON pi.id = c.line_id
    LEFT JOIN items it ON it.id = c.item_id
    WHERE c.billed AND c.qty > 0
  ), c AS (
    -- Tracked in-house Jasa costs nothing.
    SELECT COALESCE(SUM(ROUND(l.qty * COALESCE(l.cost_price, 0), 2)), 0) AS est,
           COALESCE(SUM(l.received_cost + l.taken_cost), 0) AS act,
           COALESCE(SUM(l.received_cost + l.taken_cost
             + CASE WHEN l.goods OR NOT t.tracked
                    THEN ROUND(l.open_qty * COALESCE(l.cost_price, 0), 2) ELSE 0 END), 0) AS cost,
           (COUNT(*) FILTER (WHERE l.goods))::int AS total,
           (COUNT(*) FILTER (WHERE l.goods AND l.open_qty = 0))::int AS covered
    FROM l CROSS JOIN t
  )
  SELECT s.sales, s.ship, c.est, c.act, c.cost,
         s.sales - c.est, s.sales - c.cost,
         CASE WHEN s.sales > 0 THEN ROUND((s.sales - c.cost) * 100 / s.sales, 2) END,
         c.total, c.covered,
         c.covered = c.total AND (t.tracked OR c.total > 0)
  FROM s, c, t;
$function$
