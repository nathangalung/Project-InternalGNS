-- Canonical current body of fn_purchase_effective_status (deployed by migration 00149).
CREATE OR REPLACE FUNCTION public.fn_purchase_effective_status(p_status text, p_expected date)
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  -- Terlambat is derived, never stored.
  SELECT CASE WHEN p_status IN ('ordered', 'shipped') AND p_expected < CURRENT_DATE
              THEN 'late' ELSE p_status END;
$function$
