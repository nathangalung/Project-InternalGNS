-- Canonical current body of fn_update_invoice_attachment (deployed by migration 00128).
CREATE OR REPLACE FUNCTION public.fn_update_invoice_attachment(p_invoice_id bigint, p_key text, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_status VARCHAR(20);
BEGIN
  SELECT status INTO v_status
  FROM invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  -- A filed invoice keeps its attachment.
  IF v_status IN ('paid', 'cancelled') THEN
    RAISE EXCEPTION 'Lampiran invoice yang sudah lunas atau dibatalkan tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;

  UPDATE invoices
  SET attachment_object_key = p_key,
      updated_by            = p_user_id
  WHERE id = p_invoice_id;
END;
$function$
