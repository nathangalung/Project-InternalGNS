-- Canonical current body of fn_po_billed_lines (deployed by migration 00156).
CREATE OR REPLACE FUNCTION public.fn_po_billed_lines(p_po_id bigint)
 RETURNS TABLE(line_id bigint, goods_or_service text)
 LANGUAGE sql
 STABLE
AS $function$
  WITH l AS (
    SELECT pi.id, pi.subtotal,
           CASE WHEN pi.item_type = 'shipping' THEN 'delivery'
                ELSE COALESCE(pi.billed_kind, it.kind, 'goods') END AS kind
    FROM purchase_order_items pi
    LEFT JOIN items it ON it.id = pi.offered_item_id
    WHERE pi.po_id = p_po_id
  )
  -- Delivery bills only on its own.
  SELECT l.id, CASE l.kind WHEN 'goods' THEN 'B' ELSE 'J' END
  FROM l
  WHERE l.kind <> 'delivery'
     OR NOT EXISTS (SELECT 1 FROM l o WHERE o.kind <> 'delivery' AND o.subtotal > 0);
$function$
