-- Canonical current body of fn_change_purchase_status (deployed by migration 00155).
CREATE OR REPLACE FUNCTION public.fn_change_purchase_status(p_id bigint, p_if_match integer, p_to text, p_user_id bigint, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_p       purchases%ROWTYPE;
  v_reason  TEXT := NULLIF(BTRIM(p_reason), '');
  v_ids     BIGINT[];
  v_orig    NUMERIC[];
  v_i       INT;
  l         RECORD;
  v_open    NUMERIC;
  v_po_qty  NUMERIC;
  v_stock   NUMERIC;
  v_have    NUMERIC;
  v_value   NUMERIC;
  v_version INT;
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
  IF p_to = v_p.status THEN
    RETURN v_p.row_version;
  END IF;
  -- Mirrors purchases.Transitions.
  IF NOT ((v_p.status = 'ordered' AND p_to IN ('shipped', 'received', 'cancelled'))
          OR (v_p.status = 'shipped' AND p_to IN ('ordered', 'received', 'cancelled'))
          OR (v_p.status = 'received' AND p_to = 'cancelled')) THEN
    RAISE EXCEPTION 'Status pembelian ini tidak dapat diubah ke %.',
      CASE p_to WHEN 'ordered' THEN 'Dipesan' WHEN 'shipped' THEN 'Dikirim' WHEN 'received' THEN 'Diterima'
                WHEN 'cancelled' THEN 'Dibatalkan' ELSE p_to END
      USING ERRCODE = 'P0012';
  END IF;
  IF p_to = 'cancelled' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'Isi alasan pembatalan.'
      USING ERRCODE = 'P0014', COLUMN = 'reason';
  END IF;

  IF p_to = 'received' AND v_p.receipt_object_key IS NULL THEN
    RAISE EXCEPTION 'Unggah berkas nota dulu sebelum barang diterima.'
      USING ERRCODE = 'P0014', COLUMN = 'receipt';
  END IF;

  -- Price 0 only while in progress.
  IF p_to = 'received' THEN
    SELECT x.i, x.name INTO l
    FROM (SELECT ROW_NUMBER() OVER (ORDER BY pl.id) - 1 AS i, pl.item_id, pl.unit_price, it.name
          FROM purchase_lines pl JOIN items it ON it.id = pl.item_id WHERE pl.purchase_id = p_id) x
    WHERE fn_cost_missing(x.item_id, x.unit_price) ORDER BY x.i LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Isi harga % dulu sebelum barang diterima.', l.name
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitPrice', l.i);
    END IF;
  END IF;

  -- POs, then items, then lines.
  PERFORM 1 FROM purchase_orders
  WHERE id IN (SELECT pi.po_id FROM purchase_lines pl
               JOIN purchase_order_items pi ON pi.id = pl.po_item_id
               WHERE pl.purchase_id = p_id)
  ORDER BY id FOR UPDATE;
  PERFORM fn_stock_lock(ARRAY(SELECT item_id FROM purchase_lines WHERE purchase_id = p_id));

  IF p_to = 'received' THEN
    SELECT array_agg(id ORDER BY id), array_agg(po_qty ORDER BY id) INTO v_ids, v_orig
    FROM purchase_lines WHERE purchase_id = p_id;
    -- Earlier lines count as covered.
    UPDATE purchases SET status = 'received', received_at = NOW(), received_by = p_user_id, updated_by = p_user_id WHERE id = p_id RETURNING row_version INTO v_version;
    UPDATE purchase_lines SET po_qty = 0 WHERE purchase_id = p_id AND po_item_id IS NOT NULL;
    FOR v_i IN 1 .. COALESCE(array_length(v_ids, 1), 0) LOOP
      SELECT pl.id, pl.item_id, pl.unit_id, pl.qty, pl.line_total, pl.shipping_share, pl.po_item_id,
             pi.po_id, it.name AS item_name, it.kind
        INTO l
      FROM purchase_lines pl
      JOIN items it ON it.id = pl.item_id
      LEFT JOIN purchase_order_items pi ON pi.id = pl.po_item_id
      WHERE pl.id = v_ids[v_i];
      v_po_qty := 0;
      IF l.po_item_id IS NOT NULL THEN
        SELECT c.open_qty INTO v_open FROM fn_po_line_coverage(l.po_id) c WHERE c.line_id = l.po_item_id;
        v_po_qty := LEAST(v_orig[v_i], COALESCE(v_open, 0));
        UPDATE purchase_lines SET po_qty = v_po_qty WHERE id = l.id;
      END IF;
      v_stock := l.qty - v_po_qty;
      IF v_stock > 0 THEN
        IF l.kind <> 'goods' THEN
          RAISE EXCEPTION 'Jumlah % melebihi kebutuhan PO dan jasa tidak bisa masuk stok. Kurangi jumlahnya.', l.item_name
            USING ERRCODE = 'P0014', COLUMN = format('lines[%s].qty', v_i - 1);
        END IF;
        PERFORM fn_stock_post(l.item_id, l.unit_id, 'purchase', v_stock,
          l.line_total + l.shipping_share - fn_purchase_line_po_cost(l.line_total, l.shipping_share, l.qty, v_po_qty),
          v_p.purchase_date, l.id, NULL, NULL, NULL, p_user_id);
      END IF;
    END LOOP;
    -- Unpriced links take nota prices.
    PERFORM 1 FROM vendor_products
    WHERE vendor_id = v_p.vendor_id AND item_id IN (SELECT item_id FROM purchase_lines WHERE purchase_id = p_id)
    ORDER BY item_id FOR UPDATE;
    UPDATE vendor_products vp
       SET cost_price = t.unit_price, last_quoted_at = v_p.purchase_date, updated_by = p_user_id
      FROM (SELECT DISTINCT ON (item_id) item_id, unit_price
            FROM purchase_lines WHERE purchase_id = p_id AND fn_item_sold_in_unit(item_id, unit_id)
            ORDER BY item_id, id) t
     WHERE vp.vendor_id = v_p.vendor_id AND vp.item_id = t.item_id AND vp.cost_price = 0;
  ELSIF p_to = 'cancelled' THEN
    -- Stock parts leave at cost.
    IF v_p.status = 'received' THEN
      FOR l IN
        SELECT pl.id, pl.item_id, pl.unit_id, it.name AS item_name, u.code AS unit_code, SUM(sm.qty) AS qty, SUM(sm.amount) AS amount
        FROM purchase_lines pl
        JOIN items it ON it.id = pl.item_id
        JOIN units u ON u.id = pl.unit_id
        JOIN stock_movements sm ON sm.purchase_line_id = pl.id AND sm.kind IN ('purchase', 'purchase_return')
        WHERE pl.purchase_id = p_id
        GROUP BY pl.id, it.name, u.code
        HAVING SUM(sm.qty) > 0
        ORDER BY pl.id
      LOOP
        SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(amount), 0) INTO v_have, v_value
        FROM stock_movements WHERE item_id = l.item_id AND unit_id = l.unit_id;
        IF v_have < l.qty THEN
          RAISE EXCEPTION 'Stok % tinggal % %, kurang dari % % yang masuk dari pembelian ini. Kembalikan atau sesuaikan dulu stoknya.',
            l.item_name, fn_qty_text(v_have), l.unit_code, fn_qty_text(l.qty), l.unit_code
            USING ERRCODE = 'P0013';
        END IF;
        PERFORM fn_stock_post(l.item_id, l.unit_id, 'purchase_cancel', -l.qty,
          -- No rest is worth nothing.
          -CASE WHEN v_have = l.qty THEN v_value WHEN l.amount < v_value THEN l.amount END, NULL, l.id, NULL, NULL, NULL, p_user_id);
      END LOOP;
    END IF;
    UPDATE purchases SET status = 'cancelled', cancel_reason = v_reason, updated_by = p_user_id
    WHERE id = p_id RETURNING row_version INTO v_version;
  ELSE
    UPDATE purchases SET status = p_to, updated_by = p_user_id
    WHERE id = p_id RETURNING row_version INTO v_version;
  END IF;

  -- The trigger bumps row_version.
  INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
  VALUES (p_id, v_p.status, p_to, CASE p_to WHEN 'received' THEN 'Barang diterima' WHEN 'cancelled' THEN v_reason END, p_user_id);
  RETURN v_version;
END;
$function$
