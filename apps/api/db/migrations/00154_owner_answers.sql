-- +goose Up
-- Old bills, delivered cancels, small roundings.
ALTER TABLE invoices
  ALTER COLUMN quotation_id DROP NOT NULL,
  ADD COLUMN rounding NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (ABS(rounding) < 1000),
  -- Only an old bill has no quotation.
  ADD CONSTRAINT invoices_opening_shape CHECK (quotation_id IS NOT NULL OR (po_id IS NULL AND NOT ppn_enabled));

ALTER TABLE purchase_orders
  ADD COLUMN cancel_doc_key     TEXT,
  ADD COLUMN cancel_refund_note TEXT CHECK (BTRIM(cancel_refund_note) <> '');

-- Client refunds are out entries.
ALTER TABLE cash_entries DROP CONSTRAINT cash_entries_invoice_in;
ALTER TABLE cash_entries
  ADD CONSTRAINT cash_entries_invoice_in CHECK (invoice_id IS NULL OR direction = 'in' OR pph_amount = 0);

CREATE TABLE purchase_returns (
  id               BIGSERIAL PRIMARY KEY,
  purchase_line_id BIGINT        NOT NULL REFERENCES purchase_lines(id) ON DELETE RESTRICT,
  qty              NUMERIC(12,2) NOT NULL CHECK (qty > 0),
  refund_amount    NUMERIC(15,2) NOT NULL CHECK (refund_amount >= 0 AND refund_amount <> 'NaN'),
  created_by       BIGINT        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_purchase_returns_line ON purchase_returns (purchase_line_id);

ALTER TABLE stock_movements
  DROP CONSTRAINT stock_movements_kind_check,
  DROP CONSTRAINT stock_movements_sign,
  DROP CONSTRAINT stock_movements_source;
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_kind_check CHECK (kind IN ('opening', 'purchase', 'purchase_cancel', 'purchase_return', 'take', 'return', 'adjust')),
  ADD CONSTRAINT stock_movements_sign CHECK (CASE
    WHEN kind IN ('take', 'purchase_cancel', 'purchase_return') THEN qty < 0 AND amount <= 0
    WHEN kind = 'adjust' THEN (qty > 0 AND amount >= 0) OR (qty < 0 AND amount <= 0)
    ELSE qty > 0 AND amount >= 0 END),
  ADD CONSTRAINT stock_movements_source CHECK (
    (kind IN ('purchase', 'purchase_cancel', 'purchase_return')) = (purchase_line_id IS NOT NULL)
    AND (kind IN ('take', 'return')) = (po_id IS NOT NULL)
    AND (po_item_id IS NULL OR kind IN ('take', 'return'))
    AND (kind <> 'adjust' OR NULLIF(BTRIM(reason), '') IS NOT NULL));

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_settled(p_invoice_id bigint)
 RETURNS numeric
 LANGUAGE sql
 STABLE
AS $function$
  -- Withheld PPh settles too.
  SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount + pph_amount ELSE -amount END), 0)
  FROM cash_entries WHERE invoice_id = p_invoice_id;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_held(p_invoice_id bigint)
 RETURNS numeric
 LANGUAGE sql
 STABLE
AS $function$
  -- Client money only, PPh went to DJP.
  SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0)
  FROM cash_entries WHERE invoice_id = p_invoice_id;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_balance(p_purchase_id bigint, OUT total numeric, OUT paid numeric, OUT due numeric)
 RETURNS record
 LANGUAGE sql
 STABLE
AS $function$
  -- Negative due, the vendor owes us.
  SELECT t.total, c.paid, CASE WHEN t.status = 'cancelled' THEN 0 ELSE t.total END - c.paid
  FROM (SELECT p.status, p.shipping_cost + p.ppn_amount
               + COALESCE((SELECT SUM(line_total) FROM purchase_lines WHERE purchase_id = p.id), 0)
               - COALESCE((SELECT SUM(r.refund_amount) FROM purchase_returns r
                           JOIN purchase_lines rl ON rl.id = r.purchase_line_id
                           WHERE rl.purchase_id = p.id), 0) AS total
        FROM purchases p WHERE p.id = p_purchase_id) t,
       (SELECT COALESCE(SUM(CASE direction WHEN 'out' THEN amount ELSE -amount END), 0) AS paid
        FROM cash_entries WHERE purchase_id = p_purchase_id) c;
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
  IF fn_invoice_held(v_row.invoice_id) < 0 THEN
    RAISE EXCEPTION 'Uang dari pembayaran ini sudah dikembalikan ke klien. Hapus catatan uang kembalinya dulu.'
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
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_refund(p_invoice_id bigint, p_if_match integer, p_account_id bigint, p_date date, p_amount numeric, p_proof_key text, p_note text, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_inv  invoices;
  v_held NUMERIC;
  v_id   BIGINT;
  v_key  TEXT := NULLIF(BTRIM(p_proof_key), '');
BEGIN
  SELECT * INTO v_inv FROM invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_inv.row_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF v_inv.status <> 'cancelled' THEN
    RAISE EXCEPTION 'Uang kembali ke klien hanya dicatat untuk invoice yang dibatalkan.'
      USING ERRCODE = 'P0012';
  END IF;
  PERFORM fn_payment_check(p_date, p_amount);
  v_held := fn_invoice_held(p_invoice_id);
  IF p_amount > v_held THEN
    RAISE EXCEPTION 'Jumlah melebihi uang yang harus dikembalikan ke klien %.', fn_rupiah_text(v_held)
      USING ERRCODE = 'P0014', COLUMN = 'amount';
  END IF;
  IF v_key IS NOT NULL AND NOT starts_with(v_key, 'invoices/' || p_invoice_id || '/payment/') THEN
    RAISE EXCEPTION 'Berkas bukti pembayaran tidak dikenali. Unggah ulang berkasnya lalu simpan kembali.'
      USING ERRCODE = 'P0014';
  END IF;
  v_id := fn_cash_record(p_account_id, p_date, 'out', 'Pengembalian ke Klien', p_amount,
                         left(COALESCE(NULLIF(BTRIM(p_note), ''),
                              BTRIM('Pengembalian ' || v_inv.invoice_no || ' ' || COALESCE(v_inv.buyer_name, ''))), 500),
                         p_invoice_id, NULL, 0, NULL, v_key, p_user_id);
  UPDATE invoices SET updated_by = p_user_id WHERE id = p_invoice_id;
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_opening_invoice_create(p_client_id bigint, p_no text, p_date date, p_due date, p_total numeric, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_no    TEXT := regexp_replace(BTRIM(p_no), '\s+', ' ', 'g');
  v_parts TEXT[];
  v_used  TEXT;
  v_cc    company_client;
  v_id    BIGINT;
BEGIN
  SELECT * INTO v_cc FROM company_client WHERE id = p_client_id AND is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Klien tidak ditemukan atau sudah nonaktif. Pilih klien lain.'
      USING ERRCODE = 'P0014', COLUMN = 'clientId';
  END IF;
  -- Imported bills may carry two old numbers.
  SELECT invoice_no INTO v_used FROM invoices
  WHERE lower(invoice_no) = lower(v_no) OR lower(v_no) = ANY(string_to_array(lower(legacy_no), ', '))
  ORDER BY id LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Invoice ini sudah ada di sistem dengan nomor %.', v_used
      USING ERRCODE = 'P0014', COLUMN = 'invoiceNo';
  END IF;
  -- Later notes still need their number.
  v_parts := regexp_match(v_no, '^INV-([0-9]{5,})/GNS/([IVX]+)/([0-9]{4})');
  IF v_parts IS NOT NULL AND v_parts[3]::INT >= EXTRACT(YEAR FROM CURRENT_DATE) AND (
       v_parts[1]::NUMERIC > COALESCE((SELECT last_seq FROM doc_counters
                                       WHERE doc_type = 'DN' AND year = v_parts[3]::INT), 0)
       OR EXISTS (SELECT 1 FROM purchase_orders
                  WHERE delivery_note_number = format('DN-%s/GNS/%s/%s', v_parts[1], v_parts[2], v_parts[3]))) THEN
    RAISE EXCEPTION 'Nomor ini dipakai sistem untuk PO yang belum ditagih. Cek nomor invoicenya.'
      USING ERRCODE = 'P0014', COLUMN = 'invoiceNo';
  END IF;
  IF p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal invoice tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'invoiceDate';
  END IF;
  IF p_due < p_date THEN
    RAISE EXCEPTION 'Jatuh tempo tidak boleh sebelum tanggal invoice.'
      USING ERRCODE = 'P0014', COLUMN = 'dueDate';
  END IF;
  IF p_total IS NULL OR p_total <= 0 THEN
    RAISE EXCEPTION 'Total tagihan harus lebih dari 0.'
      USING ERRCODE = 'P0014', COLUMN = 'total';
  END IF;
  -- No DPP, so revenue skips it.
  INSERT INTO invoices (invoice_no, company_client_id, buyer_name, buyer_npwp, buyer_address, contact_id,
                        invoice_date, due_date, subtotal, dpp, dpp_nilai_lain, ppn_amount, total,
                        status, ppn_enabled, shipping_ppn, created_by, updated_by)
  VALUES (v_no, p_client_id, v_cc.name, v_cc.npwp, v_cc.address,
          (SELECT id FROM company_contacts WHERE company_id = p_client_id AND is_active ORDER BY id LIMIT 1),
          p_date, COALESCE(p_due, p_date + 30), 0, 0, 0, 0, p_total, 'sent', FALSE, FALSE, p_user_id, p_user_id)
  RETURNING id INTO v_id;
  INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, changed_by)
  VALUES (v_id, 'draft', 'sent', 'Invoice lama dicatat manual', p_user_id);
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_opening_invoice_delete(p_invoice_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_quotation BIGINT;
BEGIN
  SELECT quotation_id INTO v_quotation FROM invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_quotation IS NOT NULL THEN
    RAISE EXCEPTION 'Hanya invoice lama yang dicatat manual yang dapat dihapus.'
      USING ERRCODE = 'P0012';
  END IF;
  IF EXISTS (SELECT 1 FROM cash_entries WHERE invoice_id = p_invoice_id) THEN
    RAISE EXCEPTION 'Invoice ini sudah menerima pembayaran. Hapus pembayarannya dulu di Kas & Bank.'
      USING ERRCODE = 'P0012';
  END IF;
  DELETE FROM invoices WHERE id = p_invoice_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_round(p_invoice_id bigint, p_if_match integer, p_total numeric, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_inv     invoices;
  v_new     NUMERIC;
  v_settled NUMERIC;
BEGIN
  SELECT * INTO v_inv FROM invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_inv.row_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF v_inv.quotation_id IS NULL OR v_inv.status NOT IN ('draft', 'sent', 'overdue') THEN
    RAISE EXCEPTION 'Total hanya dapat disesuaikan sebelum invoice dibayar lunas atau dibatalkan.'
      USING ERRCODE = 'P0012';
  END IF;
  -- Always measured from the line sum.
  v_new := p_total - (v_inv.total - v_inv.rounding);
  IF p_total IS NULL OR p_total <= 0 OR ABS(v_new) >= 1000 THEN
    RAISE EXCEPTION 'Selisih dari total asli % harus di bawah Rp1.000. Untuk selisih lebih besar, batalkan invoice lalu terbitkan pengganti.', fn_rupiah_text(v_inv.total - v_inv.rounding)
      USING ERRCODE = 'P0014', COLUMN = 'total';
  END IF;
  IF p_total = v_inv.total THEN
    RETURN;
  END IF;
  v_settled := fn_invoice_settled(p_invoice_id);
  IF p_total < v_settled THEN
    RAISE EXCEPTION 'Total tidak boleh di bawah yang sudah dibayar %.', fn_rupiah_text(v_settled)
      USING ERRCODE = 'P0014', COLUMN = 'total';
  END IF;
  UPDATE invoices SET rounding = v_new, total = p_total, updated_by = p_user_id WHERE id = p_invoice_id;
  INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, changed_by)
  VALUES (p_invoice_id, v_inv.status, v_inv.status,
          format('Total disesuaikan dari %s menjadi %s', fn_rupiah_text(v_inv.total), fn_rupiah_text(p_total)), p_user_id);
  -- The payment already covers it.
  IF p_total = v_settled THEN
    PERFORM fn_change_invoice_status(p_invoice_id, 'paid', p_user_id, NULL, NULL,
      (SELECT MAX(entry_date) FROM cash_entries WHERE invoice_id = p_invoice_id));
  END IF;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_cancel_delivered_po(p_po_id bigint, p_if_match integer, p_reason text, p_doc_key text, p_refund_note text, p_returns jsonb, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_reason    TEXT := NULLIF(BTRIM(p_reason), '');
  v_returns   JSONB := COALESCE(p_returns, '[]');
  v_purchases BIGINT[];
  v_po        purchase_orders;
  v_inv       RECORD;
  l           RECORD;
  v_i         INT;
  v_refund    NUMERIC;
  v_cost      NUMERIC;
BEGIN
  -- Purchases, invoice, then the PO.
  v_purchases := ARRAY(SELECT DISTINCT pl.purchase_id FROM purchase_lines pl
    JOIN purchase_order_items pi ON pi.id = pl.po_item_id
    JOIN purchases p ON p.id = pl.purchase_id AND p.status <> 'cancelled'
    WHERE pi.po_id = p_po_id AND pl.po_qty > 0);
  PERFORM 1 FROM purchases WHERE id = ANY(v_purchases) ORDER BY id FOR UPDATE;
  SELECT id, status INTO v_inv FROM invoices WHERE po_id = p_po_id AND status <> 'cancelled' FOR UPDATE;
  SELECT * INTO v_po FROM purchase_orders WHERE id = p_po_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_po.row_version <> p_if_match OR EXISTS (
       SELECT 1 FROM purchase_lines pl
       JOIN purchase_order_items pi ON pi.id = pl.po_item_id
       JOIN purchases p ON p.id = pl.purchase_id AND p.status <> 'cancelled'
       WHERE pi.po_id = p_po_id AND pl.po_qty > 0 AND NOT p.id = ANY(v_purchases)) THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF v_po.status <> 'DELIVERED' THEN
    RAISE EXCEPTION 'Pembatalan ini hanya untuk PO yang sudah dikirim.'
      USING ERRCODE = 'P0012';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'Alasan pembatalan wajib diisi.'
      USING ERRCODE = 'P0014', COLUMN = 'reason';
  END IF;
  IF p_doc_key IS NULL OR NOT starts_with(p_doc_key, 'po/' || p_po_id || '/cancel/') THEN
    RAISE EXCEPTION 'Unggah berita acara pembatalan PO.'
      USING ERRCODE = 'P0014', COLUMN = 'documentKey';
  END IF;

  PERFORM fn_stock_lock(ARRAY(SELECT offered_item_id FROM purchase_order_items
                              WHERE po_id = p_po_id AND offered_item_id IS NOT NULL));
  -- Every return names one received line.
  FOR v_i IN 0 .. jsonb_array_length(v_returns) - 1 LOOP
    v_refund := (v_returns->v_i->>'refundAmount')::NUMERIC;
    PERFORM 1 FROM purchase_lines pl
    JOIN purchases p ON p.id = pl.purchase_id AND p.status = 'received'
    JOIN purchase_order_items pi ON pi.id = pl.po_item_id AND pi.po_id = p_po_id
    JOIN items it ON it.id = pl.item_id AND it.kind = 'goods'
    WHERE pl.id = (v_returns->v_i->>'purchaseLineId')::BIGINT AND pl.po_qty > 0;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Barang yang diretur harus sudah diterima untuk PO ini. Muat ulang halaman.'
        USING ERRCODE = 'P0014', COLUMN = format('returns[%s].purchaseLineId', v_i);
    END IF;
    IF v_refund IS NULL OR v_refund < 0 THEN
      RAISE EXCEPTION 'Uang kembali dari vendor harus 0 atau lebih.'
        USING ERRCODE = 'P0014', COLUMN = format('returns[%s].refundAmount', v_i);
    END IF;
  END LOOP;

  FOR l IN
    SELECT pl.id, pl.purchase_id, pl.item_id, pl.unit_id, pl.po_qty, pl.line_total, pl.shipping_share, pl.qty,
           it.name AS item_name, u.code AS unit_code, r.idx - 1 AS idx, (r.ret->>'refundAmount')::NUMERIC AS refund
    FROM purchase_lines pl
    JOIN purchases p ON p.id = pl.purchase_id AND p.status <> 'cancelled'
    JOIN purchase_order_items pi ON pi.id = pl.po_item_id AND pi.po_id = p_po_id
    JOIN items it ON it.id = pl.item_id AND it.kind = 'goods'
    JOIN units u ON u.id = pl.unit_id
    LEFT JOIN LATERAL (SELECT ret, idx FROM jsonb_array_elements(v_returns) WITH ORDINALITY x(ret, idx)
                       WHERE (ret->>'purchaseLineId')::BIGINT = pl.id LIMIT 1) r ON TRUE
    WHERE pl.po_qty > 0
    ORDER BY pl.purchase_id, pl.id
  LOOP
    v_cost := fn_purchase_line_po_cost(l.line_total, l.shipping_share, l.qty, l.po_qty);
    PERFORM fn_purchase_move_to_stock(l.purchase_id, (SELECT row_version FROM purchases WHERE id = l.purchase_id),
                                      l.id, l.po_qty, p_user_id);
    IF l.refund IS NOT NULL THEN
      -- Leaves again at what it cost.
      PERFORM fn_stock_post(l.item_id, l.unit_id, 'purchase_return', -l.po_qty, -v_cost, NULL, l.id, NULL, NULL, NULL, p_user_id);
      IF l.refund > (SELECT total FROM fn_purchase_balance(l.purchase_id)) THEN
        RAISE EXCEPTION 'Uang kembali melebihi nilai notanya.'
          USING ERRCODE = 'P0014', COLUMN = format('returns[%s].refundAmount', l.idx);
      END IF;
      INSERT INTO purchase_returns (purchase_line_id, qty, refund_amount, created_by)
      VALUES (l.id, l.po_qty, l.refund, p_user_id);
      INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
      VALUES (l.purchase_id, 'received', 'received',
              format('%s %s %s diretur ke vendor, uang kembali %s', fn_qty_text(l.po_qty), l.unit_code, l.item_name,
                     fn_rupiah_text(l.refund)), p_user_id);
    END IF;
  END LOOP;
  FOR l IN SELECT line_id, taken_qty FROM fn_po_line_coverage(p_po_id) WHERE taken_qty > 0 LOOP
    PERFORM fn_stock_return(l.line_id, l.taken_qty, p_user_id);
  END LOOP;

  -- Received money stays, waiting for its refund.
  IF v_inv.id IS NOT NULL THEN
    UPDATE invoices SET status = 'cancelled', updated_by = p_user_id WHERE id = v_inv.id;
    INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, changed_by)
    VALUES (v_inv.id, v_inv.status, 'cancelled', 'PO dibatalkan. ' || v_reason, p_user_id);
  END IF;
  UPDATE purchase_orders
  SET status = 'CANCELLED', cancel_doc_key = p_doc_key, cancel_refund_note = NULLIF(BTRIM(p_refund_note), ''),
      updated_by = p_user_id
  WHERE id = p_po_id;
  INSERT INTO po_status_history (po_id, from_status, to_status, note, changed_by)
  VALUES (p_po_id, 'DELIVERED', 'CANCELLED', v_reason, p_user_id);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_replace_invoice(p_invoice_id bigint, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_status    TEXT;
  v_po_id     BIGINT;
  v_po_status TEXT;
  v_new_id    BIGINT;
BEGIN
  SELECT status, po_id INTO v_status, v_po_id
  FROM invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_status <> 'cancelled' THEN
    RAISE EXCEPTION 'Hanya invoice yang dibatalkan yang dapat diganti.'
      USING ERRCODE = 'P0012';
  END IF;

  IF v_po_id IS NULL THEN
    RAISE EXCEPTION 'Invoice ini tidak terhubung ke PO, sehingga tidak dapat diganti.'
      USING ERRCODE = 'P0012';
  END IF;

  -- Serialise with fn_change_po_status, which also creates invoices.
  SELECT status INTO v_po_status FROM purchase_orders WHERE id = v_po_id FOR UPDATE;
  IF v_po_status <> 'DELIVERED' THEN
    RAISE EXCEPTION 'PO ini sudah dibatalkan, sehingga invoice pengganti tidak dapat diterbitkan.'
      USING ERRCODE = 'P0012';
  END IF;

  IF EXISTS (SELECT 1 FROM invoices WHERE replaces_invoice_id = p_invoice_id) THEN
    RAISE EXCEPTION 'Invoice ini sudah memiliki invoice pengganti.'
      USING ERRCODE = 'P0013';
  END IF;

  IF EXISTS (SELECT 1 FROM invoices WHERE po_id = v_po_id AND status <> 'cancelled') THEN
    RAISE EXCEPTION 'PO ini sudah memiliki invoice yang aktif.'
      USING ERRCODE = 'P0013';
  END IF;

  -- The reopened lines may have lost their billable product.
  IF NOT EXISTS (
    SELECT 1 FROM purchase_order_items
    WHERE po_id = v_po_id AND item_type = 'product' AND total_selling > 0
  ) THEN
    RAISE EXCEPTION 'PO ini belum memiliki baris produk bernilai, sehingga invoice tidak dapat diterbitkan. Perbaiki melalui Ubah PO.'
      USING ERRCODE = 'P0012';
  END IF;

  v_new_id := fn_create_invoice(v_po_id, p_user_id);
  RETURN v_new_id;
END;
$function$;
-- +goose StatementEnd

-- A cancelled bill stays until refunded.
CREATE OR REPLACE VIEW v_receivables AS
SELECT i.id AS invoice_id, i.quotation_id, i.invoice_no, i.company_client_id, i.buyer_name AS client_name,
       i.invoice_date, i.due_date, t.total, s.paid, t.owed - s.paid AS due,
       CASE WHEN t.owed > s.paid THEN GREATEST(CURRENT_DATE - i.due_date, 0) ELSE 0 END AS days_late,
       CASE WHEN t.owed < s.paid THEN 'over' WHEN s.paid = 0 THEN 'unpaid' ELSE 'partial' END AS state,
       i.row_version
FROM invoices i
CROSS JOIN LATERAL (SELECT CASE i.status WHEN 'cancelled' THEN fn_invoice_held(i.id) ELSE fn_invoice_settled(i.id) END AS paid) s
CROSS JOIN LATERAL (SELECT COALESCE(i.total, 0) AS total,
                           CASE i.status WHEN 'cancelled' THEN 0 ELSE COALESCE(i.total, 0) END AS owed) t
WHERE i.status IN ('sent', 'overdue') OR (i.status = 'cancelled' AND s.paid > 0);

-- +goose Down
CREATE OR REPLACE VIEW v_receivables AS
SELECT i.id AS invoice_id, i.quotation_id, i.invoice_no, i.company_client_id, i.buyer_name AS client_name,
       i.invoice_date, i.due_date, t.total, s.settled AS paid, t.total - s.settled AS due,
       CASE WHEN t.total > s.settled THEN GREATEST(CURRENT_DATE - i.due_date, 0) ELSE 0 END AS days_late,
       CASE WHEN s.settled = 0 THEN 'unpaid' ELSE 'partial' END AS state, i.row_version
FROM invoices i
CROSS JOIN LATERAL (SELECT fn_invoice_settled(i.id) AS settled) s
CROSS JOIN LATERAL (SELECT COALESCE(i.total, 0) AS total) t
WHERE i.status IN ('sent', 'overdue');

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_settled(p_invoice_id bigint)
 RETURNS numeric
 LANGUAGE sql
 STABLE
AS $function$
  -- Withheld PPh settles too.
  SELECT COALESCE(SUM(amount + pph_amount), 0) FROM cash_entries WHERE invoice_id = p_invoice_id;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_balance(p_purchase_id bigint, OUT total numeric, OUT paid numeric, OUT due numeric)
 RETURNS record
 LANGUAGE sql
 STABLE
AS $function$
  -- Negative due, the vendor owes us.
  SELECT t.total, c.paid, CASE WHEN t.status = 'cancelled' THEN 0 ELSE t.total END - c.paid
  FROM (SELECT p.status, p.shipping_cost + p.ppn_amount
               + COALESCE((SELECT SUM(line_total) FROM purchase_lines WHERE purchase_id = p.id), 0) AS total
        FROM purchases p WHERE p.id = p_purchase_id) t,
       (SELECT COALESCE(SUM(CASE direction WHEN 'out' THEN amount ELSE -amount END), 0) AS paid
        FROM cash_entries WHERE purchase_id = p_purchase_id) c;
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
CREATE OR REPLACE FUNCTION public.fn_replace_invoice(p_invoice_id bigint, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_status TEXT;
  v_po_id  BIGINT;
  v_new_id BIGINT;
BEGIN
  SELECT status, po_id INTO v_status, v_po_id
  FROM invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_status <> 'cancelled' THEN
    RAISE EXCEPTION 'Hanya invoice yang dibatalkan yang dapat diganti.'
      USING ERRCODE = 'P0012';
  END IF;

  IF v_po_id IS NULL THEN
    RAISE EXCEPTION 'Invoice ini tidak terhubung ke PO, sehingga tidak dapat diganti.'
      USING ERRCODE = 'P0012';
  END IF;

  -- Serialise with fn_change_po_status, which also creates invoices.
  PERFORM 1 FROM purchase_orders WHERE id = v_po_id FOR UPDATE;

  IF EXISTS (SELECT 1 FROM invoices WHERE replaces_invoice_id = p_invoice_id) THEN
    RAISE EXCEPTION 'Invoice ini sudah memiliki invoice pengganti.'
      USING ERRCODE = 'P0013';
  END IF;

  IF EXISTS (SELECT 1 FROM invoices WHERE po_id = v_po_id AND status <> 'cancelled') THEN
    RAISE EXCEPTION 'PO ini sudah memiliki invoice yang aktif.'
      USING ERRCODE = 'P0013';
  END IF;

  -- The reopened lines may have lost their billable product.
  IF NOT EXISTS (
    SELECT 1 FROM purchase_order_items
    WHERE po_id = v_po_id AND item_type = 'product' AND total_selling > 0
  ) THEN
    RAISE EXCEPTION 'PO ini belum memiliki baris produk bernilai, sehingga invoice tidak dapat diterbitkan. Perbaiki melalui Ubah PO.'
      USING ERRCODE = 'P0012';
  END IF;

  v_new_id := fn_create_invoice(v_po_id, p_user_id);
  RETURN v_new_id;
END;
$function$;
-- +goose StatementEnd

DROP FUNCTION fn_cancel_delivered_po(bigint, integer, text, text, text, jsonb, bigint);
DROP FUNCTION fn_invoice_round(bigint, integer, numeric, bigint);
DROP FUNCTION fn_opening_invoice_delete(bigint);
DROP FUNCTION fn_opening_invoice_create(bigint, text, date, date, numeric, bigint);
DROP FUNCTION fn_invoice_refund(bigint, integer, bigint, date, numeric, text, text, bigint);
DROP FUNCTION fn_invoice_held(bigint);

ALTER TABLE stock_movements
  DROP CONSTRAINT stock_movements_kind_check,
  DROP CONSTRAINT stock_movements_sign,
  DROP CONSTRAINT stock_movements_source;
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_kind_check CHECK (kind IN ('opening', 'purchase', 'purchase_cancel', 'take', 'return', 'adjust')),
  ADD CONSTRAINT stock_movements_sign CHECK (CASE kind
    WHEN 'take' THEN qty < 0 AND amount <= 0
    WHEN 'purchase_cancel' THEN qty < 0 AND amount <= 0
    WHEN 'adjust' THEN (qty > 0 AND amount >= 0) OR (qty < 0 AND amount <= 0)
    ELSE qty > 0 AND amount >= 0 END),
  ADD CONSTRAINT stock_movements_source CHECK (
    (kind IN ('purchase', 'purchase_cancel')) = (purchase_line_id IS NOT NULL)
    AND (kind IN ('take', 'return')) = (po_id IS NOT NULL)
    AND (po_item_id IS NULL OR kind IN ('take', 'return'))
    AND (kind <> 'adjust' OR NULLIF(BTRIM(reason), '') IS NOT NULL));

DROP TABLE purchase_returns;
ALTER TABLE cash_entries DROP CONSTRAINT cash_entries_invoice_in;
ALTER TABLE cash_entries ADD CONSTRAINT cash_entries_invoice_in CHECK (invoice_id IS NULL OR direction = 'in');
ALTER TABLE purchase_orders DROP COLUMN cancel_doc_key, DROP COLUMN cancel_refund_note;
ALTER TABLE invoices
  DROP CONSTRAINT invoices_opening_shape,
  DROP COLUMN rounding,
  ALTER COLUMN quotation_id SET NOT NULL;
