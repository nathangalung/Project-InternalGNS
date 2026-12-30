-- Canonical current body of fn_payment_slip (deployed by migration 00151).
CREATE OR REPLACE FUNCTION public.fn_payment_slip(p_invoice_id bigint, p_entry_id bigint, p_if_match integer, p_doc_no text, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_old cash_entries;
  v_new cash_entries;
  v_no  TEXT := NULLIF(BTRIM(p_doc_no), '');
BEGIN
  -- The slip often comes later.
  SELECT * INTO v_old FROM cash_entries WHERE id = p_entry_id AND invoice_id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pembayaran tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_old.row_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF v_old.pph_amount = 0 THEN
    RAISE EXCEPTION 'Pembayaran ini tidak punya potongan PPh.'
      USING ERRCODE = 'P0014', COLUMN = 'pphDocNo';
  END IF;
  IF v_no IS NOT DISTINCT FROM v_old.pph_doc_no THEN
    RETURN;
  END IF;
  UPDATE cash_entries SET pph_doc_no = v_no, updated_by = p_user_id WHERE id = p_entry_id RETURNING * INTO v_new;
  INSERT INTO cash_entry_history (entry_id, action, before, after, changed_by)
  VALUES (p_entry_id, 'update', fn_cash_values(v_old), fn_cash_values(v_new), p_user_id);
END;
$function$
