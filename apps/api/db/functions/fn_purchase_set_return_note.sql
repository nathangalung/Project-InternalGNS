-- Canonical current body of fn_purchase_set_return_note (deployed by migration 00169).
CREATE OR REPLACE FUNCTION public.fn_purchase_set_return_note(p_purchase_id bigint, p_if_match integer, p_po_id bigint, p_ppn numeric, p_note_no text, p_note_date date, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_p    purchases%ROWTYPE;
  v_no   TEXT := NULLIF(BTRIM(p_note_no), '');
  v_left NUMERIC;
BEGIN
  SELECT * INTO v_p FROM purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM purchase_returns pr JOIN purchase_lines pl ON pl.id = pr.purchase_line_id
                              WHERE pl.purchase_id = p_purchase_id AND pr.po_id = p_po_id) THEN
    RAISE EXCEPTION 'Retur tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_p.row_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF v_p.status = 'cancelled' THEN
    RAISE EXCEPTION 'Pembelian yang dibatalkan tidak punya nota retur.'
      USING ERRCODE = 'P0013';
  END IF;
  IF (v_no IS NULL) <> (p_note_date IS NULL) THEN
    RAISE EXCEPTION 'Isi nomor dan tanggal nota retur, atau kosongkan keduanya.'
      USING ERRCODE = 'P0014', COLUMN = 'noteNo';
  END IF;
  IF v_no IS NULL THEN
    DELETE FROM purchase_return_notes WHERE purchase_id = p_purchase_id AND po_id = p_po_id;
  ELSE
    IF v_p.tax_invoice_no IS NULL THEN
      RAISE EXCEPTION 'Isi faktur pajak pembelian ini dulu.'
        USING ERRCODE = 'P0014', COLUMN = 'noteNo';
    END IF;
    IF p_note_date > CURRENT_DATE THEN
      RAISE EXCEPTION 'Tanggal nota retur tidak boleh setelah hari ini.'
        USING ERRCODE = 'P0014', COLUMN = 'noteDate';
    END IF;
    IF p_note_date < v_p.tax_invoice_date THEN
      RAISE EXCEPTION 'Tanggal nota retur tidak boleh sebelum tanggal faktur pajaknya.'
        USING ERRCODE = 'P0014', COLUMN = 'noteDate';
    END IF;
    v_left := v_p.ppn_amount - COALESCE((SELECT SUM(ppn_amount) FROM purchase_return_notes
                                         WHERE purchase_id = p_purchase_id AND po_id <> p_po_id), 0);
    IF COALESCE(p_ppn, 0) <= 0 THEN
      RAISE EXCEPTION 'Isi PPN sesuai nota returnya.'
        USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
    END IF;
    IF p_ppn > v_left THEN
      RAISE EXCEPTION 'PPN nota retur paling banyak %, sisa PPN faktur pembelian ini.', fn_rupiah_text(v_left)
        USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
    END IF;
    INSERT INTO purchase_return_notes (purchase_id, po_id, note_no, note_date, ppn_amount, created_by)
    VALUES (p_purchase_id, p_po_id, v_no, p_note_date, p_ppn, p_user_id)
    ON CONFLICT (purchase_id, po_id) DO UPDATE
      SET note_no = EXCLUDED.note_no, note_date = EXCLUDED.note_date, ppn_amount = EXCLUDED.ppn_amount;
  END IF;
  -- The trigger bumps row_version.
  UPDATE purchases SET updated_by = p_user_id WHERE id = p_purchase_id;
END;
$function$
