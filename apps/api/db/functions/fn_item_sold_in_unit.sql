-- Canonical current body of fn_item_sold_in_unit.
CREATE OR REPLACE FUNCTION public.fn_item_sold_in_unit(p_item_id bigint, p_unit_id smallint)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  -- A missing unit fits any.
  SELECT COALESCE((SELECT i.default_unit_id = p_unit_id FROM items i WHERE i.id = p_item_id), TRUE);
$function$
