-- Canonical current body of fn_invoice_held_amount.
CREATE OR REPLACE FUNCTION public.fn_invoice_held_amount(p_invoice_id bigint)
 RETURNS numeric
 LANGUAGE sql
 STABLE
AS $function$
  -- Client money only, PPh went to DJP.
  SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0)
  FROM cash_entries WHERE invoice_id = p_invoice_id;
$function$
