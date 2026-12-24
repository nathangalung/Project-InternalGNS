-- Canonical current body of fn_price_is_fresh (deployed by migration 00143).
CREATE OR REPLACE FUNCTION public.fn_price_is_fresh(p_on date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  -- The edge day still counts.
  SELECT p_on IS NOT NULL AND p_on >= CURRENT_DATE - INTERVAL '6 months';
$function$
