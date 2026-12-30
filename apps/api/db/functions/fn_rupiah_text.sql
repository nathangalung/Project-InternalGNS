-- Canonical current body of fn_rupiah_text (deployed by migration 00151).
CREATE OR REPLACE FUNCTION public.fn_rupiah_text(p_amount numeric)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  -- Written as the web writes it.
  SELECT CASE WHEN p_amount < 0 THEN '-' ELSE '' END || 'Rp'
    || replace(translate(to_char(ABS(p_amount), 'FM999,999,999,999,990.00'), ',.', '.,'), ',00', '');
$function$
