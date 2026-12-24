-- Canonical current body of fn_po_has_costs (deployed by migration 00145).
CREATE OR REPLACE FUNCTION public.fn_po_has_costs(p_po_id bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  SELECT EXISTS (
           SELECT 1 FROM purchase_order_items pi
           CROSS JOIN LATERAL fn_po_line_cost_state(pi.id) c
           WHERE pi.po_id = p_po_id AND pi.item_type = 'product' AND c.live);
$function$
