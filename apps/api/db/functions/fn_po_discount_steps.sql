-- Canonical current body of fn_po_discount_steps (deployed by migration 00134).
CREATE OR REPLACE FUNCTION public.fn_po_discount_steps(p_po_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  -- Step amounts on offered gross.
  SELECT fn_discount_steps_apply(po.discount_steps, (
    SELECT COALESCE(SUM(CASE WHEN pi.is_available THEN ROUND(pi.qty * pi.selling_price, 2) ELSE 0 END), 0)
    FROM purchase_order_items pi
    WHERE pi.po_id = po.id AND pi.item_type = 'product'))
  FROM purchase_orders po WHERE po.id = p_po_id;
$function$
