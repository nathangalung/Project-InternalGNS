-- Canonical current body of fn_stock_adjust (deployed by migration 00145).
CREATE OR REPLACE FUNCTION public.fn_stock_adjust(p_item bigint, p_unit smallint, p_counted numeric, p_expected numeric, p_reason text, p_unit_cost numeric, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_qty   NUMERIC;
  v_delta NUMERIC;
BEGIN
  IF NULLIF(BTRIM(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Isi alasan penyesuaian.'
      USING ERRCODE = 'P0014', COLUMN = 'reason';
  END IF;
  IF p_counted IS NULL OR p_counted < 0 THEN
    RAISE EXCEPTION 'Jumlah fisik tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'countedQty';
  END IF;
  IF p_unit_cost < 0 THEN
    RAISE EXCEPTION 'Harga per satuan tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'unitCost';
  END IF;
  PERFORM fn_stock_lock(ARRAY[p_item]);
  IF NOT EXISTS (SELECT 1 FROM items WHERE id = p_item) THEN
    RAISE EXCEPTION 'Produk tidak ditemukan.'
      USING ERRCODE = 'P0014', COLUMN = 'itemId';
  END IF;
  SELECT COALESCE(SUM(qty), 0) INTO v_qty
  FROM stock_movements WHERE item_id = p_item AND unit_id = p_unit;
  -- New balance, no retired unit.
  IF NOT EXISTS (SELECT 1 FROM stock_movements WHERE item_id = p_item AND unit_id = p_unit) THEN
    PERFORM fn_refuse_retired_unit(p_unit, NULL, 'unitId');
  END IF;
  IF v_qty IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'Stok sudah berubah. Muat ulang halaman.'
      USING ERRCODE = 'P0010';
  END IF;
  v_delta := p_counted - v_qty;
  IF v_delta = 0 THEN
    RAISE EXCEPTION 'Jumlah fisik sama dengan stok tercatat.'
      USING ERRCODE = 'P0014', COLUMN = 'countedQty';
  END IF;
  -- Gain at average or cost.
  RETURN fn_stock_post(p_item, p_unit, 'adjust', v_delta,
                       CASE WHEN v_delta > 0 AND v_qty <= 0 THEN ROUND(v_delta * p_unit_cost, 2) END,
                       CURRENT_DATE, NULL, NULL, NULL, p_reason, p_user_id);
END;
$function$
