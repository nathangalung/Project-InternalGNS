-- Canonical current body of fn_discount_shares (deployed by migration 00143).
CREATE OR REPLACE FUNCTION public.fn_discount_shares(p_nominal numeric, p_gross numeric[])
 RETURNS numeric[]
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_total NUMERIC;
BEGIN
  IF p_nominal < 0 THEN
    RAISE EXCEPTION 'Diskon tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  SELECT COALESCE(SUM(ROUND(g * 100)), 0) INTO v_total FROM unnest(p_gross) AS u(g);
  IF ROUND(p_nominal * 100) > v_total THEN
    RAISE EXCEPTION 'Total diskon melebihi total harga produk. Kurangi diskon atau ubah baris produk.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  -- Never above gross, checked above.
  RETURN fn_spread_cost(p_nominal, p_gross);
END;
$function$
