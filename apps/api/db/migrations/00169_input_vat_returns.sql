-- +goose Up
-- Returned goods lower PPN Masukan.
ALTER TABLE purchase_returns ADD COLUMN po_id BIGINT REFERENCES purchase_orders(id) ON DELETE RESTRICT;
-- Written in the cancelling transaction.
UPDATE purchase_returns r SET po_id = h.po_id
FROM po_status_history h
WHERE h.to_status = 'CANCELLED' AND h.from_status = 'DELIVERED' AND h.changed_at = r.created_at;
ALTER TABLE purchase_returns ALTER COLUMN po_id SET NOT NULL;

CREATE TABLE purchase_return_notes (
  id          BIGSERIAL PRIMARY KEY,
  purchase_id BIGINT        NOT NULL REFERENCES purchases(id) ON DELETE RESTRICT,
  po_id       BIGINT        NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  note_no     TEXT          NOT NULL CHECK (BTRIM(note_no) <> ''),
  note_date   DATE          NOT NULL,
  ppn_amount  NUMERIC(15,2) NOT NULL CHECK (ppn_amount > 0 AND ppn_amount <> 'NaN'),
  created_by  BIGINT        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  UNIQUE (purchase_id, po_id)
);

-- +goose StatementBegin
CREATE FUNCTION public.fn_purchase_tax_returns(p_purchase_id bigint DEFAULT NULL::bigint)
 RETURNS TABLE(purchase_id bigint, po_id bigint, returned_on date, refund numeric, suggested_ppn numeric, note_no text, note_date date, note_ppn numeric, note_base numeric)
 LANGUAGE sql
 STABLE
AS $function$
  -- A nota retur per cancelled PO.
  SELECT r.purchase_id, r.po_id, r.returned_on, r.refund,
         LEAST(ROUND(p.ppn_amount * r.goods / NULLIF(b.base, 0)),
               p.ppn_amount - COALESCE((SELECT SUM(o.ppn_amount) FROM purchase_return_notes o
                                        WHERE o.purchase_id = r.purchase_id AND o.po_id <> r.po_id), 0)),
         n.note_no, n.note_date, n.ppn_amount, ROUND(b.base * n.ppn_amount / NULLIF(p.ppn_amount, 0), 2)
  FROM (SELECT pl.purchase_id, pr.po_id, MIN(pr.created_at)::date AS returned_on, SUM(pr.refund_amount) AS refund,
               SUM(pl.line_total * pr.qty / pl.qty) AS goods
        FROM purchase_returns pr
        JOIN purchase_lines pl ON pl.id = pr.purchase_line_id
        WHERE p_purchase_id IS NULL OR pl.purchase_id = p_purchase_id
        GROUP BY pl.purchase_id, pr.po_id) r
  JOIN purchases p ON p.id = r.purchase_id AND p.status <> 'cancelled'
  CROSS JOIN LATERAL (SELECT p.shipping_cost + COALESCE(SUM(line_total), 0) AS base
                      FROM purchase_lines WHERE purchase_lines.purchase_id = p.id) b
  LEFT JOIN purchase_return_notes n ON n.purchase_id = r.purchase_id AND n.po_id = r.po_id;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION public.fn_purchase_set_return_note(p_purchase_id bigint, p_if_match integer, p_po_id bigint, p_ppn numeric, p_note_no text, p_note_date date, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_p    purchases%ROWTYPE;
  v_no   TEXT := NULLIF(BTRIM(p_note_no), '');
  v_left NUMERIC;
BEGIN
  SELECT * INTO v_p FROM purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM purchase_returns pr JOIN purchase_lines pl ON pl.id = pr.purchase_line_id
                              WHERE pl.purchase_id = p_purchase_id AND pr.po_id = p_po_id) THEN
    RAISE EXCEPTION 'Retur tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_p.row_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF v_p.status = 'cancelled' THEN
    RAISE EXCEPTION 'Pembelian yang dibatalkan tidak punya nota retur.'
      USING ERRCODE = 'P0013';
  END IF;
  IF (v_no IS NULL) <> (p_note_date IS NULL) THEN
    RAISE EXCEPTION 'Isi nomor dan tanggal nota retur, atau kosongkan keduanya.'
      USING ERRCODE = 'P0014', COLUMN = 'noteNo';
  END IF;
  IF v_no IS NULL THEN
    DELETE FROM purchase_return_notes WHERE purchase_id = p_purchase_id AND po_id = p_po_id;
  ELSE
    IF v_p.tax_invoice_no IS NULL THEN
      RAISE EXCEPTION 'Isi faktur pajak pembelian ini dulu.'
        USING ERRCODE = 'P0014', COLUMN = 'noteNo';
    END IF;
    IF p_note_date > CURRENT_DATE THEN
      RAISE EXCEPTION 'Tanggal nota retur tidak boleh setelah hari ini.'
        USING ERRCODE = 'P0014', COLUMN = 'noteDate';
    END IF;
    IF p_note_date < v_p.tax_invoice_date THEN
      RAISE EXCEPTION 'Tanggal nota retur tidak boleh sebelum tanggal faktur pajaknya.'
        USING ERRCODE = 'P0014', COLUMN = 'noteDate';
    END IF;
    v_left := v_p.ppn_amount - COALESCE((SELECT SUM(ppn_amount) FROM purchase_return_notes
                                         WHERE purchase_id = p_purchase_id AND po_id <> p_po_id), 0);
    IF COALESCE(p_ppn, 0) <= 0 THEN
      RAISE EXCEPTION 'Isi PPN sesuai nota returnya.'
        USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
    END IF;
    IF p_ppn > v_left THEN
      RAISE EXCEPTION 'PPN nota retur paling banyak %, sisa PPN faktur pembelian ini.', fn_rupiah_text(v_left)
        USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
    END IF;
    INSERT INTO purchase_return_notes (purchase_id, po_id, note_no, note_date, ppn_amount, created_by)
    VALUES (p_purchase_id, p_po_id, v_no, p_note_date, p_ppn, p_user_id)
    ON CONFLICT (purchase_id, po_id) DO UPDATE
      SET note_no = EXCLUDED.note_no, note_date = EXCLUDED.note_date, ppn_amount = EXCLUDED.ppn_amount;
  END IF;
  -- The trigger bumps row_version.
  UPDATE purchases SET updated_by = p_user_id WHERE id = p_purchase_id;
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
  v_inv       invoices;
  l           RECORD;
  v_i         INT;
  v_refund    NUMERIC;
  v_cost      NUMERIC;
  v_due       NUMERIC;
BEGIN
  -- Purchases, invoice, then the PO.
  v_purchases := ARRAY(SELECT DISTINCT pl.purchase_id FROM purchase_lines pl
    JOIN purchase_order_items pi ON pi.id = pl.po_item_id
    JOIN purchases p ON p.id = pl.purchase_id AND p.status <> 'cancelled'
    WHERE pi.po_id = p_po_id AND pl.po_qty > 0);
  PERFORM 1 FROM purchases WHERE id = ANY(v_purchases) ORDER BY id FOR UPDATE;
  SELECT * INTO v_inv FROM invoices WHERE po_id = p_po_id AND status <> 'cancelled' FOR UPDATE;
  SELECT * INTO v_po FROM purchase_orders WHERE id = p_po_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_po.row_version <> p_if_match OR EXISTS (
       -- A Pengganti issued meanwhile.
       SELECT 1 FROM invoices
       WHERE po_id = p_po_id AND status <> 'cancelled' AND id IS DISTINCT FROM v_inv.id) OR EXISTS (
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
  -- Every return names a received line.
  FOR v_i IN 0 .. jsonb_array_length(v_returns) - 1 LOOP
    v_refund := (v_returns->v_i->>'refundAmount')::NUMERIC;
    PERFORM 1 FROM purchase_lines pl
    JOIN purchases p ON p.id = pl.purchase_id AND p.status = 'received'
    JOIN purchase_order_items pi ON pi.id = pl.po_item_id AND pi.po_id = p_po_id
    JOIN items it ON it.id = pl.item_id AND COALESCE(pi.billed_kind, it.kind) = 'goods'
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
    JOIN items it ON it.id = pl.item_id AND COALESCE(pi.billed_kind, it.kind) = 'goods'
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
      INSERT INTO purchase_returns (purchase_line_id, po_id, qty, refund_amount, created_by)
      VALUES (l.id, p_po_id, l.po_qty, l.refund, p_user_id);
      INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
      VALUES (l.purchase_id, 'received', 'received',
              format('Diretur ke vendor: %s %s %s, uang kembali %s', fn_qty_text(l.po_qty), l.unit_code, l.item_name,
                     fn_rupiah_text(l.refund)), p_user_id);
    END IF;
  END LOOP;
  FOR l IN SELECT line_id, taken_qty FROM fn_po_line_coverage(p_po_id) WHERE taken_qty > 0 LOOP
    PERFORM fn_stock_return(l.line_id, l.taken_qty, p_user_id);
  END LOOP;

  -- Received money stays, waiting for its refund.
  IF v_inv.id IS NOT NULL THEN
    -- Paid before payments had entries.
    v_due := COALESCE(v_inv.total, 0) - fn_invoice_settled_amount(v_inv.id);
    IF v_inv.status = 'paid' AND v_due > 0 THEN
      PERFORM fn_cash_record(NULL, COALESCE(v_inv.paid_at::date, v_inv.invoice_date), 'in', 'Pembayaran Invoice', v_due,
                             left(BTRIM('Pembayaran ' || v_inv.invoice_no || ' ' || COALESCE(v_inv.buyer_name, '')), 500),
                             v_inv.id, NULL, 0, NULL, v_inv.payment_proof_key, p_user_id);
    END IF;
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
CREATE OR REPLACE FUNCTION public.fn_purchase_set_tax(p_purchase_id bigint, p_if_match integer, p_ppn numeric, p_tax_invoice_no text, p_tax_invoice_date date, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_version INT;
  v_status  TEXT;
  v_no      TEXT := NULLIF(BTRIM(p_tax_invoice_no), '');
  v_returned NUMERIC;
  v_first    DATE;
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
  IF (v_no IS NULL) <> (p_tax_invoice_date IS NULL) THEN
    RAISE EXCEPTION 'Isi nomor dan tanggal faktur pajak, atau kosongkan keduanya.'
      USING ERRCODE = 'P0014', COLUMN = 'taxInvoiceNo';
  END IF;
  IF p_tax_invoice_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal faktur pajak tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'taxInvoiceDate';
  END IF;
  IF p_tax_invoice_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal faktur pajak terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'taxInvoiceDate';
  END IF;
  IF v_no IS NOT NULL AND COALESCE(p_ppn, 0) = 0 THEN
    RAISE EXCEPTION 'Isi PPN sesuai faktur pajaknya.'
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
  END IF;
  -- A nota retur rests on its faktur.
  SELECT SUM(ppn_amount), MIN(note_date) INTO v_returned, v_first FROM purchase_return_notes WHERE purchase_id = p_purchase_id;
  IF v_returned IS NOT NULL AND v_no IS NULL THEN
    RAISE EXCEPTION 'Faktur ini sudah punya nota retur. Kosongkan nota returnya dulu.'
      USING ERRCODE = 'P0014', COLUMN = 'taxInvoiceNo';
  END IF;
  IF p_ppn < v_returned THEN
    RAISE EXCEPTION 'PPN tidak boleh kurang dari PPN di nota returnya, yaitu %.', fn_rupiah_text(v_returned)
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
  END IF;
  IF p_tax_invoice_date > v_first THEN
    RAISE EXCEPTION 'Tanggal faktur pajak tidak boleh setelah tanggal nota returnya.'
      USING ERRCODE = 'P0014', COLUMN = 'taxInvoiceDate';
  END IF;
  UPDATE purchases SET ppn_amount = COALESCE(p_ppn, 0), tax_invoice_no = v_no, tax_invoice_date = p_tax_invoice_date,
                       updated_by = p_user_id
  WHERE id = p_purchase_id;
  PERFORM fn_purchase_ppn_check(p_purchase_id);
END;
$function$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_set_tax(p_purchase_id bigint, p_if_match integer, p_ppn numeric, p_tax_invoice_no text, p_tax_invoice_date date, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_version INT;
  v_status  TEXT;
  v_no      TEXT := NULLIF(BTRIM(p_tax_invoice_no), '');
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
  IF (v_no IS NULL) <> (p_tax_invoice_date IS NULL) THEN
    RAISE EXCEPTION 'Isi nomor dan tanggal faktur pajak, atau kosongkan keduanya.'
      USING ERRCODE = 'P0014', COLUMN = 'taxInvoiceNo';
  END IF;
  IF p_tax_invoice_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal faktur pajak tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'taxInvoiceDate';
  END IF;
  IF p_tax_invoice_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal faktur pajak terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'taxInvoiceDate';
  END IF;
  IF v_no IS NOT NULL AND COALESCE(p_ppn, 0) = 0 THEN
    RAISE EXCEPTION 'Isi PPN sesuai faktur pajaknya.'
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
  END IF;
  UPDATE purchases SET ppn_amount = COALESCE(p_ppn, 0), tax_invoice_no = v_no, tax_invoice_date = p_tax_invoice_date,
                       updated_by = p_user_id
  WHERE id = p_purchase_id;
  PERFORM fn_purchase_ppn_check(p_purchase_id);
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
  v_inv       invoices;
  l           RECORD;
  v_i         INT;
  v_refund    NUMERIC;
  v_cost      NUMERIC;
  v_due       NUMERIC;
BEGIN
  -- Purchases, invoice, then the PO.
  v_purchases := ARRAY(SELECT DISTINCT pl.purchase_id FROM purchase_lines pl
    JOIN purchase_order_items pi ON pi.id = pl.po_item_id
    JOIN purchases p ON p.id = pl.purchase_id AND p.status <> 'cancelled'
    WHERE pi.po_id = p_po_id AND pl.po_qty > 0);
  PERFORM 1 FROM purchases WHERE id = ANY(v_purchases) ORDER BY id FOR UPDATE;
  SELECT * INTO v_inv FROM invoices WHERE po_id = p_po_id AND status <> 'cancelled' FOR UPDATE;
  SELECT * INTO v_po FROM purchase_orders WHERE id = p_po_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_po.row_version <> p_if_match OR EXISTS (
       -- A Pengganti issued meanwhile.
       SELECT 1 FROM invoices
       WHERE po_id = p_po_id AND status <> 'cancelled' AND id IS DISTINCT FROM v_inv.id) OR EXISTS (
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
  -- Every return names a received line.
  FOR v_i IN 0 .. jsonb_array_length(v_returns) - 1 LOOP
    v_refund := (v_returns->v_i->>'refundAmount')::NUMERIC;
    PERFORM 1 FROM purchase_lines pl
    JOIN purchases p ON p.id = pl.purchase_id AND p.status = 'received'
    JOIN purchase_order_items pi ON pi.id = pl.po_item_id AND pi.po_id = p_po_id
    JOIN items it ON it.id = pl.item_id AND COALESCE(pi.billed_kind, it.kind) = 'goods'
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
    JOIN items it ON it.id = pl.item_id AND COALESCE(pi.billed_kind, it.kind) = 'goods'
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
              format('Diretur ke vendor: %s %s %s, uang kembali %s', fn_qty_text(l.po_qty), l.unit_code, l.item_name,
                     fn_rupiah_text(l.refund)), p_user_id);
    END IF;
  END LOOP;
  FOR l IN SELECT line_id, taken_qty FROM fn_po_line_coverage(p_po_id) WHERE taken_qty > 0 LOOP
    PERFORM fn_stock_return(l.line_id, l.taken_qty, p_user_id);
  END LOOP;

  -- Received money stays, waiting for its refund.
  IF v_inv.id IS NOT NULL THEN
    -- Paid before payments had entries.
    v_due := COALESCE(v_inv.total, 0) - fn_invoice_settled_amount(v_inv.id);
    IF v_inv.status = 'paid' AND v_due > 0 THEN
      PERFORM fn_cash_record(NULL, COALESCE(v_inv.paid_at::date, v_inv.invoice_date), 'in', 'Pembayaran Invoice', v_due,
                             left(BTRIM('Pembayaran ' || v_inv.invoice_no || ' ' || COALESCE(v_inv.buyer_name, '')), 500),
                             v_inv.id, NULL, 0, NULL, v_inv.payment_proof_key, p_user_id);
    END IF;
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

DROP FUNCTION fn_purchase_set_return_note(bigint, integer, bigint, numeric, text, date, bigint);
DROP FUNCTION fn_purchase_tax_returns(bigint);
DROP TABLE purchase_return_notes;
ALTER TABLE purchase_returns DROP COLUMN po_id;
