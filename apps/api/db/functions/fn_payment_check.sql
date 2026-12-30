-- Canonical current body of fn_payment_check (deployed by migration 00151).
CREATE OR REPLACE FUNCTION public.fn_payment_check(p_date date, p_amount numeric, p_pph numeric DEFAULT 0)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF p_date IS NULL OR p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal pembayaran tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'entryDate';
  END IF;
  IF p_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal pembayaran terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'entryDate';
  END IF;
  -- Withheld PPh may come alone.
  IF p_amount IS NULL OR p_amount < 0 OR p_amount + COALESCE(p_pph, 0) <= 0 THEN
    RAISE EXCEPTION 'Jumlah harus lebih dari 0.'
      USING ERRCODE = 'P0014', COLUMN = 'amount';
  END IF;
END;
$function$
