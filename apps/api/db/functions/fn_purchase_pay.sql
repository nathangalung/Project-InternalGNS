-- Canonical current body of fn_purchase_pay (deployed by migration 00151).
CREATE OR REPLACE FUNCTION public.fn_purchase_pay(p_purchase_id bigint, p_if_match integer, p_account_id bigint, p_date date, p_direction text, p_amount numeric, p_note text, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_p   purchases;
  v_due NUMERIC;
  v_id  BIGINT;
BEGIN
  SELECT * INTO v_p FROM purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_p.row_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  PERFORM fn_payment_check(p_date, p_amount);
  SELECT due INTO v_due FROM fn_purchase_balance(p_purchase_id);
  -- Money back only when overpaid.
  IF p_direction = 'out' AND p_amount > v_due THEN
    RAISE EXCEPTION 'Jumlah melebihi sisa yang harus dibayar %.', fn_rupiah_text(GREATEST(v_due, 0))
      USING ERRCODE = 'P0014', COLUMN = 'amount';
  ELSIF p_direction = 'in' AND p_amount > -v_due THEN
    RAISE EXCEPTION 'Jumlah melebihi uang yang harus dikembalikan vendor %.', fn_rupiah_text(GREATEST(-v_due, 0))
      USING ERRCODE = 'P0014', COLUMN = 'amount';
  END IF;
  v_id := fn_cash_record(p_account_id, p_date, p_direction,
    CASE p_direction WHEN 'out' THEN 'Pembayaran Pembelian' ELSE 'Pengembalian Pembelian' END, p_amount,
    left(COALESCE(NULLIF(BTRIM(p_note), ''),
         CASE p_direction WHEN 'out' THEN 'Pembayaran ' ELSE 'Pengembalian ' END || v_p.purchase_no || ' '
         || (SELECT name FROM vendors WHERE id = v_p.vendor_id)), 500),
    NULL, p_purchase_id, 0, NULL, NULL, p_user_id);
  UPDATE purchases SET updated_by = p_user_id WHERE id = p_purchase_id;
  RETURN v_id;
END;
$function$
