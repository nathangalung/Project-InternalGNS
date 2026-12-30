-- +goose Up
-- Rules the user testing round found missing.

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_ppn_check(p_purchase_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_ppn NUMERIC;
  v_max NUMERIC;
BEGIN
  -- A whole rupiah above 12% is a typo.
  SELECT p.ppn_amount, CEIL((p.shipping_cost + COALESCE((SELECT SUM(line_total) FROM purchase_lines
                             WHERE purchase_id = p.id), 0)) * 0.12)
    INTO v_ppn, v_max
  FROM purchases p WHERE p.id = p_purchase_id;
  IF v_ppn > v_max THEN
    RAISE EXCEPTION 'PPN paling banyak 12%% dari nilai pembelian, yaitu %. Cek lagi angkanya.', fn_rupiah_text(v_max)
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
  END IF;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_cash_delete(p_entry_id bigint, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_row    cash_entries;
  v_status TEXT;
BEGIN
  SELECT * INTO v_row FROM cash_entries WHERE id = p_entry_id;
  -- Document before entry, as payments do.
  SELECT status INTO v_status FROM invoices WHERE id = v_row.invoice_id FOR UPDATE;
  PERFORM 1 FROM purchases WHERE id = v_row.purchase_id FOR UPDATE;
  DELETE FROM cash_entries WHERE id = p_entry_id RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Catatan kas tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  -- A refund needs the payment behind it.
  IF (SELECT paid < 0 FROM fn_purchase_balance(v_row.purchase_id)) THEN
    RAISE EXCEPTION 'Vendor sudah mengembalikan uang dari pembayaran ini. Hapus catatan uang kembalinya dulu.'
      USING ERRCODE = 'P0013';
  END IF;
  INSERT INTO cash_entry_history (entry_id, action, before, changed_by)
  VALUES (v_row.id, 'delete', fn_cash_values(v_row), p_user_id);

  IF v_row.invoice_id IS NOT NULL THEN
    UPDATE invoices
    SET status = CASE status WHEN 'paid' THEN 'sent' ELSE status END,
        paid_at = NULL, payment_proof_key = NULL, updated_by = p_user_id
    WHERE id = v_row.invoice_id;
    IF v_status = 'paid' THEN
      INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, changed_by)
      VALUES (v_row.invoice_id, 'paid', 'sent', 'Pembayaran ' || fn_rupiah_text(v_row.amount) || ' dihapus', p_user_id);
    END IF;
  END IF;
  UPDATE purchases SET updated_by = p_user_id WHERE id = v_row.purchase_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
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
            FROM purchase_lines WHERE purchase_id = p_id ORDER BY item_id, id) t
     WHERE vp.vendor_id = v_p.vendor_id AND vp.item_id = t.item_id AND vp.cost_price = 0;
  ELSIF p_to = 'cancelled' THEN
    -- Stock parts leave at cost.
    IF v_p.status = 'received' THEN
      FOR l IN
        SELECT pl.id, pl.item_id, pl.unit_id, it.name AS item_name, u.code AS unit_code, SUM(sm.qty) AS qty, SUM(sm.amount) AS amount
        FROM purchase_lines pl
        JOIN items it ON it.id = pl.item_id
        JOIN units u ON u.id = pl.unit_id
        JOIN stock_movements sm ON sm.purchase_line_id = pl.id AND sm.kind = 'purchase'
        WHERE pl.purchase_id = p_id
        GROUP BY pl.id, it.name, u.code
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
$function$;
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
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND is_active) THEN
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
  FROM (SELECT DISTINCT item_id FROM purchase_lines WHERE purchase_id = v_id ORDER BY item_id) l;
  PERFORM fn_purchase_spread_shipping(v_id);
  PERFORM fn_purchase_ppn_check(v_id);
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_set_tax(p_purchase_id bigint, p_if_match integer, p_ppn numeric, p_faktur_no text, p_faktur_date date, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_version INT;
  v_status  TEXT;
  v_no      TEXT := NULLIF(BTRIM(p_faktur_no), '');
BEGIN
  SELECT row_version, status INTO v_version, v_status FROM purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF v_status = 'cancelled' THEN
    RAISE EXCEPTION 'Pembelian yang dibatalkan tidak punya faktur pajak.'
      USING ERRCODE = 'P0013';
  END IF;
  IF COALESCE(p_ppn, 0) < 0 THEN
    RAISE EXCEPTION 'PPN tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
  END IF;
  IF (v_no IS NULL) <> (p_faktur_date IS NULL) THEN
    RAISE EXCEPTION 'Isi nomor dan tanggal faktur pajak, atau kosongkan keduanya.'
      USING ERRCODE = 'P0014', COLUMN = 'fakturNo';
  END IF;
  IF p_faktur_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal faktur pajak tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'fakturDate';
  END IF;
  IF p_faktur_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal faktur pajak terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'fakturDate';
  END IF;
  IF v_no IS NOT NULL AND COALESCE(p_ppn, 0) = 0 THEN
    RAISE EXCEPTION 'Isi PPN sesuai faktur pajaknya.'
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
  END IF;
  UPDATE purchases SET ppn_amount = COALESCE(p_ppn, 0), faktur_no = v_no, faktur_date = p_faktur_date,
                       updated_by = p_user_id
  WHERE id = p_purchase_id;
  PERFORM fn_purchase_ppn_check(p_purchase_id);
END;
$function$;
-- +goose StatementEnd

-- +goose Down

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_cash_delete(p_entry_id bigint, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_row    cash_entries;
  v_status TEXT;
BEGIN
  SELECT * INTO v_row FROM cash_entries WHERE id = p_entry_id;
  -- Document before entry, as payments do.
  SELECT status INTO v_status FROM invoices WHERE id = v_row.invoice_id FOR UPDATE;
  PERFORM 1 FROM purchases WHERE id = v_row.purchase_id FOR UPDATE;
  DELETE FROM cash_entries WHERE id = p_entry_id RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Catatan kas tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  INSERT INTO cash_entry_history (entry_id, action, before, changed_by)
  VALUES (v_row.id, 'delete', fn_cash_values(v_row), p_user_id);

  IF v_row.invoice_id IS NOT NULL THEN
    UPDATE invoices
    SET status = CASE status WHEN 'paid' THEN 'sent' ELSE status END,
        paid_at = NULL, payment_proof_key = NULL, updated_by = p_user_id
    WHERE id = v_row.invoice_id;
    IF v_status = 'paid' THEN
      INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, changed_by)
      VALUES (v_row.invoice_id, 'paid', 'sent', 'Pembayaran ' || fn_rupiah_text(v_row.amount) || ' dihapus', p_user_id);
    END IF;
  END IF;
  UPDATE purchases SET updated_by = p_user_id WHERE id = v_row.purchase_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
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
            FROM purchase_lines WHERE purchase_id = p_id ORDER BY item_id, id) t
     WHERE vp.vendor_id = v_p.vendor_id AND vp.item_id = t.item_id AND vp.cost_price = 0;
  ELSIF p_to = 'cancelled' THEN
    -- Stock parts leave at cost.
    IF v_p.status = 'received' THEN
      FOR l IN
        SELECT pl.id, pl.item_id, pl.unit_id, it.name AS item_name, u.code AS unit_code, SUM(sm.qty) AS qty, SUM(sm.amount) AS amount
        FROM purchase_lines pl
        JOIN items it ON it.id = pl.item_id
        JOIN units u ON u.id = pl.unit_id
        JOIN stock_movements sm ON sm.purchase_line_id = pl.id AND sm.kind = 'purchase'
        WHERE pl.purchase_id = p_id
        GROUP BY pl.id, it.name, u.code
        ORDER BY pl.id
      LOOP
        SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(amount), 0) INTO v_have, v_value
        FROM stock_movements WHERE item_id = l.item_id AND unit_id = l.unit_id;
        IF v_have < l.qty THEN
          RAISE EXCEPTION 'Stok % tinggal % %, kurang dari % % yang masuk dari pembelian ini. Kembalikan dulu ke stok yang sudah diambil.',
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
$function$;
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
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND is_active) THEN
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
  FROM (SELECT DISTINCT item_id FROM purchase_lines WHERE purchase_id = v_id ORDER BY item_id) l;
  PERFORM fn_purchase_spread_shipping(v_id);
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_set_tax(p_purchase_id bigint, p_if_match integer, p_ppn numeric, p_faktur_no text, p_faktur_date date, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_version INT;
  v_status  TEXT;
  v_no      TEXT := NULLIF(BTRIM(p_faktur_no), '');
BEGIN
  SELECT row_version, status INTO v_version, v_status FROM purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF v_status = 'cancelled' THEN
    RAISE EXCEPTION 'Pembelian yang dibatalkan tidak punya faktur pajak.'
      USING ERRCODE = 'P0013';
  END IF;
  IF COALESCE(p_ppn, 0) < 0 THEN
    RAISE EXCEPTION 'PPN tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
  END IF;
  IF (v_no IS NULL) <> (p_faktur_date IS NULL) THEN
    RAISE EXCEPTION 'Isi nomor dan tanggal faktur pajak, atau kosongkan keduanya.'
      USING ERRCODE = 'P0014', COLUMN = 'fakturNo';
  END IF;
  IF p_faktur_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal faktur pajak tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'fakturDate';
  END IF;
  IF p_faktur_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal faktur pajak terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'fakturDate';
  END IF;
  IF v_no IS NOT NULL AND COALESCE(p_ppn, 0) = 0 THEN
    RAISE EXCEPTION 'Isi PPN sesuai faktur pajaknya.'
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
  END IF;
  UPDATE purchases SET ppn_amount = COALESCE(p_ppn, 0), faktur_no = v_no, faktur_date = p_faktur_date,
                       updated_by = p_user_id
  WHERE id = p_purchase_id;
END;
$function$;
-- +goose StatementEnd

DROP FUNCTION fn_purchase_ppn_check(bigint);
