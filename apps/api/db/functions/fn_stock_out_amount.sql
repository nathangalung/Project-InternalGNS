-- Canonical current body of fn_stock_out_amount (deployed by migration 00143).
CREATE OR REPLACE FUNCTION public.fn_stock_out_amount(p_item bigint, p_unit smallint, p_qty numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
  v_qty   NUMERIC;
  v_value NUMERIC;
BEGIN
  SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(amount), 0) INTO v_qty, v_value
  FROM stock_movements WHERE item_id = p_item AND unit_id = p_unit;
  IF p_qty > v_qty THEN
    RAISE EXCEPTION 'Stok % tidak cukup. Tersedia % %.',
      (SELECT name FROM items WHERE id = p_item), fn_qty_text(v_qty), (SELECT code FROM units WHERE id = p_unit)
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  -- Last unit takes all value.
  RETURN ROUND(v_value * p_qty / v_qty, 2);
END;
$function$
