-- One-off: mark imported pre-2026-09-05 invoices paid.

\set ON_ERROR_STOP on

BEGIN;

\echo Imported invoices by status, before:
SELECT status, count(*) AS invoices
FROM invoices WHERE legacy_no IS NOT NULL
GROUP BY status ORDER BY status;

CREATE TEMP TABLE fix_actor ON COMMIT DROP AS
SELECT id FROM users WHERE role = 'superadmin' AND is_active
ORDER BY created_at, id LIMIT 1;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fix_actor) THEN
    RAISE EXCEPTION 'fix_imported_invoices_paid: no active superadmin to act';
  END IF;
END $$;

CREATE TEMP TABLE fix_paid ON COMMIT DROP AS
SELECT i.id,
       GREATEST(
         (COALESCE(i.due_date, i.invoice_date) + TIME '09:00') AT TIME ZONE 'Asia/Jakarta',
         (SELECT max(h.changed_at) FROM invoice_status_history h WHERE h.invoice_id = i.id)
           + INTERVAL '1 minute'
       ) AS paid_at
FROM invoices i
WHERE i.legacy_no IS NOT NULL
  AND i.status = 'sent'
  AND i.invoice_date < DATE '2026-09-05';

\echo Invoices to mark paid:
SELECT count(*) AS to_mark_paid FROM fix_paid;

DO $$
BEGIN
  PERFORM fn_change_invoice_status(f.id, 'paid', a.id)
  FROM fix_paid f CROSS JOIN fix_actor a
  ORDER BY f.id;
END $$;

UPDATE invoices i
SET paid_at = f.paid_at
FROM fix_paid f
WHERE i.id = f.id;

UPDATE invoice_status_history h
SET changed_at = f.paid_at
FROM fix_paid f
WHERE h.invoice_id = f.id AND h.from_status = 'sent' AND h.to_status = 'paid';

\echo Imported invoices by status, after:
SELECT status, count(*) AS invoices, min(paid_at) AS first_paid_at, max(paid_at) AS last_paid_at
FROM invoices WHERE legacy_no IS NOT NULL
GROUP BY status ORDER BY status;

COMMIT;
