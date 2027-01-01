-- Canonical current body of fn_cash_delete (deployed by migration 00154).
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
  IF fn_invoice_held_amount(v_row.invoice_id) < 0 THEN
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
$function$
