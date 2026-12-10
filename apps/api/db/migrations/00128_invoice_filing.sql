-- +goose Up
-- 00128 INVOICE FILING
-- An invoice records when it first went to Coretax
-- (coretax_exported_at), a draft is never Terlambat, payment terms give
-- their day count wherever the text names it (working days counted as
-- calendar days), marking Lunas takes the payment date, and the
-- attachment of a paid or cancelled invoice stays as filed. Filed due
-- dates are not restated.

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS coretax_exported_at timestamptz;

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_effective_status(p_status text, p_due_date date)
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  SELECT CASE
           WHEN p_status = 'overdue'
             OR (p_status = 'sent' AND p_due_date < CURRENT_DATE)
           THEN 'overdue'
           ELSE p_status
         END
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_terms_days(p_terms text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  -- First count after Net or before a day word.
  SELECT CASE WHEN d.n BETWEEN 1 AND 365 THEN d.n END
  FROM (
    SELECT CASE
             WHEN COALESCE(m[2], m[3], m[5], m[6]) IS NOT NULL
             THEN ceil(COALESCE(m[1], m[4])::numeric * 7 / 5)::int
             ELSE COALESCE(m[1], m[4])::int
           END AS n
    FROM (
      SELECT regexp_match(lower(p_terms),
        '\mnet\s*(\d{1,4})(?![0-9])(?:\s*(working|business)?\s*(?:days?|hari)\M(\s+kerja\M)?)?'
        || '|(?<![0-9])(\d{1,4})\s*(working\s+|business\s+)?(?:days?|hari)\M(\s+kerja\M)?') AS m
    ) r
  ) d
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_awaits_replacement(p_invoice_id bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  -- Newest cancelled invoice of a delivered PO without a live one.
  SELECT EXISTS (
    SELECT 1
    FROM invoices i
    JOIN purchase_orders po ON po.id = i.po_id
    WHERE i.id = p_invoice_id
      AND i.status = 'cancelled'
      AND po.status = 'DELIVERED'
      AND NOT EXISTS (SELECT 1 FROM invoices rb WHERE rb.replaces_invoice_id = i.id)
      AND NOT EXISTS (
        SELECT 1 FROM invoices live
        WHERE live.po_id = i.po_id AND live.status <> 'cancelled'
      )
  )
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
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
$function$;
-- +goose StatementEnd

DROP FUNCTION IF EXISTS public.fn_change_invoice_status(bigint, text, bigint, text, text);

-- +goose StatementBegin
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
BEGIN
  SELECT status, po_id, invoice_date, paid_at
    INTO v_current, v_po_id, v_inv_day, v_paid_at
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
$function$;
-- +goose StatementEnd

-- +goose Down
DROP FUNCTION IF EXISTS public.fn_change_invoice_status(bigint, text, bigint, text, text, date);
DROP FUNCTION IF EXISTS public.fn_update_invoice_attachment(bigint, text, bigint);
DROP FUNCTION IF EXISTS public.fn_invoice_awaits_replacement(bigint);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_change_invoice_status(p_invoice_id bigint, p_target text, p_user_id bigint, p_note text DEFAULT NULL::text, p_proof_key text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_current VARCHAR(20);
  v_po_id   BIGINT;
  v_note    TEXT := NULLIF(btrim(p_note), '');
  v_proof   TEXT := NULLIF(btrim(p_proof_key), '');
  v_allowed BOOLEAN := FALSE;
BEGIN
  SELECT status, po_id INTO v_current, v_po_id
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

  IF v_current = p_target THEN
    -- A proof is stored only by the paid move itself.
    IF p_target = 'paid' AND v_proof IS NOT NULL THEN
      RAISE EXCEPTION 'Invoice sudah ditandai Dibayar. Muat ulang halaman. Bukti pembayaran tidak tersimpan.'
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

  UPDATE invoices
  SET status            = p_target,
      paid_at           = CASE WHEN p_target = 'paid' THEN NOW() ELSE paid_at END,
      payment_proof_key = CASE WHEN p_target = 'paid' THEN v_proof ELSE payment_proof_key END,
      updated_by        = p_user_id
  WHERE id = p_invoice_id;

  INSERT INTO invoice_status_history
    (invoice_id, from_status, to_status, note, payment_proof_key, changed_by)
  VALUES
    (p_invoice_id, v_current, p_target, v_note, v_proof, p_user_id);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_effective_status(p_status text, p_due_date date)
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  SELECT CASE
           WHEN p_status = 'overdue'
             OR (p_status IN ('draft', 'sent') AND p_due_date < CURRENT_DATE)
           THEN 'overdue'
           ELSE p_status
         END
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_terms_days(p_terms text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE WHEN m.n BETWEEN 1 AND 365 THEN m.n END
  FROM (
    SELECT substring(lower(btrim(p_terms)) FROM '^(?:net\s*)?(\d{1,3})\s*(?:days?|hari)$')::int AS n
  ) m
$function$;
-- +goose StatementEnd

ALTER TABLE invoices DROP COLUMN IF EXISTS coretax_exported_at;
