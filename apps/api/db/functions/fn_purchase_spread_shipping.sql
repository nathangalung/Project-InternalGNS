-- Canonical current body of fn_purchase_spread_shipping (deployed by migration 00144).
CREATE OR REPLACE FUNCTION public.fn_purchase_spread_shipping(p_purchase_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_cost   NUMERIC;
  v_ids    BIGINT[];
  v_totals NUMERIC[];
BEGIN
  SELECT shipping_cost INTO v_cost FROM purchases WHERE id = p_purchase_id;
  SELECT array_agg(id ORDER BY id), array_agg(line_total ORDER BY id)
    INTO v_ids, v_totals
  FROM purchase_lines WHERE purchase_id = p_purchase_id;
  IF v_cost > 0 AND COALESCE((SELECT SUM(t) FROM unnest(v_totals) AS u(t)), 0) = 0 THEN
    RAISE EXCEPTION 'Ongkir tidak bisa dibagi karena total harga barang masih 0.'
      USING ERRCODE = 'P0014', COLUMN = 'shippingCost';
  END IF;
  -- Spread by value, in sen.
  UPDATE purchase_lines pl SET shipping_share = s.share
  FROM unnest(v_ids, fn_spread_cost(v_cost, v_totals)) AS s(id, share)
  WHERE pl.id = s.id;
END;
$function$
