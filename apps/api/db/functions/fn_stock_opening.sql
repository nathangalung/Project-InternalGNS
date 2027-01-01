-- Canonical current body of fn_stock_opening (deployed by migration 00158).
CREATE OR REPLACE FUNCTION public.fn_stock_opening(p_item bigint, p_unit smallint, p_qty numeric, p_unit_cost numeric, p_date date, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_name TEXT;
  v_unit TEXT;
BEGIN
  SELECT name INTO v_name FROM items WHERE id = p_item AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk tidak ditemukan atau sudah nonaktif.'
      USING ERRCODE = 'P0014', COLUMN = 'itemId';
  END IF;
  SELECT code INTO v_unit FROM units WHERE id = p_unit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Satuan tidak ditemukan.'
      USING ERRCODE = 'P0014', COLUMN = 'unitId';
  END IF;
  PERFORM fn_refuse_retired_unit(p_unit, NULL, 'unitId');
  -- Stock follows its unit's product.
  p_item := fn_item_for_unit(p_item, p_unit, p_user_id);
  PERFORM fn_stock_lock(ARRAY[p_item]);
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Jumlah harus lebih dari 0.'
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  IF p_unit_cost IS NULL OR p_unit_cost < 0 THEN
    RAISE EXCEPTION 'Harga per satuan tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'unitCost';
  END IF;
  IF p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal stok awal tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'movementDate';
  END IF;
  IF p_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal stok awal terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'movementDate';
  END IF;
  -- Opening starts a balance once.
  IF EXISTS (SELECT 1 FROM stock_movements WHERE item_id = p_item AND unit_id = p_unit) THEN
    RAISE EXCEPTION 'Stok awal % (%) sudah tercatat atau stoknya sudah bergerak. Pakai Sesuaikan untuk mengubah jumlahnya.', v_name, v_unit
      USING ERRCODE = 'P0013';
  END IF;
  RETURN fn_stock_post(p_item, p_unit, 'opening', p_qty, ROUND(p_qty * p_unit_cost, 2), p_date,
                       NULL, NULL, NULL, NULL, p_user_id);
END;
$function$
