-- Canonical current body of fn_qty_text (deployed by migration 00143).
CREATE OR REPLACE FUNCTION public.fn_qty_text(p_qty numeric)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  -- Indonesian, as the web shows.
  SELECT rtrim(translate(to_char(p_qty, 'FM9,999,999,999,990.99'), ',.', '.,'), ',');
$function$
