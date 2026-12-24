-- Canonical current body of fn_purchase_save (deployed by migration 00144).
CREATE OR REPLACE FUNCTION public.fn_purchase_save(p_id bigint, p_if_match integer, p_user_id bigint, p_vendor_id bigint, p_date date, p_receipt_no text, p_shipping_cost numeric, p_notes text, p_lines jsonb, p_receive boolean)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id      BIGINT := p_id;
  v_status  TEXT;
  v_version INT;
  v_receipt TEXT := NULLIF(BTRIM(p_receipt_no), '');
  v_n       INT := CASE jsonb_typeof(p_lines) WHEN 'array' THEN jsonb_array_length(p_lines) ELSE 0 END;
  v_line    JSONB;
  v_i       INT;
  v_item    BIGINT;
  v_unit    SMALLINT;
  v_qty     NUMERIC;
  v_price   NUMERIC;
  v_po_item BIGINT;
  v_kind    TEXT;
  v_moved   JSONB := '{}';
  v_keep    NUMERIC;
  v_po_qty  NUMERIC;
  r         RECORD;
BEGIN
  IF v_id IS NOT NULL THEN
    SELECT status, row_version INTO v_status, v_version FROM purchases WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
        USING ERRCODE = 'P0011';
    END IF;
    IF v_version <> p_if_match THEN
      RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
        USING ERRCODE = 'P0010';
    END IF;
    IF v_status <> 'ordered' THEN
      RAISE EXCEPTION 'Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah.'
        USING ERRCODE = 'P0013';
    END IF;
  END IF;
  IF v_receipt IS NOT NULL AND EXISTS (
       SELECT 1 FROM purchases
       WHERE vendor_id = p_vendor_id AND lower(receipt_no) = lower(v_receipt)
         AND status <> 'cancelled' AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'Nomor nota ini sudah dicatat untuk vendor yang sama.'
      USING ERRCODE = 'P0014', COLUMN = 'receiptNo';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND is_active) THEN
    RAISE EXCEPTION 'Vendor tidak ditemukan atau sudah nonaktif. Pilih vendor lain.'
      USING ERRCODE = 'P0014', COLUMN = 'vendorId';
  END IF;
  IF p_date IS NULL OR p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal pembelian tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF COALESCE(p_shipping_cost, 0) < 0 THEN
    RAISE EXCEPTION 'Ongkir tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'shippingCost';
  END IF;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Isi minimal satu baris pembelian.'
      USING ERRCODE = 'P0014', COLUMN = 'lines';
  END IF;
  IF v_n > 200 THEN
    RAISE EXCEPTION 'Satu pembelian paling banyak 200 baris.'
      USING ERRCODE = 'P0014', COLUMN = 'lines';
  END IF;

  -- POs before lines, id order.
  IF p_receive THEN
    PERFORM 1 FROM purchase_orders
    WHERE id IN (SELECT pi.po_id FROM purchase_order_items pi
                 WHERE pi.id IN (SELECT NULLIF(e->>'poItemId', '')::BIGINT FROM jsonb_array_elements(p_lines) e))
    ORDER BY id FOR UPDATE;
    -- Items lock before vendor links.
    PERFORM fn_stock_lock(ARRAY(SELECT NULLIF(e->>'itemId', '')::BIGINT FROM jsonb_array_elements(p_lines) e));
  ELSE
    PERFORM 1 FROM purchase_orders
    WHERE id IN (SELECT pi.po_id FROM purchase_order_items pi
                 WHERE pi.id IN (SELECT NULLIF(e->>'poItemId', '')::BIGINT FROM jsonb_array_elements(p_lines) e))
    ORDER BY id FOR SHARE;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO purchases (purchase_no, vendor_id, purchase_date, receipt_no, shipping_cost, notes, created_by, updated_by)
    VALUES (fn_next_doc_no('PB'), p_vendor_id, p_date, v_receipt, COALESCE(p_shipping_cost, 0),
            NULLIF(BTRIM(p_notes), ''), p_user_id, p_user_id)
    RETURNING id INTO v_id;
    INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
    VALUES (v_id, NULL, 'ordered', 'Pembelian dibuat', p_user_id);
  ELSE
    UPDATE purchases
       SET vendor_id = p_vendor_id, purchase_date = p_date, receipt_no = v_receipt,
           shipping_cost = COALESCE(p_shipping_cost, 0), notes = NULLIF(BTRIM(p_notes), ''),
           updated_by = p_user_id
     WHERE id = v_id;
    -- Keep parts moved to stock.
    SELECT COALESCE(jsonb_object_agg(po_item_id, moved), '{}') INTO v_moved
    FROM (SELECT po_item_id, SUM(qty - po_qty) AS moved FROM purchase_lines
          WHERE purchase_id = v_id AND po_item_id IS NOT NULL GROUP BY po_item_id) m;
    DELETE FROM purchase_lines WHERE purchase_id = v_id;
  END IF;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_line := p_lines->v_i;
    v_item := NULLIF(v_line->>'itemId', '')::BIGINT;
    v_unit := NULLIF(v_line->>'unitId', '')::SMALLINT;
    v_qty := NULLIF(v_line->>'qty', '')::NUMERIC;
    v_price := NULLIF(v_line->>'unitPrice', '')::NUMERIC;
    v_po_item := NULLIF(v_line->>'poItemId', '')::BIGINT;
    SELECT kind INTO v_kind FROM items WHERE id = v_item AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produk tidak ditemukan atau sudah nonaktif.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].itemId', v_i);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM units WHERE id = v_unit) THEN
      RAISE EXCEPTION 'Satuan tidak ditemukan. Pilih satuan lain.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitId', v_i);
    END IF;
    PERFORM fn_refuse_retired_unit(v_unit, NULL, format('lines[%s].unitId', v_i));
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Jumlah harus lebih dari 0.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].qty', v_i);
    END IF;
    IF v_price IS NULL OR v_price < 0 THEN
      RAISE EXCEPTION 'Harga satuan tidak boleh negatif.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitPrice', v_i);
    END IF;
    IF v_po_item IS NULL THEN
      IF v_kind <> 'goods' THEN
        RAISE EXCEPTION 'Jasa dan Pengiriman tidak bisa masuk stok. Pilih baris PO-nya.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
    ELSE
      SELECT pi.item_type, pi.offered_item_id, pi.unit_id, u.code AS unit_code, po.status,
             EXISTS (SELECT 1 FROM fn_po_billed_lines(pi.po_id) b WHERE b.line_id = pi.id) AS billed
        INTO r
      FROM purchase_order_items pi
      JOIN purchase_orders po ON po.id = pi.po_id
      LEFT JOIN units u ON u.id = pi.unit_id
      WHERE pi.id = v_po_item;
      IF NOT FOUND OR r.item_type <> 'product' OR r.status = 'CANCELLED' THEN
        RAISE EXCEPTION 'Baris PO tidak ditemukan atau PO-nya sudah dibatalkan.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF r.unit_id IS NULL OR r.offered_item_id IS NULL THEN
        RAISE EXCEPTION 'Baris PO ini belum punya produk atau satuan. Lengkapi lewat Ubah PO.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF r.offered_item_id <> v_item OR r.unit_id <> v_unit THEN
        RAISE EXCEPTION 'Produk dan satuan harus sama dengan baris PO (%).', r.unit_code
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF NOT r.billed THEN
        RAISE EXCEPTION 'Baris ini ditagih lewat PO jasanya sendiri. Catat pembeliannya di PO itu.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
    END IF;
    v_po_qty := NULL;
    IF v_po_item IS NOT NULL THEN
      v_keep := COALESCE((v_moved->>v_po_item::TEXT)::NUMERIC, 0);
      v_po_qty := GREATEST(v_qty - v_keep, 0);
      v_moved := v_moved || jsonb_build_object(v_po_item::TEXT, v_keep - (v_qty - v_po_qty));
    END IF;
    INSERT INTO purchase_lines (purchase_id, item_id, unit_id, qty, unit_price, po_item_id, po_qty)
    VALUES (v_id, v_item, v_unit, v_qty, v_price, v_po_item, v_po_qty);
  END LOOP;

  -- Link only, receive prices.
  PERFORM fn_link_vendor_item(p_vendor_id, l.item_id, 0, p_user_id)
  FROM (SELECT DISTINCT item_id FROM purchase_lines WHERE purchase_id = v_id ORDER BY item_id) l;
  PERFORM fn_purchase_spread_shipping(v_id);

  IF p_receive THEN
    SELECT row_version INTO v_version FROM purchases WHERE id = v_id;
    PERFORM fn_change_purchase_status(v_id, v_version, 'received', p_user_id, NULL);
  END IF;
  RETURN v_id;
END;
$function$
