-- Canonical current body of fn_purchase_line_po_cost (deployed by migration 00143).
CREATE OR REPLACE FUNCTION public.fn_purchase_line_po_cost(p_line_total numeric, p_share numeric, p_qty numeric, p_po_qty numeric)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
AS $function$
  -- Stock part is the rest.
  SELECT ROUND((p_line_total + p_share) * COALESCE(p_po_qty, 0) / p_qty, 2);
$function$
