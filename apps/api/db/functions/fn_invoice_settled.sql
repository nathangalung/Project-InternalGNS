-- Canonical current body of fn_invoice_settled (deployed by migration 00151).
CREATE OR REPLACE FUNCTION public.fn_invoice_settled(p_invoice_id bigint)
 RETURNS numeric
 LANGUAGE sql
 STABLE
AS $function$
  -- Withheld PPh settles too.
  SELECT COALESCE(SUM(amount + pph_amount), 0) FROM cash_entries WHERE invoice_id = p_invoice_id;
$function$
