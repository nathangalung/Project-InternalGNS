-- Canonical current body of fn_invoice_settled_amount.
CREATE OR REPLACE FUNCTION public.fn_invoice_settled_amount(p_invoice_id bigint)
 RETURNS numeric
 LANGUAGE sql
 STABLE
AS $function$
  -- Withheld PPh settles too.
  SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount + pph_amount ELSE -amount END), 0)
  FROM cash_entries WHERE invoice_id = p_invoice_id;
$function$
