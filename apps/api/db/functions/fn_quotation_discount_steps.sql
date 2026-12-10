-- Canonical current body of fn_quotation_discount_steps (deployed by migration 00134).
CREATE OR REPLACE FUNCTION public.fn_quotation_discount_steps(p_quotation_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  -- Step amounts on offered gross.
  SELECT fn_discount_steps_apply(q.discount_steps, (
    SELECT COALESCE(SUM(CASE WHEN qi.is_available THEN ROUND(qi.qty * qi.selling_price, 2) ELSE 0 END), 0)
    FROM quotation_items qi
    WHERE qi.quotation_id = q.id AND qi.item_type = 'product'))
  FROM quotations q WHERE q.id = p_quotation_id;
$function$
