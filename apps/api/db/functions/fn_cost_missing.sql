-- Canonical current body of fn_cost_missing (deployed by migration 00143).
CREATE OR REPLACE FUNCTION public.fn_cost_missing(p_item_id bigint, p_cost numeric)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  -- Only Pengiriman may cost nothing.
  SELECT CASE WHEN p_cost > 0 THEN FALSE
              WHEN p_cost = 0 THEN NOT EXISTS (
                SELECT 1 FROM items WHERE id = p_item_id AND kind = 'delivery')
              ELSE TRUE END;
$function$
