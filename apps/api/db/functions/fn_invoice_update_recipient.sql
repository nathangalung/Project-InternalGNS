-- Canonical current body of fn_invoice_update_recipient (deployed by migration 00129).
CREATE OR REPLACE FUNCTION public.fn_invoice_update_recipient(p_invoice_id bigint, p_if_match integer, p_contact_id bigint, p_bill_to_company boolean, p_user_id bigint)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_current     INT;
  v_status      VARCHAR(20);
  v_client      BIGINT;
  v_old_contact BIGINT;
  v_old_company BOOLEAN;
  v_name        TEXT;
  v_note        TEXT;
  v_new         INT;
BEGIN
  SELECT row_version, status, company_client_id, contact_id, bill_to_company
    INTO v_current, v_status, v_client, v_old_contact, v_old_company
  FROM invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF p_if_match IS NOT NULL AND v_current <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;

  IF v_status = 'cancelled' THEN
    RAISE EXCEPTION 'Penerima invoice yang dibatalkan tidak dapat diganti.'
      USING ERRCODE = 'P0013';
  END IF;

  IF p_bill_to_company AND p_contact_id IS NOT NULL THEN
    RAISE EXCEPTION 'Pilih narahubung atau email perusahaan, tidak keduanya.'
      USING ERRCODE = 'P0014', COLUMN = 'contactId';
  END IF;

  IF p_contact_id IS NOT NULL THEN
    SELECT name INTO v_name FROM company_contacts
    WHERE id = p_contact_id AND company_id = v_client AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Narahubung tidak ditemukan, sudah nonaktif, atau bukan milik klien ini.'
        USING ERRCODE = 'P0014', COLUMN = 'contactId';
    END IF;
  END IF;

  IF p_contact_id IS NOT DISTINCT FROM v_old_contact AND p_bill_to_company = v_old_company THEN
    RETURN v_current;
  END IF;

  IF p_bill_to_company THEN
    v_note := 'Penerima diganti menjadi email perusahaan';
  ELSIF v_name IS NULL THEN
    v_note := 'Penerima dikosongkan';
  ELSE
    v_note := 'Penerima diganti menjadi ' || v_name;
  END IF;

  UPDATE invoices
  SET contact_id      = p_contact_id,
      bill_to_company = p_bill_to_company,
      updated_by      = p_user_id
  WHERE id = p_invoice_id
  RETURNING row_version INTO v_new;

  INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, changed_by)
  VALUES (p_invoice_id, v_status, v_status, v_note, p_user_id);

  RETURN v_new;
END;
$function$
