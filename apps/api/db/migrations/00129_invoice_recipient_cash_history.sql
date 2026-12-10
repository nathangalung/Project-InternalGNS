-- +goose Up
-- 00129 INVOICE RECIPIENT AND CASH ENTRY HISTORY
-- An invoice keeps its own recipient: a contact of its client
-- (contact_id) or the client company itself (bill_to_company). Until now
-- the detail and the reminder export read the PO's contact among the
-- client's active ones, else the client's first active contact, so a
-- deactivated narahubung was silently replaced by someone else. The
-- recipient is now stored: a new invoice takes the PO's contact (the
-- quotation's without a PO), a Pengganti keeps the choice of the invoice
-- it replaces, and with no contact a client with an email is billed as
-- the company. The backfill applies the same rule and keeps row_version.
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS contact_id BIGINT REFERENCES company_contacts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS bill_to_company BOOLEAN NOT NULL DEFAULT FALSE,
  DROP CONSTRAINT IF EXISTS chk_invoices_one_recipient,
  ADD CONSTRAINT chk_invoices_one_recipient
    CHECK (NOT (bill_to_company AND contact_id IS NOT NULL));

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_default_recipient()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_contact BIGINT;
  v_company BOOLEAN;
BEGIN
  IF NEW.contact_id IS NOT NULL OR NEW.bill_to_company THEN
    RETURN NEW;
  END IF;

  -- A Pengganti keeps the replaced invoice's choice.
  IF NEW.replaces_invoice_id IS NOT NULL THEN
    SELECT r.contact_id, r.bill_to_company INTO v_contact, v_company
    FROM invoices r
    WHERE r.id = NEW.replaces_invoice_id
      AND r.company_client_id = NEW.company_client_id;
    IF v_contact IS NOT NULL OR v_company THEN
      NEW.contact_id := v_contact;
      NEW.bill_to_company := v_company;
      RETURN NEW;
    END IF;
  END IF;

  SELECT co.id INTO NEW.contact_id
  FROM quotations q
  LEFT JOIN purchase_orders po ON po.id = NEW.po_id
  JOIN company_contacts co
    ON co.id = CASE WHEN NEW.po_id IS NULL THEN q.contact_id ELSE po.contact_id END
   AND co.company_id = NEW.company_client_id
  WHERE q.id = NEW.quotation_id;

  IF NEW.contact_id IS NULL THEN
    NEW.bill_to_company := EXISTS (
      SELECT 1 FROM company_client
      WHERE id = NEW.company_client_id AND NULLIF(btrim(email), '') IS NOT NULL
    );
  END IF;
  RETURN NEW;
END;
$function$;
-- +goose StatementEnd

CREATE OR REPLACE TRIGGER trg_invoices_default_recipient BEFORE INSERT ON invoices
  FOR EACH ROW EXECUTE FUNCTION fn_invoice_default_recipient();

ALTER TABLE invoices DISABLE TRIGGER trg_invoices_updated_at;

UPDATE invoices inv
SET contact_id = src.contact_id
FROM (
  SELECT i.id, co.id AS contact_id
  FROM invoices i
  JOIN quotations q ON q.id = i.quotation_id
  LEFT JOIN purchase_orders po ON po.id = i.po_id
  JOIN company_contacts co
    ON co.id = CASE WHEN i.po_id IS NULL THEN q.contact_id ELSE po.contact_id END
   AND co.company_id = i.company_client_id
) src
WHERE src.id = inv.id;

UPDATE invoices inv
SET bill_to_company = TRUE
FROM company_client cc
WHERE cc.id = inv.company_client_id
  AND inv.contact_id IS NULL
  AND NULLIF(btrim(cc.email), '') IS NOT NULL;

ALTER TABLE invoices ENABLE TRIGGER trg_invoices_updated_at;

-- Ganti Penerima, any status but cancelled.
-- A paid invoice changes too: the recipient is who to write to, not
-- filed tax data. The change is a history row that keeps the status.
-- +goose StatementBegin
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
$function$;
-- +goose StatementEnd

-- Kas Lain keeps who changed what.
-- One row per create, edit and delete, written by the same statement
-- as the change. entry_id has no foreign key, so a delete keeps its
-- history. before and after hold the entry's fields as JSON.
CREATE TABLE IF NOT EXISTS cash_entry_history (
  id BIGSERIAL PRIMARY KEY,
  entry_id BIGINT NOT NULL,
  action VARCHAR(10) NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  before JSONB,
  after JSONB,
  changed_by BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cash_entry_history_entry ON cash_entry_history (entry_id, changed_at);
CREATE INDEX IF NOT EXISTS idx_cash_entry_history_deleted ON cash_entry_history (changed_at DESC)
  WHERE action = 'delete';

-- +goose Down
DROP TABLE IF EXISTS cash_entry_history;
DROP FUNCTION IF EXISTS public.fn_invoice_update_recipient(bigint, integer, bigint, boolean, bigint);
DROP TRIGGER IF EXISTS trg_invoices_default_recipient ON invoices;
DROP FUNCTION IF EXISTS public.fn_invoice_default_recipient();
ALTER TABLE invoices
  DROP CONSTRAINT IF EXISTS chk_invoices_one_recipient,
  DROP COLUMN IF EXISTS bill_to_company,
  DROP COLUMN IF EXISTS contact_id;
