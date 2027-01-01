-- Canonical current body of fn_change_invoice_status (deployed by migration 00151).
CREATE OR REPLACE FUNCTION public.fn_change_invoice_status(p_invoice_id bigint, p_target text, p_user_id bigint, p_note text DEFAULT NULL::text, p_proof_key text DEFAULT NULL::text, p_paid_date date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_current VARCHAR(20);
  v_po_id   BIGINT;
  v_inv_day DATE;
  v_paid_at TIMESTAMPTZ;
  v_paid    DATE := COALESCE(p_paid_date, CURRENT_DATE);
  v_note    TEXT := NULLIF(btrim(p_note), '');
  v_proof   TEXT := NULLIF(btrim(p_proof_key), '');
  v_allowed BOOLEAN := FALSE;
  v_no      TEXT;
  v_buyer   TEXT;
  v_due     NUMERIC;
BEGIN
  SELECT status, po_id, invoice_date, paid_at, invoice_no, COALESCE(buyer_name, ''), COALESCE(total, 0)
    INTO v_current, v_po_id, v_inv_day, v_paid_at, v_no, v_buyer, v_due
  FROM invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  -- Invoice then PO, as fn_replace_invoice.
  IF v_po_id IS NOT NULL THEN
    PERFORM 1 FROM purchase_orders WHERE id = v_po_id FOR UPDATE;
  END IF;

  IF p_target NOT IN ('draft','sent','paid','overdue','cancelled') THEN
    RAISE EXCEPTION 'Status invoice tidak dikenal.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_paid_date IS NOT NULL AND p_target <> 'paid' THEN
    RAISE EXCEPTION 'Tanggal pembayaran hanya diisi saat invoice ditandai Dibayar.'
      USING ERRCODE = 'P0014', COLUMN = 'paidDate';
  END IF;

  IF v_current = p_target THEN
    -- A proof is stored only by the paid move itself.
    IF p_target = 'paid' AND v_proof IS NOT NULL THEN
      RAISE EXCEPTION 'Invoice sudah ditandai Dibayar. Muat ulang halaman. Bukti pembayaran tidak tersimpan.'
        USING ERRCODE = 'P0012';
    END IF;
    -- A retry with the stored date is a no-op.
    IF p_target = 'paid' AND p_paid_date IS NOT NULL
       AND p_paid_date IS DISTINCT FROM v_paid_at::date THEN
      RAISE EXCEPTION 'Invoice sudah ditandai Dibayar. Muat ulang halaman. Tanggal pembayaran tidak tersimpan.'
        USING ERRCODE = 'P0012';
    END IF;
    RETURN;
  END IF;

  -- Mirrored by invoices.Transitions.
  IF v_current = 'draft' AND p_target IN ('sent','cancelled') THEN
    v_allowed := TRUE;
  END IF;
  IF v_current IN ('sent','overdue') AND p_target IN ('paid','cancelled') THEN
    v_allowed := TRUE;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Perubahan status invoice ini tidak diizinkan.'
      USING ERRCODE = 'P0012';
  END IF;

  IF p_target = 'cancelled' AND v_note IS NULL THEN
    RAISE EXCEPTION 'Alasan pembatalan invoice wajib diisi.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_target = 'cancelled' AND v_po_id IS NULL THEN
    RAISE EXCEPTION 'Invoice tanpa PO tidak dapat dibatalkan karena invoice penggantinya tidak dapat diterbitkan.'
      USING ERRCODE = 'P0012';
  END IF;

  IF p_target = 'cancelled' AND EXISTS (SELECT 1 FROM cash_entries WHERE invoice_id = p_invoice_id) THEN
    RAISE EXCEPTION 'Invoice ini sudah menerima pembayaran. Hapus pembayarannya dulu sebelum membatalkan.'
      USING ERRCODE = 'P0012';
  END IF;

  IF v_proof IS NOT NULL AND p_target <> 'paid' THEN
    RAISE EXCEPTION 'Bukti pembayaran hanya dapat dilampirkan saat invoice ditandai Dibayar.'
      USING ERRCODE = 'P0014';
  END IF;

  -- The key must address this invoice's payment folder, never its
  -- attachment or another invoice's upload.
  IF v_proof IS NOT NULL
     AND NOT starts_with(v_proof, 'invoices/' || p_invoice_id || '/payment/') THEN
    RAISE EXCEPTION 'Berkas bukti pembayaran tidak dikenali. Unggah ulang berkasnya lalu simpan kembali.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Paid on a WIB day, never ahead or before issue.
  IF p_target = 'paid' AND v_paid > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal pembayaran tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'paidDate';
  END IF;
  IF p_target = 'paid' AND v_paid < v_inv_day THEN
    RAISE EXCEPTION 'Tanggal pembayaran tidak boleh sebelum tanggal invoice.'
      USING ERRCODE = 'P0014', COLUMN = 'paidDate';
  END IF;

  -- Own statement, sees payments waited for.
  v_due := v_due - fn_invoice_settled_amount(p_invoice_id);
  -- The rest reaches the default account.
  IF p_target = 'paid' AND v_due > 0 THEN
    PERFORM fn_cash_record(NULL, v_paid, 'in', 'Pembayaran Invoice', v_due,
                           left(BTRIM('Pembayaran ' || v_no || ' ' || v_buyer), 500),
                           p_invoice_id, NULL, 0, NULL, v_proof, p_user_id);
  END IF;

  UPDATE invoices
  SET status            = p_target,
      paid_at           = CASE WHEN p_target = 'paid' THEN v_paid::timestamp AT TIME ZONE 'Asia/Jakarta' ELSE paid_at END,
      payment_proof_key = CASE WHEN p_target = 'paid' THEN v_proof ELSE payment_proof_key END,
      updated_by        = p_user_id
  WHERE id = p_invoice_id;

  INSERT INTO invoice_status_history
    (invoice_id, from_status, to_status, note, payment_proof_key, changed_by)
  VALUES
    (p_invoice_id, v_current, p_target, v_note, v_proof, p_user_id);
END;
$function$
