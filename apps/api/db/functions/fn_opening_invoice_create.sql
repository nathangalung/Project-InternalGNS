-- Canonical current body of fn_opening_invoice_create (deployed by migration 00154).
CREATE OR REPLACE FUNCTION public.fn_opening_invoice_create(p_client_id bigint, p_no text, p_date date, p_due date, p_total numeric, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_no    TEXT := regexp_replace(BTRIM(p_no), '\s+', ' ', 'g');
  v_parts TEXT[];
  v_used  TEXT;
  v_cc    company_client;
  v_id    BIGINT;
BEGIN
  SELECT * INTO v_cc FROM company_client WHERE id = p_client_id AND is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Klien tidak ditemukan atau sudah nonaktif. Pilih klien lain.'
      USING ERRCODE = 'P0014', COLUMN = 'clientId';
  END IF;
  -- Imported bills may carry two old numbers.
  SELECT invoice_no INTO v_used FROM invoices
  WHERE lower(invoice_no) = lower(v_no) OR lower(v_no) = ANY(string_to_array(lower(legacy_no), ', '))
  ORDER BY id LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Invoice ini sudah ada di sistem dengan nomor %.', v_used
      USING ERRCODE = 'P0014', COLUMN = 'invoiceNo';
  END IF;
  -- Later notes still need their number.
  v_parts := regexp_match(v_no, '^INV-([0-9]{5,})/GNS/([IVX]+)/([0-9]{4})');
  IF v_parts IS NOT NULL AND v_parts[3]::INT >= EXTRACT(YEAR FROM CURRENT_DATE) AND (
       v_parts[1]::NUMERIC > COALESCE((SELECT last_seq FROM doc_counters
                                       WHERE doc_type = 'DN' AND year = v_parts[3]::INT), 0)
       OR EXISTS (SELECT 1 FROM purchase_orders
                  WHERE delivery_note_number = format('DN-%s/GNS/%s/%s', v_parts[1], v_parts[2], v_parts[3]))) THEN
    RAISE EXCEPTION 'Nomor ini dipakai sistem untuk PO yang belum ditagih. Cek nomor invoicenya.'
      USING ERRCODE = 'P0014', COLUMN = 'invoiceNo';
  END IF;
  IF p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal invoice tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'invoiceDate';
  END IF;
  IF p_due < p_date THEN
    RAISE EXCEPTION 'Jatuh tempo tidak boleh sebelum tanggal invoice.'
      USING ERRCODE = 'P0014', COLUMN = 'dueDate';
  END IF;
  IF p_total IS NULL OR p_total <= 0 THEN
    RAISE EXCEPTION 'Total tagihan harus lebih dari 0.'
      USING ERRCODE = 'P0014', COLUMN = 'total';
  END IF;
  -- No DPP, so revenue skips it.
  INSERT INTO invoices (invoice_no, company_client_id, buyer_name, buyer_npwp, buyer_address, contact_id,
                        invoice_date, due_date, subtotal, dpp, dpp_nilai_lain, ppn_amount, total,
                        status, ppn_enabled, shipping_ppn, created_by, updated_by)
  VALUES (v_no, p_client_id, v_cc.name, v_cc.npwp, v_cc.address,
          (SELECT id FROM company_contacts WHERE company_id = p_client_id AND is_active ORDER BY id LIMIT 1),
          p_date, COALESCE(p_due, p_date + 30), 0, 0, 0, 0, p_total, 'sent', FALSE, FALSE, p_user_id, p_user_id)
  RETURNING id INTO v_id;
  INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, changed_by)
  VALUES (v_id, 'draft', 'sent', 'Invoice lama dicatat manual', p_user_id);
  RETURN v_id;
END;
$function$
