-- +goose Up
-- Money: accounts, payments, nota tax.
CREATE TABLE bank_accounts (
  id              BIGSERIAL PRIMARY KEY,
  name            VARCHAR(60)   NOT NULL CHECK (BTRIM(name) <> ''),
  account_no      VARCHAR(40)   CHECK (BTRIM(account_no) <> ''),
  opening_balance NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (opening_balance <> 'NaN'),
  opening_date    DATE          NOT NULL,
  is_active       BOOLEAN       NOT NULL DEFAULT TRUE,
  row_version     INT           NOT NULL DEFAULT 0,
  -- NULL on the one made here.
  created_by      BIGINT REFERENCES users(id) ON DELETE RESTRICT,
  updated_by      BIGINT REFERENCES users(id) ON DELETE RESTRICT,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_bank_accounts_name ON bank_accounts (lower(name));
CREATE TRIGGER trg_bank_accounts_updated_at BEFORE UPDATE ON bank_accounts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
INSERT INTO bank_accounts (name, opening_date)
SELECT 'Rekening Utama', LEAST(CURRENT_DATE, MIN(entry_date)) FROM cash_entries;

-- One ledger, a payment is an entry.
ALTER TABLE cash_entries DISABLE TRIGGER USER;
ALTER TABLE cash_entries
  ADD COLUMN account_id  BIGINT REFERENCES bank_accounts(id) ON DELETE RESTRICT,
  ADD COLUMN invoice_id  BIGINT REFERENCES invoices(id) ON DELETE RESTRICT,
  ADD COLUMN purchase_id BIGINT REFERENCES purchases(id) ON DELETE RESTRICT,
  ADD COLUMN pph_amount  NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (pph_amount >= 0 AND pph_amount <> 'NaN'),
  ADD COLUMN pph_doc_no  VARCHAR(60) CHECK (BTRIM(pph_doc_no) <> ''),
  ADD COLUMN proof_key   TEXT;
UPDATE cash_entries SET account_id = (SELECT id FROM bank_accounts);
ALTER TABLE cash_entries
  ALTER COLUMN account_id SET NOT NULL,
  ADD CONSTRAINT cash_entries_one_document CHECK (invoice_id IS NULL OR purchase_id IS NULL),
  ADD CONSTRAINT cash_entries_invoice_in CHECK (invoice_id IS NULL OR direction = 'in'),
  ADD CONSTRAINT cash_entries_pph CHECK (invoice_id IS NOT NULL OR (pph_amount = 0 AND pph_doc_no IS NULL)),
  -- PPh alone can settle the rest.
  DROP CONSTRAINT cash_entries_amount_check,
  ADD CONSTRAINT cash_entries_amount_check CHECK (amount >= 0 AND amount + pph_amount > 0);
ALTER TABLE cash_entries ENABLE TRIGGER USER;
CREATE INDEX idx_cash_entries_account  ON cash_entries (account_id, entry_date);
CREATE INDEX idx_cash_entries_invoice  ON cash_entries (invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX idx_cash_entries_purchase ON cash_entries (purchase_id) WHERE purchase_id IS NOT NULL;

-- Nota prices are before PPN.
ALTER TABLE purchases
  ADD COLUMN ppn_amount  NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (ppn_amount >= 0 AND ppn_amount <> 'NaN'),
  ADD COLUMN faktur_no   VARCHAR(40) CHECK (BTRIM(faktur_no) <> ''),
  ADD COLUMN faktur_date DATE,
  ADD CONSTRAINT purchases_faktur_shape CHECK ((faktur_no IS NULL) = (faktur_date IS NULL));

DROP FUNCTION fn_purchase_save(bigint, integer, bigint, bigint, date, text, numeric, text, jsonb, date);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_rupiah_text(p_amount numeric)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  -- Written as the web writes it.
  SELECT CASE WHEN p_amount < 0 THEN '-' ELSE '' END || 'Rp'
    || replace(translate(to_char(ABS(p_amount), 'FM999,999,999,999,990.00'), ',.', '.,'), ',00', '');
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_settled(p_invoice_id bigint)
 RETURNS numeric
 LANGUAGE sql
 STABLE
AS $function$
  -- Withheld PPh settles too.
  SELECT COALESCE(SUM(amount + pph_amount), 0) FROM cash_entries WHERE invoice_id = p_invoice_id;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_balance(p_purchase_id bigint, OUT total numeric, OUT paid numeric, OUT due numeric)
 LANGUAGE sql
 STABLE
AS $function$
  -- Negative due, the vendor owes us.
  SELECT t.total, c.paid, CASE WHEN t.status = 'cancelled' THEN 0 ELSE t.total END - c.paid
  FROM (SELECT p.status, p.shipping_cost + p.ppn_amount
               + COALESCE((SELECT SUM(line_total) FROM purchase_lines WHERE purchase_id = p.id), 0) AS total
        FROM purchases p WHERE p.id = p_purchase_id) t,
       (SELECT COALESCE(SUM(CASE direction WHEN 'out' THEN amount ELSE -amount END), 0) AS paid
        FROM cash_entries WHERE purchase_id = p_purchase_id) c;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_cash_account(p_id bigint, p_kept bigint DEFAULT NULL::bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id BIGINT;
BEGIN
  -- None named, the oldest active one.
  SELECT id INTO v_id FROM bank_accounts
  WHERE CASE WHEN p_id IS NULL THEN is_active ELSE id = p_id AND (is_active OR id = p_kept) END
  ORDER BY id LIMIT 1
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rekening tidak ditemukan atau sudah nonaktif. Pilih rekening lain.'
      USING ERRCODE = 'P0014', COLUMN = 'accountId';
  END IF;
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_bank_account_save(p_id bigint, p_if_match integer, p_name text, p_account_no text, p_opening_balance numeric, p_opening_date date, p_is_active boolean, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id      BIGINT;
  v_version INT;
BEGIN
  -- Name and last-active checks race otherwise.
  LOCK TABLE bank_accounts IN SHARE ROW EXCLUSIVE MODE;
  IF p_id IS NOT NULL THEN
    SELECT row_version INTO v_version FROM bank_accounts WHERE id = p_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Rekening tidak ditemukan. Muat ulang halaman.'
        USING ERRCODE = 'P0011';
    END IF;
    IF v_version <> p_if_match THEN
      RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
        USING ERRCODE = 'P0010';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM bank_accounts WHERE lower(name) = lower(BTRIM(p_name)) AND id IS DISTINCT FROM p_id) THEN
    RAISE EXCEPTION 'Nama rekening ini sudah dipakai.'
      USING ERRCODE = 'P0014', COLUMN = 'name';
  END IF;
  IF NOT p_is_active AND NOT EXISTS (SELECT 1 FROM bank_accounts WHERE is_active AND id IS DISTINCT FROM p_id) THEN
    RAISE EXCEPTION 'Minimal satu rekening harus tetap aktif.'
      USING ERRCODE = 'P0014', COLUMN = 'isActive';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO bank_accounts (name, account_no, opening_balance, opening_date, is_active, created_by, updated_by)
    VALUES (BTRIM(p_name), NULLIF(BTRIM(p_account_no), ''), p_opening_balance, p_opening_date, p_is_active, p_user_id, p_user_id)
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;
  UPDATE bank_accounts
  SET name = BTRIM(p_name), account_no = NULLIF(BTRIM(p_account_no), ''), opening_balance = p_opening_balance,
      opening_date = p_opening_date, is_active = p_is_active, updated_by = p_user_id
  WHERE id = p_id;
  RETURN p_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_cash_values(p_entry cash_entries)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'entryDate', p_entry.entry_date::text, 'direction', p_entry.direction, 'category', p_entry.category,
    'amount', p_entry.amount::text, 'description', p_entry.description,
    'accountName', (SELECT name FROM bank_accounts WHERE id = p_entry.account_id),
    'pphAmount', NULLIF(p_entry.pph_amount, 0)::text, 'pphDocNo', p_entry.pph_doc_no));
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_cash_record(p_account_id bigint, p_date date, p_direction text, p_category text, p_amount numeric, p_description text, p_invoice_id bigint, p_purchase_id bigint, p_pph numeric, p_pph_doc text, p_proof_key text, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_row cash_entries;
BEGIN
  INSERT INTO cash_entries (account_id, entry_date, direction, category, amount, description,
                            invoice_id, purchase_id, pph_amount, pph_doc_no, proof_key, created_by, updated_by)
  VALUES (fn_cash_account(p_account_id), p_date, p_direction, p_category, p_amount, p_description,
          p_invoice_id, p_purchase_id, COALESCE(p_pph, 0), NULLIF(BTRIM(p_pph_doc), ''), p_proof_key, p_user_id, p_user_id)
  RETURNING * INTO v_row;
  INSERT INTO cash_entry_history (entry_id, action, after, changed_by)
  VALUES (v_row.id, 'create', fn_cash_values(v_row), p_user_id);
  RETURN v_row.id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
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
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_pay(p_invoice_id bigint, p_if_match integer, p_account_id bigint, p_date date, p_amount numeric, p_pph numeric, p_pph_doc text, p_proof_key text, p_note text, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_inv  invoices;
  v_due  NUMERIC;
  v_id   BIGINT;
  v_key  TEXT := NULLIF(BTRIM(p_proof_key), '');
  v_note TEXT := NULLIF(BTRIM(p_note), '');
BEGIN
  SELECT * INTO v_inv FROM invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_inv.row_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF v_inv.status NOT IN ('sent', 'overdue') THEN
    RAISE EXCEPTION 'Pembayaran hanya dicatat untuk invoice yang sudah dikirim dan belum lunas.'
      USING ERRCODE = 'P0012';
  END IF;
  PERFORM fn_payment_check(p_date, p_amount, p_pph);
  IF p_date < v_inv.invoice_date THEN
    RAISE EXCEPTION 'Tanggal pembayaran tidak boleh sebelum tanggal invoice.'
      USING ERRCODE = 'P0014', COLUMN = 'entryDate';
  END IF;
  IF COALESCE(p_pph, 0) < 0 THEN
    RAISE EXCEPTION 'PPh tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'pphAmount';
  END IF;
  IF COALESCE(p_pph, 0) = 0 AND NULLIF(BTRIM(p_pph_doc), '') IS NOT NULL THEN
    RAISE EXCEPTION 'Isi jumlah PPh yang dipotong untuk bukti potong ini.'
      USING ERRCODE = 'P0014', COLUMN = 'pphAmount';
  END IF;
  v_due := COALESCE(v_inv.total, 0) - fn_invoice_settled(p_invoice_id);
  IF p_amount + COALESCE(p_pph, 0) > v_due THEN
    RAISE EXCEPTION 'Jumlah dan PPh melebihi sisa tagihan %.', fn_rupiah_text(v_due)
      USING ERRCODE = 'P0014', COLUMN = 'amount';
  END IF;
  IF v_key IS NOT NULL AND NOT starts_with(v_key, 'invoices/' || p_invoice_id || '/payment/') THEN
    RAISE EXCEPTION 'Berkas bukti pembayaran tidak dikenali. Unggah ulang berkasnya lalu simpan kembali.'
      USING ERRCODE = 'P0014';
  END IF;

  v_id := fn_cash_record(p_account_id, p_date, 'in', 'Pembayaran Invoice', p_amount,
                         left(COALESCE(v_note, BTRIM('Pembayaran ' || v_inv.invoice_no || ' ' || COALESCE(v_inv.buyer_name, ''))), 500),
                         p_invoice_id, NULL, p_pph, p_pph_doc, v_key, p_user_id);
  IF p_amount + COALESCE(p_pph, 0) = v_due THEN
    PERFORM fn_change_invoice_status(p_invoice_id, 'paid', p_user_id, v_note, v_key,
      (SELECT MAX(entry_date) FROM cash_entries WHERE invoice_id = p_invoice_id));
  ELSE
    -- The version read is spent.
    UPDATE invoices SET updated_by = p_user_id WHERE id = p_invoice_id;
  END IF;
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_payment_slip(p_invoice_id bigint, p_entry_id bigint, p_if_match integer, p_doc_no text, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_old cash_entries;
  v_new cash_entries;
  v_no  TEXT := NULLIF(BTRIM(p_doc_no), '');
BEGIN
  -- The slip often comes later.
  SELECT * INTO v_old FROM cash_entries WHERE id = p_entry_id AND invoice_id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pembayaran tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_old.row_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF v_old.pph_amount = 0 THEN
    RAISE EXCEPTION 'Pembayaran ini tidak punya potongan PPh.'
      USING ERRCODE = 'P0014', COLUMN = 'pphDocNo';
  END IF;
  IF v_no IS NOT DISTINCT FROM v_old.pph_doc_no THEN
    RETURN;
  END IF;
  UPDATE cash_entries SET pph_doc_no = v_no, updated_by = p_user_id WHERE id = p_entry_id RETURNING * INTO v_new;
  INSERT INTO cash_entry_history (entry_id, action, before, after, changed_by)
  VALUES (p_entry_id, 'update', fn_cash_values(v_old), fn_cash_values(v_new), p_user_id);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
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
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_cash_delete(p_entry_id bigint, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_row    cash_entries;
  v_status TEXT;
BEGIN
  SELECT * INTO v_row FROM cash_entries WHERE id = p_entry_id;
  -- Document before entry, as payments do.
  SELECT status INTO v_status FROM invoices WHERE id = v_row.invoice_id FOR UPDATE;
  PERFORM 1 FROM purchases WHERE id = v_row.purchase_id FOR UPDATE;
  DELETE FROM cash_entries WHERE id = p_entry_id RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Catatan kas tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  INSERT INTO cash_entry_history (entry_id, action, before, changed_by)
  VALUES (v_row.id, 'delete', fn_cash_values(v_row), p_user_id);

  IF v_row.invoice_id IS NOT NULL THEN
    UPDATE invoices
    SET status = CASE status WHEN 'paid' THEN 'sent' ELSE status END,
        paid_at = NULL, payment_proof_key = NULL, updated_by = p_user_id
    WHERE id = v_row.invoice_id;
    IF v_status = 'paid' THEN
      INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, changed_by)
      VALUES (v_row.invoice_id, 'paid', 'sent', 'Pembayaran ' || fn_rupiah_text(v_row.amount) || ' dihapus', p_user_id);
    END IF;
  END IF;
  UPDATE purchases SET updated_by = p_user_id WHERE id = v_row.purchase_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_set_tax(p_purchase_id bigint, p_if_match integer, p_ppn numeric, p_faktur_no text, p_faktur_date date, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_version INT;
  v_status  TEXT;
  v_no      TEXT := NULLIF(BTRIM(p_faktur_no), '');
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
  IF (v_no IS NULL) <> (p_faktur_date IS NULL) THEN
    RAISE EXCEPTION 'Isi nomor dan tanggal faktur pajak, atau kosongkan keduanya.'
      USING ERRCODE = 'P0014', COLUMN = 'fakturNo';
  END IF;
  IF p_faktur_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal faktur pajak tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'fakturDate';
  END IF;
  IF p_faktur_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal faktur pajak terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'fakturDate';
  END IF;
  IF v_no IS NOT NULL AND COALESCE(p_ppn, 0) = 0 THEN
    RAISE EXCEPTION 'Isi PPN sesuai faktur pajaknya.'
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
  END IF;
  UPDATE purchases SET ppn_amount = COALESCE(p_ppn, 0), faktur_no = v_no, faktur_date = p_faktur_date,
                       updated_by = p_user_id
  WHERE id = p_purchase_id;
END;
$function$;
-- +goose StatementEnd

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
  v_due := v_due - fn_invoice_settled(p_invoice_id);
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
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_save(p_id bigint, p_if_match integer, p_user_id bigint, p_vendor_id bigint, p_date date, p_receipt_no text, p_shipping_cost numeric, p_notes text, p_lines jsonb, p_expected_date date, p_ppn_amount numeric DEFAULT 0)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id      BIGINT := p_id;
  v_status  TEXT;
  v_version INT;
  v_vendor  BIGINT;
  v_ppn     NUMERIC;
  v_faktur  TEXT;
  v_receipt TEXT := NULLIF(BTRIM(p_receipt_no), '');
  v_n       INT := CASE jsonb_typeof(p_lines) WHEN 'array' THEN jsonb_array_length(p_lines) ELSE 0 END;
  v_line    JSONB;
  v_i       INT;
  v_item    BIGINT;
  v_unit    SMALLINT;
  v_qty     NUMERIC;
  v_price   NUMERIC;
  v_po_item BIGINT;
  v_kind    TEXT;
  r         RECORD;
BEGIN
  IF v_id IS NOT NULL THEN
    SELECT status, row_version, vendor_id, ppn_amount, faktur_no INTO v_status, v_version, v_vendor, v_ppn, v_faktur
    FROM purchases WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
        USING ERRCODE = 'P0011';
    END IF;
    IF v_version <> p_if_match THEN
      RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
        USING ERRCODE = 'P0010';
    END IF;
    IF v_status NOT IN ('ordered', 'shipped') THEN
      RAISE EXCEPTION 'Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah.'
        USING ERRCODE = 'P0013';
    END IF;
    -- Filed tax and paid money stay.
    IF v_faktur IS NOT NULL AND (p_vendor_id IS DISTINCT FROM v_vendor OR COALESCE(p_ppn_amount, 0) <> v_ppn) THEN
      RAISE EXCEPTION 'Pembelian ini sudah punya faktur pajak. Minta Kepala Keuangan mengosongkan fakturnya dulu.'
        USING ERRCODE = 'P0014',
              COLUMN = CASE WHEN p_vendor_id IS DISTINCT FROM v_vendor THEN 'vendorId' ELSE 'ppnAmount' END;
    END IF;
    IF p_vendor_id IS DISTINCT FROM v_vendor AND EXISTS (SELECT 1 FROM cash_entries WHERE purchase_id = v_id) THEN
      RAISE EXCEPTION 'Pembelian ini sudah dibayar ke vendor sebelumnya. Vendornya tidak bisa diganti.'
        USING ERRCODE = 'P0014', COLUMN = 'vendorId';
    END IF;
  END IF;
  IF v_receipt IS NOT NULL AND EXISTS (
       SELECT 1 FROM purchases
       WHERE vendor_id = p_vendor_id AND lower(receipt_no) = lower(v_receipt)
         AND status <> 'cancelled' AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'Nomor nota ini sudah dicatat untuk vendor yang sama.'
      USING ERRCODE = 'P0014', COLUMN = 'receiptNo';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND is_active) THEN
    RAISE EXCEPTION 'Vendor tidak ditemukan atau sudah nonaktif. Pilih vendor lain.'
      USING ERRCODE = 'P0014', COLUMN = 'vendorId';
  END IF;
  IF p_date IS NULL OR p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal pembelian tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal pembelian terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_expected_date < p_date THEN
    RAISE EXCEPTION 'Perkiraan tiba tidak boleh sebelum tanggal pembelian.'
      USING ERRCODE = 'P0014', COLUMN = 'expectedDate';
  END IF;
  IF COALESCE(p_shipping_cost, 0) < 0 THEN
    RAISE EXCEPTION 'Ongkir tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'shippingCost';
  END IF;
  IF COALESCE(p_ppn_amount, 0) < 0 THEN
    RAISE EXCEPTION 'PPN tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
  END IF;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Isi minimal satu baris pembelian.'
      USING ERRCODE = 'P0014', COLUMN = 'lines';
  END IF;
  IF v_n > 200 THEN
    RAISE EXCEPTION 'Satu pembelian paling banyak 200 baris.'
      USING ERRCODE = 'P0014', COLUMN = 'lines';
  END IF;

  -- POs before lines, id order.
  PERFORM 1 FROM purchase_orders
  WHERE id IN (SELECT pi.po_id FROM purchase_order_items pi
               WHERE pi.id IN (SELECT NULLIF(e->>'poItemId', '')::BIGINT FROM jsonb_array_elements(p_lines) e))
  ORDER BY id FOR SHARE;

  IF v_id IS NULL THEN
    INSERT INTO purchases (purchase_no, vendor_id, purchase_date, receipt_no, shipping_cost, ppn_amount, notes, expected_date, created_by, updated_by)
    VALUES (fn_next_doc_no('PB'), p_vendor_id, p_date, v_receipt, COALESCE(p_shipping_cost, 0),
            COALESCE(p_ppn_amount, 0), NULLIF(BTRIM(p_notes), ''), p_expected_date, p_user_id, p_user_id)
    RETURNING id INTO v_id;
    INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
    VALUES (v_id, NULL, 'ordered', 'Pembelian dibuat', p_user_id);
  ELSE
    UPDATE purchases
       SET vendor_id = p_vendor_id, purchase_date = p_date, receipt_no = v_receipt,
           shipping_cost = COALESCE(p_shipping_cost, 0), ppn_amount = COALESCE(p_ppn_amount, 0), notes = NULLIF(BTRIM(p_notes), ''),
           expected_date = p_expected_date, updated_by = p_user_id
     WHERE id = v_id;
    DELETE FROM purchase_lines WHERE purchase_id = v_id;
  END IF;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_line := p_lines->v_i;
    v_item := NULLIF(v_line->>'itemId', '')::BIGINT;
    v_unit := NULLIF(v_line->>'unitId', '')::SMALLINT;
    v_qty := NULLIF(v_line->>'qty', '')::NUMERIC;
    v_price := NULLIF(v_line->>'unitPrice', '')::NUMERIC;
    v_po_item := NULLIF(v_line->>'poItemId', '')::BIGINT;
    SELECT kind INTO v_kind FROM items WHERE id = v_item AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produk tidak ditemukan atau sudah nonaktif.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].itemId', v_i);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM units WHERE id = v_unit) THEN
      RAISE EXCEPTION 'Satuan tidak ditemukan. Pilih satuan lain.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitId', v_i);
    END IF;
    PERFORM fn_refuse_retired_unit(v_unit, NULL, format('lines[%s].unitId', v_i));
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Jumlah harus lebih dari 0.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].qty', v_i);
    END IF;
    IF v_price IS NULL OR v_price < 0 THEN
      RAISE EXCEPTION 'Harga satuan tidak boleh negatif.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitPrice', v_i);
    END IF;
    IF v_po_item IS NULL THEN
      IF v_kind <> 'goods' THEN
        RAISE EXCEPTION 'Jasa dan Pengiriman tidak bisa masuk stok. Pilih baris PO-nya.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
    ELSE
      SELECT pi.item_type, pi.offered_item_id, pi.unit_id, u.code AS unit_code, po.status,
             EXISTS (SELECT 1 FROM fn_po_billed_lines(pi.po_id) b WHERE b.line_id = pi.id) AS billed
        INTO r
      FROM purchase_order_items pi
      JOIN purchase_orders po ON po.id = pi.po_id
      LEFT JOIN units u ON u.id = pi.unit_id
      WHERE pi.id = v_po_item;
      IF NOT FOUND OR r.item_type <> 'product' OR r.status = 'CANCELLED' THEN
        RAISE EXCEPTION 'PO ini sudah dibatalkan atau barisnya sudah dihapus. Pilih Stok atau baris PO lain.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF r.unit_id IS NULL OR r.offered_item_id IS NULL THEN
        RAISE EXCEPTION 'Baris PO ini belum punya produk atau satuan. Lengkapi lewat Ubah PO.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF r.offered_item_id <> v_item OR r.unit_id <> v_unit THEN
        RAISE EXCEPTION 'Produk dan satuan harus sama dengan baris PO (%).', r.unit_code
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF NOT r.billed THEN
        RAISE EXCEPTION 'Baris ini ditagih lewat PO jasanya sendiri. Catat pembeliannya di PO itu.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
    END IF;
    INSERT INTO purchase_lines (purchase_id, item_id, unit_id, qty, unit_price, po_item_id, po_qty)
    VALUES (v_id, v_item, v_unit, v_qty, v_price, v_po_item, CASE WHEN v_po_item IS NOT NULL THEN v_qty END);
  END LOOP;

  -- Link only, receive prices.
  PERFORM fn_link_vendor_item(p_vendor_id, l.item_id, 0, p_user_id)
  FROM (SELECT DISTINCT item_id FROM purchase_lines WHERE purchase_id = v_id ORDER BY item_id) l;
  PERFORM fn_purchase_spread_shipping(v_id);
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

-- Open invoices, what clients still owe.
CREATE VIEW v_receivables AS
SELECT i.id AS invoice_id, i.quotation_id, i.invoice_no, i.company_client_id, i.buyer_name AS client_name,
       i.invoice_date, i.due_date, t.total, s.settled AS paid, t.total - s.settled AS due,
       CASE WHEN t.total > s.settled THEN GREATEST(CURRENT_DATE - i.due_date, 0) ELSE 0 END AS days_late,
       CASE WHEN s.settled = 0 THEN 'unpaid' ELSE 'partial' END AS state, i.row_version
FROM invoices i
CROSS JOIN LATERAL (SELECT fn_invoice_settled(i.id) AS settled) s
CROSS JOIN LATERAL (SELECT COALESCE(i.total, 0) AS total) t
WHERE i.status IN ('sent', 'overdue');

-- Notas owed, due 30 days on.
CREATE VIEW v_payables AS
SELECT p.id AS purchase_id, p.purchase_no, p.receipt_no, p.vendor_id, v.name AS vendor_name, p.purchase_date,
       p.purchase_date + 30 AS due_date, p.status, b.total, p.ppn_amount, p.faktur_no, p.faktur_date,
       b.paid, b.due, CASE WHEN b.due > 0 THEN GREATEST(CURRENT_DATE - p.purchase_date - 30, 0) ELSE 0 END AS days_late,
       CASE WHEN b.due < 0 THEN 'over' WHEN b.due = 0 THEN 'paid' WHEN b.paid = 0 THEN 'unpaid' ELSE 'partial' END AS state,
       p.receipt_object_key IS NOT NULL AS has_receipt, p.row_version
FROM purchases p
JOIN vendors v ON v.id = p.vendor_id
CROSS JOIN LATERAL fn_purchase_balance(p.id) b
WHERE p.status <> 'cancelled' OR b.due <> 0;

-- +goose Down
-- Payments would lose their document.
-- +goose StatementBegin
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cash_entries WHERE invoice_id IS NOT NULL OR purchase_id IS NOT NULL) THEN
    RAISE EXCEPTION 'cash_entries holds recorded payments, restore a backup instead';
  END IF;
END $$;
-- +goose StatementEnd
DROP VIEW v_payables;
DROP VIEW v_receivables;
DROP FUNCTION fn_purchase_save(bigint, integer, bigint, bigint, date, text, numeric, text, jsonb, date, numeric);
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

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_save(p_id bigint, p_if_match integer, p_user_id bigint, p_vendor_id bigint, p_date date, p_receipt_no text, p_shipping_cost numeric, p_notes text, p_lines jsonb, p_expected_date date)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id      BIGINT := p_id;
  v_status  TEXT;
  v_version INT;
  v_receipt TEXT := NULLIF(BTRIM(p_receipt_no), '');
  v_n       INT := CASE jsonb_typeof(p_lines) WHEN 'array' THEN jsonb_array_length(p_lines) ELSE 0 END;
  v_line    JSONB;
  v_i       INT;
  v_item    BIGINT;
  v_unit    SMALLINT;
  v_qty     NUMERIC;
  v_price   NUMERIC;
  v_po_item BIGINT;
  v_kind    TEXT;
  r         RECORD;
BEGIN
  IF v_id IS NOT NULL THEN
    SELECT status, row_version INTO v_status, v_version FROM purchases WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
        USING ERRCODE = 'P0011';
    END IF;
    IF v_version <> p_if_match THEN
      RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
        USING ERRCODE = 'P0010';
    END IF;
    IF v_status NOT IN ('ordered', 'shipped') THEN
      RAISE EXCEPTION 'Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah.'
        USING ERRCODE = 'P0013';
    END IF;
  END IF;
  IF v_receipt IS NOT NULL AND EXISTS (
       SELECT 1 FROM purchases
       WHERE vendor_id = p_vendor_id AND lower(receipt_no) = lower(v_receipt)
         AND status <> 'cancelled' AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'Nomor nota ini sudah dicatat untuk vendor yang sama.'
      USING ERRCODE = 'P0014', COLUMN = 'receiptNo';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND is_active) THEN
    RAISE EXCEPTION 'Vendor tidak ditemukan atau sudah nonaktif. Pilih vendor lain.'
      USING ERRCODE = 'P0014', COLUMN = 'vendorId';
  END IF;
  IF p_date IS NULL OR p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal pembelian tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal pembelian terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_expected_date < p_date THEN
    RAISE EXCEPTION 'Perkiraan tiba tidak boleh sebelum tanggal pembelian.'
      USING ERRCODE = 'P0014', COLUMN = 'expectedDate';
  END IF;
  IF COALESCE(p_shipping_cost, 0) < 0 THEN
    RAISE EXCEPTION 'Ongkir tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'shippingCost';
  END IF;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Isi minimal satu baris pembelian.'
      USING ERRCODE = 'P0014', COLUMN = 'lines';
  END IF;
  IF v_n > 200 THEN
    RAISE EXCEPTION 'Satu pembelian paling banyak 200 baris.'
      USING ERRCODE = 'P0014', COLUMN = 'lines';
  END IF;

  -- POs before lines, id order.
  PERFORM 1 FROM purchase_orders
  WHERE id IN (SELECT pi.po_id FROM purchase_order_items pi
               WHERE pi.id IN (SELECT NULLIF(e->>'poItemId', '')::BIGINT FROM jsonb_array_elements(p_lines) e))
  ORDER BY id FOR SHARE;

  IF v_id IS NULL THEN
    INSERT INTO purchases (purchase_no, vendor_id, purchase_date, receipt_no, shipping_cost, notes, expected_date, created_by, updated_by)
    VALUES (fn_next_doc_no('PB'), p_vendor_id, p_date, v_receipt, COALESCE(p_shipping_cost, 0),
            NULLIF(BTRIM(p_notes), ''), p_expected_date, p_user_id, p_user_id)
    RETURNING id INTO v_id;
    INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
    VALUES (v_id, NULL, 'ordered', 'Pembelian dibuat', p_user_id);
  ELSE
    UPDATE purchases
       SET vendor_id = p_vendor_id, purchase_date = p_date, receipt_no = v_receipt,
           shipping_cost = COALESCE(p_shipping_cost, 0), notes = NULLIF(BTRIM(p_notes), ''),
           expected_date = p_expected_date, updated_by = p_user_id
     WHERE id = v_id;
    DELETE FROM purchase_lines WHERE purchase_id = v_id;
  END IF;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_line := p_lines->v_i;
    v_item := NULLIF(v_line->>'itemId', '')::BIGINT;
    v_unit := NULLIF(v_line->>'unitId', '')::SMALLINT;
    v_qty := NULLIF(v_line->>'qty', '')::NUMERIC;
    v_price := NULLIF(v_line->>'unitPrice', '')::NUMERIC;
    v_po_item := NULLIF(v_line->>'poItemId', '')::BIGINT;
    SELECT kind INTO v_kind FROM items WHERE id = v_item AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produk tidak ditemukan atau sudah nonaktif.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].itemId', v_i);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM units WHERE id = v_unit) THEN
      RAISE EXCEPTION 'Satuan tidak ditemukan. Pilih satuan lain.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitId', v_i);
    END IF;
    PERFORM fn_refuse_retired_unit(v_unit, NULL, format('lines[%s].unitId', v_i));
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Jumlah harus lebih dari 0.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].qty', v_i);
    END IF;
    IF v_price IS NULL OR v_price < 0 THEN
      RAISE EXCEPTION 'Harga satuan tidak boleh negatif.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitPrice', v_i);
    END IF;
    IF v_po_item IS NULL THEN
      IF v_kind <> 'goods' THEN
        RAISE EXCEPTION 'Jasa dan Pengiriman tidak bisa masuk stok. Pilih baris PO-nya.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
    ELSE
      SELECT pi.item_type, pi.offered_item_id, pi.unit_id, u.code AS unit_code, po.status,
             EXISTS (SELECT 1 FROM fn_po_billed_lines(pi.po_id) b WHERE b.line_id = pi.id) AS billed
        INTO r
      FROM purchase_order_items pi
      JOIN purchase_orders po ON po.id = pi.po_id
      LEFT JOIN units u ON u.id = pi.unit_id
      WHERE pi.id = v_po_item;
      IF NOT FOUND OR r.item_type <> 'product' OR r.status = 'CANCELLED' THEN
        RAISE EXCEPTION 'PO ini sudah dibatalkan atau barisnya sudah dihapus. Pilih Stok atau baris PO lain.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF r.unit_id IS NULL OR r.offered_item_id IS NULL THEN
        RAISE EXCEPTION 'Baris PO ini belum punya produk atau satuan. Lengkapi lewat Ubah PO.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF r.offered_item_id <> v_item OR r.unit_id <> v_unit THEN
        RAISE EXCEPTION 'Produk dan satuan harus sama dengan baris PO (%).', r.unit_code
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF NOT r.billed THEN
        RAISE EXCEPTION 'Baris ini ditagih lewat PO jasanya sendiri. Catat pembeliannya di PO itu.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
    END IF;
    INSERT INTO purchase_lines (purchase_id, item_id, unit_id, qty, unit_price, po_item_id, po_qty)
    VALUES (v_id, v_item, v_unit, v_qty, v_price, v_po_item, CASE WHEN v_po_item IS NOT NULL THEN v_qty END);
  END LOOP;

  -- Link only, receive prices.
  PERFORM fn_link_vendor_item(p_vendor_id, l.item_id, 0, p_user_id)
  FROM (SELECT DISTINCT item_id FROM purchase_lines WHERE purchase_id = v_id ORDER BY item_id) l;
  PERFORM fn_purchase_spread_shipping(v_id);
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

DROP FUNCTION fn_purchase_set_tax(bigint, integer, numeric, text, date, bigint);
DROP FUNCTION fn_cash_delete(bigint, bigint);
DROP FUNCTION fn_purchase_pay(bigint, integer, bigint, date, text, numeric, text, bigint);
DROP FUNCTION fn_invoice_pay(bigint, integer, bigint, date, numeric, numeric, text, text, text, bigint);
DROP FUNCTION fn_payment_slip(bigint, bigint, integer, text, bigint);
DROP FUNCTION fn_payment_check(date, numeric, numeric);
DROP FUNCTION fn_cash_record(bigint, date, text, text, numeric, text, bigint, bigint, numeric, text, text, bigint);
DROP FUNCTION fn_cash_values(cash_entries);
DROP FUNCTION fn_bank_account_save(bigint, integer, text, text, numeric, date, boolean, bigint);
DROP FUNCTION fn_cash_account(bigint, bigint);
DROP FUNCTION fn_purchase_balance(bigint);
DROP FUNCTION fn_invoice_settled(bigint);
DROP FUNCTION fn_rupiah_text(numeric);
ALTER TABLE purchases DROP CONSTRAINT purchases_faktur_shape,
  DROP COLUMN ppn_amount, DROP COLUMN faktur_no, DROP COLUMN faktur_date;
ALTER TABLE cash_entries DROP CONSTRAINT cash_entries_one_document, DROP CONSTRAINT cash_entries_invoice_in,
  DROP CONSTRAINT cash_entries_pph, DROP CONSTRAINT cash_entries_amount_check,
  ADD CONSTRAINT cash_entries_amount_check CHECK (amount > 0), DROP COLUMN account_id, DROP COLUMN invoice_id, DROP COLUMN purchase_id,
  DROP COLUMN pph_amount, DROP COLUMN pph_doc_no, DROP COLUMN proof_key;
DROP TABLE bank_accounts;
