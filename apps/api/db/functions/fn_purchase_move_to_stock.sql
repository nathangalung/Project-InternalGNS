-- Canonical current body of fn_purchase_move_to_stock (deployed by migration 00168).
CREATE OR REPLACE FUNCTION public.fn_purchase_move_to_stock(p_id bigint, p_if_match integer, p_line_id bigint, p_qty numeric, p_user_id bigint)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_p         purchases%ROWTYPE;
  l           RECORD;
  v_po_status TEXT;
  v_new       NUMERIC;
  v_note      TEXT;
  v_version   INT;
BEGIN
  SELECT * INTO v_p FROM purchases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_p.row_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF v_p.status = 'cancelled' THEN
    RAISE EXCEPTION 'Pembelian yang dibatalkan tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;
  SELECT pl.id, pl.item_id, pl.unit_id, pl.qty, pl.unit_price, pl.line_total, pl.shipping_share, pl.po_qty,
         pi.po_id, it.name AS item_name, COALESCE(pi.billed_kind, it.kind) AS kind, u.code AS unit_code
    INTO l
  FROM purchase_lines pl
  JOIN items it ON it.id = pl.item_id
  JOIN units u ON u.id = pl.unit_id
  LEFT JOIN purchase_order_items pi ON pi.id = pl.po_item_id
  WHERE pl.id = p_line_id AND pl.purchase_id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Baris pembelian tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 OR p_qty > COALESCE(l.po_qty, 0) THEN
    RAISE EXCEPTION 'Jumlah harus lebih dari 0 dan paling banyak % %.', fn_qty_text(COALESCE(l.po_qty, 0)), l.unit_code
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  IF l.kind <> 'goods' THEN
    RAISE EXCEPTION 'Jasa dan Pengiriman tidak bisa masuk stok.'
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  -- PO before the item.
  SELECT status INTO v_po_status FROM purchase_orders WHERE id = l.po_id FOR UPDATE;
  v_new := l.po_qty - p_qty;
  IF v_p.status = 'received' THEN
    PERFORM fn_stock_post(l.item_id, l.unit_id, 'purchase', p_qty,
      fn_purchase_line_po_cost(l.line_total, l.shipping_share, l.qty, l.po_qty)
        - fn_purchase_line_po_cost(l.line_total, l.shipping_share, l.qty, v_new),
      NULL, l.id, NULL, NULL, NULL, p_user_id);
    UPDATE purchase_lines SET po_qty = v_new WHERE id = l.id;
  ELSIF v_new = 0 THEN
    UPDATE purchase_lines SET po_item_id = NULL, po_qty = NULL WHERE id = l.id;
  ELSE
    -- Moved part gets own line.
    UPDATE purchase_lines SET qty = v_new, po_qty = v_new WHERE id = l.id;
    INSERT INTO purchase_lines (purchase_id, item_id, unit_id, qty, unit_price)
    VALUES (p_id, l.item_id, l.unit_id, p_qty, l.unit_price);
    PERFORM fn_purchase_spread_shipping(p_id);
  END IF;
  v_note := CASE v_p.status WHEN 'received' THEN 'Dipindahkan ke stok'
                            ELSE 'Dialihkan ke stok, masuk saat barang diterima' END;
  -- The trigger bumps row_version.
  UPDATE purchases SET updated_by = p_user_id WHERE id = p_id RETURNING row_version INTO v_version;
  INSERT INTO po_status_history (po_id, from_status, to_status, note, changed_by)
  VALUES (l.po_id, v_po_status, v_po_status,
          format('%s: %s %s %s dari %s', v_note, fn_qty_text(p_qty), l.unit_code, l.item_name, v_p.purchase_no),
          p_user_id);
  INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
  VALUES (p_id, v_p.status, v_p.status,
          format('%s: %s %s %s', v_note, fn_qty_text(p_qty), l.unit_code, l.item_name), p_user_id);
  RETURN v_version;
END;
$function$
