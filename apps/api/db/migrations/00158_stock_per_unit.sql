-- +goose Up
-- Stock follows its product's unit.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_item_for_unit(p_item_id bigint, p_unit_id smallint, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_item    items%ROWTYPE;
  v_sibling BIGINT;
BEGIN
  SELECT * INTO v_item FROM items WHERE id = p_item_id;
  IF NOT FOUND OR p_unit_id IS NULL OR NOT v_item.is_active THEN
    RETURN p_item_id;
  END IF;
  v_sibling := fn_item_unit_sibling(p_item_id, p_unit_id);
  IF v_item.default_unit_id IS NOT NULL AND v_sibling IS NOT NULL THEN
    RETURN v_sibling;
  END IF;

  -- One maker at a time.
  PERFORM pg_advisory_xact_lock(hashtext('fn_item_for_unit'));
  SELECT * INTO v_item FROM items WHERE id = p_item_id;
  IF v_item.default_unit_id IS NULL THEN
    -- First unit offered wins.
    UPDATE items i SET default_unit_id = p_unit_id, updated_by = p_user_id
    WHERE i.id = p_item_id AND i.default_unit_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM quotation_items q
                      WHERE q.offered_item_id = i.id AND q.unit_id <> p_unit_id)
      AND NOT EXISTS (SELECT 1 FROM items s
                      WHERE s.is_active AND s.id <> i.id AND s.default_unit_id = p_unit_id
                        AND regexp_replace(LOWER(s.name), '\s', '', 'g') = regexp_replace(LOWER(i.name), '\s', '', 'g'));
    RETURN p_item_id;
  END IF;
  -- Recheck after waiting.
  v_sibling := fn_item_unit_sibling(p_item_id, p_unit_id);
  IF v_sibling IS NULL THEN
    INSERT INTO items (name, default_unit_id, description, kind, created_by, updated_by)
    VALUES (v_item.name, p_unit_id, v_item.description, v_item.kind, p_user_id, p_user_id)
    RETURNING id INTO v_sibling;
  END IF;
  RETURN v_sibling;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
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
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_save(p_id bigint, p_if_match integer, p_user_id bigint, p_vendor_id bigint, p_date date, p_receipt_no text, p_shipping_cost numeric, p_notes text, p_lines jsonb, p_expected_date date, p_ppn_amount numeric DEFAULT 0)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id      BIGINT := p_id;
  v_status  TEXT;
  v_version INT;
  v_vendor  BIGINT;
  v_ppn     NUMERIC;
  v_faktur  TEXT;
  v_kept    BIGINT[];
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
  r         RECORD;
BEGIN
  IF v_id IS NOT NULL THEN
    SELECT status, row_version, vendor_id, ppn_amount, faktur_no INTO v_status, v_version, v_vendor, v_ppn, v_faktur
    FROM purchases WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
        USING ERRCODE = 'P0011';
    END IF;
    IF v_version <> p_if_match THEN
      RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
        USING ERRCODE = 'P0010';
    END IF;
    IF v_status NOT IN ('ordered', 'shipped') THEN
      RAISE EXCEPTION 'Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah.'
        USING ERRCODE = 'P0013';
    END IF;
    -- Filed tax and paid money stay.
    IF v_faktur IS NOT NULL AND (p_vendor_id IS DISTINCT FROM v_vendor OR COALESCE(p_ppn_amount, 0) <> v_ppn) THEN
      RAISE EXCEPTION 'Pembelian ini sudah punya faktur pajak. Minta Kepala Keuangan mengosongkan fakturnya dulu.'
        USING ERRCODE = 'P0014',
              COLUMN = CASE WHEN p_vendor_id IS DISTINCT FROM v_vendor THEN 'vendorId' ELSE 'ppnAmount' END;
    END IF;
    IF p_vendor_id IS DISTINCT FROM v_vendor AND EXISTS (SELECT 1 FROM cash_entries WHERE purchase_id = v_id) THEN
      RAISE EXCEPTION 'Pembelian ini sudah dibayar ke vendor sebelumnya. Vendornya tidak bisa diganti.'
        USING ERRCODE = 'P0014', COLUMN = 'vendorId';
    END IF;
  END IF;
  IF v_receipt IS NOT NULL AND EXISTS (
       SELECT 1 FROM purchases
       WHERE vendor_id = p_vendor_id AND lower(receipt_no) = lower(v_receipt)
         AND status <> 'cancelled' AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'Nomor nota ini sudah dicatat untuk vendor yang sama.'
      USING ERRCODE = 'P0014', COLUMN = 'receiptNo';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND (is_active OR id = v_vendor)) THEN
    RAISE EXCEPTION 'Vendor tidak ditemukan atau sudah nonaktif. Pilih vendor lain.'
      USING ERRCODE = 'P0014', COLUMN = 'vendorId';
  END IF;
  IF p_date IS NULL OR p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal pembelian tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal pembelian terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_expected_date < p_date THEN
    RAISE EXCEPTION 'Perkiraan tiba tidak boleh sebelum tanggal pembelian.'
      USING ERRCODE = 'P0014', COLUMN = 'expectedDate';
  END IF;
  IF COALESCE(p_shipping_cost, 0) < 0 THEN
    RAISE EXCEPTION 'Ongkir tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'shippingCost';
  END IF;
  IF COALESCE(p_ppn_amount, 0) < 0 THEN
    RAISE EXCEPTION 'PPN tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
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
  PERFORM 1 FROM purchase_orders
  WHERE id IN (SELECT pi.po_id FROM purchase_order_items pi
               WHERE pi.id IN (SELECT NULLIF(e->>'poItemId', '')::BIGINT FROM jsonb_array_elements(p_lines) e))
  ORDER BY id FOR SHARE;

  -- Stock follows its unit's product.
  FOR v_i IN 0 .. v_n - 1 LOOP
    v_line := p_lines->v_i;
    v_item := NULLIF(v_line->>'itemId', '')::BIGINT;
    v_unit := NULLIF(v_line->>'unitId', '')::SMALLINT;
    IF NULLIF(v_line->>'poItemId', '') IS NULL AND EXISTS (
      SELECT 1 FROM items i, units u WHERE i.id = v_item AND i.is_active AND u.id = v_unit AND u.is_active
    ) THEN
      p_lines := jsonb_set(p_lines, ARRAY[v_i::TEXT, 'itemId'], to_jsonb(fn_item_for_unit(v_item, v_unit, p_user_id)));
    END IF;
  END LOOP;

  IF v_id IS NULL THEN
    INSERT INTO purchases (purchase_no, vendor_id, purchase_date, receipt_no, shipping_cost, ppn_amount, notes, expected_date, created_by, updated_by)
    VALUES (fn_next_doc_no('PB'), p_vendor_id, p_date, v_receipt, COALESCE(p_shipping_cost, 0),
            COALESCE(p_ppn_amount, 0), NULLIF(BTRIM(p_notes), ''), p_expected_date, p_user_id, p_user_id)
    RETURNING id INTO v_id;
    INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
    VALUES (v_id, NULL, 'ordered', 'Pembelian dibuat', p_user_id);
  ELSE
    UPDATE purchases
       SET vendor_id = p_vendor_id, purchase_date = p_date, receipt_no = v_receipt,
           shipping_cost = COALESCE(p_shipping_cost, 0), ppn_amount = COALESCE(p_ppn_amount, 0), notes = NULLIF(BTRIM(p_notes), ''),
           expected_date = p_expected_date, updated_by = p_user_id
     WHERE id = v_id;
    -- Products already named stay valid.
    WITH d AS (DELETE FROM purchase_lines WHERE purchase_id = v_id RETURNING item_id)
    SELECT array_agg(item_id) INTO v_kept FROM d;
  END IF;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_line := p_lines->v_i;
    v_item := NULLIF(v_line->>'itemId', '')::BIGINT;
    v_unit := NULLIF(v_line->>'unitId', '')::SMALLINT;
    v_qty := NULLIF(v_line->>'qty', '')::NUMERIC;
    v_price := NULLIF(v_line->>'unitPrice', '')::NUMERIC;
    v_po_item := NULLIF(v_line->>'poItemId', '')::BIGINT;
    -- The PO line checks its own product.
    SELECT kind INTO v_kind FROM items
    WHERE id = v_item AND (is_active OR v_po_item IS NOT NULL OR v_item = ANY(v_kept));
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produk tidak ditemukan atau sudah nonaktif.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].itemId', v_i);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM units WHERE id = v_unit) THEN
      RAISE EXCEPTION 'Satuan tidak ditemukan. Pilih satuan lain.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitId', v_i);
    END IF;
    -- A PO line keeps its unit.
    IF v_po_item IS NULL THEN
      PERFORM fn_refuse_retired_unit(v_unit, NULL, format('lines[%s].unitId', v_i));
    END IF;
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
        RAISE EXCEPTION 'PO ini sudah dibatalkan atau barisnya sudah dihapus. Pilih Stok atau baris PO lain.'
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
    INSERT INTO purchase_lines (purchase_id, item_id, unit_id, qty, unit_price, po_item_id, po_qty)
    VALUES (v_id, v_item, v_unit, v_qty, v_price, v_po_item, CASE WHEN v_po_item IS NOT NULL THEN v_qty END);
  END LOOP;

  -- Link only, receive prices.
  PERFORM fn_link_vendor_item(p_vendor_id, l.item_id, 0, p_user_id)
  FROM (SELECT DISTINCT item_id FROM purchase_lines WHERE purchase_id = v_id ORDER BY item_id) l
  WHERE EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND is_active);
  PERFORM fn_purchase_spread_shipping(v_id);
  PERFORM fn_purchase_ppn_check(v_id);
  RETURN v_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_save(p_id bigint, p_if_match integer, p_user_id bigint, p_vendor_id bigint, p_date date, p_receipt_no text, p_shipping_cost numeric, p_notes text, p_lines jsonb, p_expected_date date, p_ppn_amount numeric DEFAULT 0)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id      BIGINT := p_id;
  v_status  TEXT;
  v_version INT;
  v_vendor  BIGINT;
  v_ppn     NUMERIC;
  v_faktur  TEXT;
  v_kept    BIGINT[];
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
  r         RECORD;
BEGIN
  IF v_id IS NOT NULL THEN
    SELECT status, row_version, vendor_id, ppn_amount, faktur_no INTO v_status, v_version, v_vendor, v_ppn, v_faktur
    FROM purchases WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
        USING ERRCODE = 'P0011';
    END IF;
    IF v_version <> p_if_match THEN
      RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
        USING ERRCODE = 'P0010';
    END IF;
    IF v_status NOT IN ('ordered', 'shipped') THEN
      RAISE EXCEPTION 'Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah.'
        USING ERRCODE = 'P0013';
    END IF;
    -- Filed tax and paid money stay.
    IF v_faktur IS NOT NULL AND (p_vendor_id IS DISTINCT FROM v_vendor OR COALESCE(p_ppn_amount, 0) <> v_ppn) THEN
      RAISE EXCEPTION 'Pembelian ini sudah punya faktur pajak. Minta Kepala Keuangan mengosongkan fakturnya dulu.'
        USING ERRCODE = 'P0014',
              COLUMN = CASE WHEN p_vendor_id IS DISTINCT FROM v_vendor THEN 'vendorId' ELSE 'ppnAmount' END;
    END IF;
    IF p_vendor_id IS DISTINCT FROM v_vendor AND EXISTS (SELECT 1 FROM cash_entries WHERE purchase_id = v_id) THEN
      RAISE EXCEPTION 'Pembelian ini sudah dibayar ke vendor sebelumnya. Vendornya tidak bisa diganti.'
        USING ERRCODE = 'P0014', COLUMN = 'vendorId';
    END IF;
  END IF;
  IF v_receipt IS NOT NULL AND EXISTS (
       SELECT 1 FROM purchases
       WHERE vendor_id = p_vendor_id AND lower(receipt_no) = lower(v_receipt)
         AND status <> 'cancelled' AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'Nomor nota ini sudah dicatat untuk vendor yang sama.'
      USING ERRCODE = 'P0014', COLUMN = 'receiptNo';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND (is_active OR id = v_vendor)) THEN
    RAISE EXCEPTION 'Vendor tidak ditemukan atau sudah nonaktif. Pilih vendor lain.'
      USING ERRCODE = 'P0014', COLUMN = 'vendorId';
  END IF;
  IF p_date IS NULL OR p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal pembelian tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal pembelian terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_expected_date < p_date THEN
    RAISE EXCEPTION 'Perkiraan tiba tidak boleh sebelum tanggal pembelian.'
      USING ERRCODE = 'P0014', COLUMN = 'expectedDate';
  END IF;
  IF COALESCE(p_shipping_cost, 0) < 0 THEN
    RAISE EXCEPTION 'Ongkir tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'shippingCost';
  END IF;
  IF COALESCE(p_ppn_amount, 0) < 0 THEN
    RAISE EXCEPTION 'PPN tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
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
  PERFORM 1 FROM purchase_orders
  WHERE id IN (SELECT pi.po_id FROM purchase_order_items pi
               WHERE pi.id IN (SELECT NULLIF(e->>'poItemId', '')::BIGINT FROM jsonb_array_elements(p_lines) e))
  ORDER BY id FOR SHARE;

  IF v_id IS NULL THEN
    INSERT INTO purchases (purchase_no, vendor_id, purchase_date, receipt_no, shipping_cost, ppn_amount, notes, expected_date, created_by, updated_by)
    VALUES (fn_next_doc_no('PB'), p_vendor_id, p_date, v_receipt, COALESCE(p_shipping_cost, 0),
            COALESCE(p_ppn_amount, 0), NULLIF(BTRIM(p_notes), ''), p_expected_date, p_user_id, p_user_id)
    RETURNING id INTO v_id;
    INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
    VALUES (v_id, NULL, 'ordered', 'Pembelian dibuat', p_user_id);
  ELSE
    UPDATE purchases
       SET vendor_id = p_vendor_id, purchase_date = p_date, receipt_no = v_receipt,
           shipping_cost = COALESCE(p_shipping_cost, 0), ppn_amount = COALESCE(p_ppn_amount, 0), notes = NULLIF(BTRIM(p_notes), ''),
           expected_date = p_expected_date, updated_by = p_user_id
     WHERE id = v_id;
    -- Products already named stay valid.
    WITH d AS (DELETE FROM purchase_lines WHERE purchase_id = v_id RETURNING item_id)
    SELECT array_agg(item_id) INTO v_kept FROM d;
  END IF;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_line := p_lines->v_i;
    v_item := NULLIF(v_line->>'itemId', '')::BIGINT;
    v_unit := NULLIF(v_line->>'unitId', '')::SMALLINT;
    v_qty := NULLIF(v_line->>'qty', '')::NUMERIC;
    v_price := NULLIF(v_line->>'unitPrice', '')::NUMERIC;
    v_po_item := NULLIF(v_line->>'poItemId', '')::BIGINT;
    -- The PO line checks its own product.
    SELECT kind INTO v_kind FROM items
    WHERE id = v_item AND (is_active OR v_po_item IS NOT NULL OR v_item = ANY(v_kept));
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
        RAISE EXCEPTION 'PO ini sudah dibatalkan atau barisnya sudah dihapus. Pilih Stok atau baris PO lain.'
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
    INSERT INTO purchase_lines (purchase_id, item_id, unit_id, qty, unit_price, po_item_id, po_qty)
    VALUES (v_id, v_item, v_unit, v_qty, v_price, v_po_item, CASE WHEN v_po_item IS NOT NULL THEN v_qty END);
  END LOOP;

  -- Link only, receive prices.
  PERFORM fn_link_vendor_item(p_vendor_id, l.item_id, 0, p_user_id)
  FROM (SELECT DISTINCT item_id FROM purchase_lines WHERE purchase_id = v_id ORDER BY item_id) l
  WHERE EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND is_active);
  PERFORM fn_purchase_spread_shipping(v_id);
  PERFORM fn_purchase_ppn_check(v_id);
  RETURN v_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_stock_opening(p_item bigint, p_unit smallint, p_qty numeric, p_unit_cost numeric, p_date date, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_name TEXT;
  v_unit TEXT;
BEGIN
  PERFORM fn_stock_lock(ARRAY[p_item]);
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
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_item_for_unit(p_item_id bigint, p_unit_id smallint, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_item    items%ROWTYPE;
  v_sibling BIGINT;
BEGIN
  SELECT * INTO v_item FROM items WHERE id = p_item_id;
  IF NOT FOUND OR p_unit_id IS NULL OR NOT v_item.is_active THEN
    RETURN p_item_id;
  END IF;
  v_sibling := fn_item_unit_sibling(p_item_id, p_unit_id);
  IF v_item.default_unit_id IS NOT NULL AND v_sibling IS NOT NULL THEN
    RETURN v_sibling;
  END IF;

  -- One maker at a time.
  PERFORM pg_advisory_xact_lock(hashtext('fn_item_for_unit'));
  IF v_item.default_unit_id IS NULL THEN
    -- First unit offered wins.
    UPDATE items i SET default_unit_id = p_unit_id, updated_by = p_user_id
    WHERE i.id = p_item_id AND i.default_unit_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM quotation_items q
                      WHERE q.offered_item_id = i.id AND q.unit_id <> p_unit_id)
      AND NOT EXISTS (SELECT 1 FROM items s
                      WHERE s.is_active AND s.id <> i.id AND s.default_unit_id = p_unit_id
                        AND regexp_replace(LOWER(s.name), '\s', '', 'g') = regexp_replace(LOWER(i.name), '\s', '', 'g'));
    RETURN p_item_id;
  END IF;
  -- Recheck after waiting.
  v_sibling := fn_item_unit_sibling(p_item_id, p_unit_id);
  IF v_sibling IS NULL THEN
    INSERT INTO items (name, default_unit_id, description, kind, created_by, updated_by)
    VALUES (v_item.name, p_unit_id, v_item.description, v_item.kind, p_user_id, p_user_id)
    RETURNING id INTO v_sibling;
  END IF;
  RETURN v_sibling;
END;
$function$
;
-- +goose StatementEnd
