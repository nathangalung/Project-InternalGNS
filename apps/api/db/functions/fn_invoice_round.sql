-- Canonical current body of fn_invoice_round (deployed by migration 00154).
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
  v_settled := fn_invoice_settled_amount(p_invoice_id);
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
$function$
