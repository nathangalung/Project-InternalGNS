-- +goose Up
-- Cancelling records the missing payment.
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
    -- Paid before payments had entries.
    v_due := COALESCE(v_inv.total, 0) - fn_invoice_settled(v_inv.id);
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
$function$
;
-- +goose StatementEnd

-- +goose Down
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
$function$
;
-- +goose StatementEnd
