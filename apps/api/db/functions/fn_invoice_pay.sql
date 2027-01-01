-- Canonical current body of fn_invoice_pay (deployed by migration 00151).
CREATE OR REPLACE FUNCTION public.fn_invoice_pay(p_invoice_id bigint, p_if_match integer, p_account_id bigint, p_date date, p_amount numeric, p_pph numeric, p_pph_doc text, p_proof_key text, p_note text, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_inv  invoices;
  v_due  NUMERIC;
  v_id   BIGINT;
  v_key  TEXT := NULLIF(BTRIM(p_proof_key), '');
  v_note TEXT := NULLIF(BTRIM(p_note), '');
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
  IF v_inv.status NOT IN ('sent', 'overdue') THEN
    RAISE EXCEPTION 'Pembayaran hanya dicatat untuk invoice yang sudah dikirim dan belum lunas.'
      USING ERRCODE = 'P0012';
  END IF;
  PERFORM fn_payment_check(p_date, p_amount, p_pph);
  IF p_date < v_inv.invoice_date THEN
    RAISE EXCEPTION 'Tanggal pembayaran tidak boleh sebelum tanggal invoice.'
      USING ERRCODE = 'P0014', COLUMN = 'entryDate';
  END IF;
  IF COALESCE(p_pph, 0) < 0 THEN
    RAISE EXCEPTION 'PPh tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'pphAmount';
  END IF;
  IF COALESCE(p_pph, 0) = 0 AND NULLIF(BTRIM(p_pph_doc), '') IS NOT NULL THEN
    RAISE EXCEPTION 'Isi jumlah PPh yang dipotong untuk bukti potong ini.'
      USING ERRCODE = 'P0014', COLUMN = 'pphAmount';
  END IF;
  v_due := COALESCE(v_inv.total, 0) - fn_invoice_settled_amount(p_invoice_id);
  IF p_amount + COALESCE(p_pph, 0) > v_due THEN
    RAISE EXCEPTION 'Jumlah dan PPh melebihi sisa tagihan %.', fn_rupiah_text(v_due)
      USING ERRCODE = 'P0014', COLUMN = 'amount';
  END IF;
  IF v_key IS NOT NULL AND NOT starts_with(v_key, 'invoices/' || p_invoice_id || '/payment/') THEN
    RAISE EXCEPTION 'Berkas bukti pembayaran tidak dikenali. Unggah ulang berkasnya lalu simpan kembali.'
      USING ERRCODE = 'P0014';
  END IF;

  v_id := fn_cash_record(p_account_id, p_date, 'in', 'Pembayaran Invoice', p_amount,
                         left(COALESCE(v_note, BTRIM('Pembayaran ' || v_inv.invoice_no || ' ' || COALESCE(v_inv.buyer_name, ''))), 500),
                         p_invoice_id, NULL, p_pph, p_pph_doc, v_key, p_user_id);
  IF p_amount + COALESCE(p_pph, 0) = v_due THEN
    PERFORM fn_change_invoice_status(p_invoice_id, 'paid', p_user_id, v_note, v_key,
      (SELECT MAX(entry_date) FROM cash_entries WHERE invoice_id = p_invoice_id));
  ELSE
    -- The version read is spent.
    UPDATE invoices SET updated_by = p_user_id WHERE id = p_invoice_id;
  END IF;
  RETURN v_id;
END;
$function$
