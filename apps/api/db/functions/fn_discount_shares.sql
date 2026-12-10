-- Canonical current body of fn_discount_shares (deployed by migration 00134).
CREATE OR REPLACE FUNCTION public.fn_discount_shares(p_nominal numeric, p_gross numeric[])
 RETURNS numeric[]
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_n      NUMERIC;
  v_total  NUMERIC;
  v_shares NUMERIC[];
BEGIN
  IF p_nominal < 0 THEN
    RAISE EXCEPTION 'Diskon tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  v_n := ROUND(p_nominal * 100);
  SELECT COALESCE(SUM(ROUND(g * 100)), 0) INTO v_total FROM unnest(p_gross) AS u(g);
  IF v_n > v_total THEN
    RAISE EXCEPTION 'Total diskon melebihi total harga produk. Kurangi diskon atau ubah baris produk.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  IF v_total = 0 THEN
    RETURN array_fill(0::numeric, ARRAY[COALESCE(array_length(p_gross, 1), 0)]);
  END IF;
  -- Largest remainder, never above gross.
  WITH l AS (
    SELECT i, ROUND(g * 100) AS g,
           div(v_n * ROUND(g * 100), v_total) AS f,
           mod(v_n * ROUND(g * 100), v_total) AS r
    FROM unnest(p_gross) WITH ORDINALITY AS u(g, i)
  ), k AS (
    SELECT i, f, row_number() OVER (ORDER BY r DESC, g DESC, i) AS rk FROM l
  )
  SELECT array_agg(ROUND((f + CASE WHEN rk <= v_n - (SELECT SUM(f) FROM l) THEN 1 ELSE 0 END) / 100, 2) ORDER BY i)
    INTO v_shares FROM k;
  RETURN v_shares;
END;
$function$
