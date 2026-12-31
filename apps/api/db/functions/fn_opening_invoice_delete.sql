-- Canonical current body of fn_opening_invoice_delete (deployed by migration 00154).
CREATE OR REPLACE FUNCTION public.fn_opening_invoice_delete(p_invoice_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_quotation BIGINT;
BEGIN
  SELECT quotation_id INTO v_quotation FROM invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_quotation IS NOT NULL THEN
    RAISE EXCEPTION 'Hanya invoice lama yang dicatat manual yang dapat dihapus.'
      USING ERRCODE = 'P0012';
  END IF;
  IF EXISTS (SELECT 1 FROM cash_entries WHERE invoice_id = p_invoice_id) THEN
    RAISE EXCEPTION 'Invoice ini sudah menerima pembayaran. Hapus pembayarannya dulu di Kas & Bank.'
      USING ERRCODE = 'P0012';
  END IF;
  DELETE FROM invoices WHERE id = p_invoice_id;
END;
$function$
