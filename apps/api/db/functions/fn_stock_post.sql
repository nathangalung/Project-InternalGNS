-- Canonical current body of fn_stock_post (deployed by migration 00168).
CREATE OR REPLACE FUNCTION public.fn_stock_post(p_item_id bigint, p_unit_id smallint, p_kind text, p_qty numeric, p_amount numeric, p_date date, p_purchase_line_id bigint, p_po_id bigint, p_po_item_id bigint, p_reason text, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_kind   TEXT;
  v_amount NUMERIC := p_amount;
  v_qty    NUMERIC;
  v_value  NUMERIC;
  v_id     BIGINT;
BEGIN
  PERFORM fn_stock_lock(ARRAY[p_item_id]);
  SELECT kind INTO v_kind FROM items WHERE id = p_item_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk tidak ditemukan.'
      USING ERRCODE = 'P0014', COLUMN = 'itemId';
  END IF;
  -- Kind changes never trap stock.
  IF p_qty > 0 AND p_kind IN ('opening', 'adjust') AND v_kind <> 'goods' THEN
    RAISE EXCEPTION 'Stok hanya untuk produk jenis Barang.'
      USING ERRCODE = 'P0014', COLUMN = 'itemId';
  END IF;
  IF p_qty < 0 THEN
    -- Refuses short stock first.
    v_value := fn_stock_out_amount(p_item_id, p_unit_id, -p_qty);
    v_amount := COALESCE(p_amount, -v_value);
  ELSIF v_amount IS NULL THEN
    SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(amount), 0) INTO v_qty, v_value
    FROM stock_movements WHERE item_id = p_item_id AND unit_id = p_unit_id;
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Isi harga per satuan karena stok sedang kosong.'
        USING ERRCODE = 'P0014', COLUMN = 'unitCost';
    END IF;
    v_amount := ROUND(p_qty * ROUND(v_value / v_qty, 2), 2);
  END IF;
  INSERT INTO stock_movements (item_id, unit_id, kind, qty, amount, movement_date,
                               purchase_line_id, po_id, po_item_id, reason, created_by)
  VALUES (p_item_id, p_unit_id, p_kind, p_qty, v_amount, COALESCE(p_date, CURRENT_DATE),
          p_purchase_line_id, p_po_id, p_po_item_id, NULLIF(BTRIM(p_reason), ''), p_user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$
