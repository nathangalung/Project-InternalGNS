-- Canonical current body of fn_spread_cost (deployed by migration 00143).
CREATE OR REPLACE FUNCTION public.fn_spread_cost(p_total numeric, p_weights numeric[])
 RETURNS numeric[]
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_n      NUMERIC := ROUND(p_total * 100);
  v_sum    NUMERIC;
  v_shares NUMERIC[];
BEGIN
  SELECT COALESCE(SUM(ROUND(w * 100)), 0) INTO v_sum FROM unnest(p_weights) AS u(w);
  IF v_sum = 0 THEN
    RETURN array_fill(0::numeric, ARRAY[COALESCE(array_length(p_weights, 1), 0)]);
  END IF;
  -- Largest remainder in sen.
  WITH l AS (
    SELECT i, ROUND(w * 100) AS g,
           div(v_n * ROUND(w * 100), v_sum) AS f,
           mod(v_n * ROUND(w * 100), v_sum) AS r
    FROM unnest(p_weights) WITH ORDINALITY AS u(w, i)
  ), k AS (
    SELECT i, f, row_number() OVER (ORDER BY r DESC, g DESC, i) AS rk FROM l
  )
  SELECT array_agg(ROUND((f + CASE WHEN rk <= v_n - (SELECT SUM(f) FROM l) THEN 1 ELSE 0 END) / 100, 2) ORDER BY i)
    INTO v_shares FROM k;
  RETURN v_shares;
END;
$function$
