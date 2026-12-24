-- Canonical current body of fn_stock_lock (deployed by migration 00143).
CREATE OR REPLACE FUNCTION public.fn_stock_lock(p_item_ids bigint[])
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM 1 FROM items WHERE id = ANY(p_item_ids) ORDER BY id FOR NO KEY UPDATE;
END;
$function$
