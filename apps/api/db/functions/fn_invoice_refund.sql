-- Canonical current body of fn_invoice_refund (deployed by migration 00154).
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
  v_held := fn_invoice_held_amount(p_invoice_id);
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
$function$
