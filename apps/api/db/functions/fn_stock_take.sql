-- Canonical current body of fn_stock_take (deployed by migration 00145).
CREATE OR REPLACE FUNCTION public.fn_stock_take(p_po_item_id bigint, p_qty numeric, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_po     BIGINT;
  v_status TEXT;
  v_line   RECORD;
  v_id     BIGINT;
BEGIN
  SELECT po_id INTO v_po FROM purchase_order_items WHERE id = p_po_item_id;
  SELECT status INTO v_status FROM purchase_orders WHERE id = v_po FOR UPDATE;
  -- Reread under PO lock.
  SELECT c.*, i.name AS item_name, u.code AS unit_code INTO v_line
  FROM fn_po_line_coverage(v_po) c
  LEFT JOIN items i ON i.id = c.item_id
  LEFT JOIN units u ON u.id = c.unit_id
  WHERE c.line_id = p_po_item_id;
  IF v_status IS NULL OR v_line.line_id IS NULL THEN
    RAISE EXCEPTION 'Baris PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_status = 'CANCELLED' THEN
    RAISE EXCEPTION 'PO yang dibatalkan tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;
  IF v_line.item_id IS NULL OR v_line.unit_id IS NULL OR NOT v_line.billed THEN
    RAISE EXCEPTION 'Baris ini tidak bisa diambil dari stok.'
      USING ERRCODE = 'P0014', COLUMN = 'poItemId';
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Jumlah harus lebih dari 0.'
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  IF p_qty > v_line.open_qty THEN
    RAISE EXCEPTION 'Jumlah melebihi sisa kebutuhan baris ini (% %).', fn_qty_text(v_line.open_qty), v_line.unit_code
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  v_id := fn_stock_post(v_line.item_id, v_line.unit_id, 'take', -p_qty, NULL, CURRENT_DATE,
                        NULL, v_po, p_po_item_id, NULL, p_user_id);
  INSERT INTO po_status_history (po_id, from_status, to_status, note, changed_by)
  VALUES (v_po, v_status, v_status,
          format('Ambil dari stok %s %s %s', fn_qty_text(p_qty), v_line.unit_code, v_line.item_name), p_user_id);
  RETURN v_id;
END;
$function$
