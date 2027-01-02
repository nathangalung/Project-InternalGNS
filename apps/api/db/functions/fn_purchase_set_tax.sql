-- Canonical current body of fn_purchase_set_tax (deployed by migration 00169).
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
$function$
