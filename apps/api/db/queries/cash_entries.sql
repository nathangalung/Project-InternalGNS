-- name: cash_entries.list_base
SELECT c.id, c.entry_date::text AS entry_date, c.direction, c.category,
       c.amount::text AS amount, c.description, c.account_id, a.name AS account_name,
       c.invoice_id, i.quotation_id, i.invoice_no, c.purchase_id, p.purchase_no,
       NULLIF(c.pph_amount, 0)::text AS pph_amount, c.pph_doc_no, c.proof_key IS NOT NULL AS has_proof,
       c.row_version, c.created_at, c.updated_at, u.name AS created_by_name
FROM cash_entries c
JOIN users u ON u.id = c.created_by
JOIN bank_accounts a ON a.id = c.account_id
LEFT JOIN invoices i ON i.id = c.invoice_id
LEFT JOIN purchases p ON p.id = c.purchase_id
WHERE 1=1;

-- name: cash_entries.list_count_base
SELECT COUNT(*) FROM cash_entries c
WHERE 1=1;

-- name: cash_entries.summary_base
-- Totals of the filtered entries, before paging.
SELECT COALESCE(SUM(c.amount) FILTER (WHERE c.direction = 'in'), 0)::text  AS total_in,
       COALESCE(SUM(c.amount) FILTER (WHERE c.direction = 'out'), 0)::text AS total_out,
       (COALESCE(SUM(c.amount) FILTER (WHERE c.direction = 'in'), 0)
        - COALESCE(SUM(c.amount) FILTER (WHERE c.direction = 'out'), 0))::text AS net
FROM cash_entries c
WHERE 1=1;

-- name: cash_entries.get
SELECT c.id, c.entry_date::text AS entry_date, c.direction, c.category,
       c.amount::text AS amount, c.description, c.account_id, a.name AS account_name,
       c.invoice_id, i.quotation_id, i.invoice_no, c.purchase_id, p.purchase_no,
       NULLIF(c.pph_amount, 0)::text AS pph_amount, c.pph_doc_no, c.proof_key IS NOT NULL AS has_proof,
       c.row_version, c.created_at, c.updated_at, u.name AS created_by_name
FROM cash_entries c
JOIN users u ON u.id = c.created_by
JOIN bank_accounts a ON a.id = c.account_id
LEFT JOIN invoices i ON i.id = c.invoice_id
LEFT JOIN purchases p ON p.id = c.purchase_id
WHERE c.id = $1;

-- name: cash_entries.create
-- Writes the entry and its history row.
SELECT fn_cash_record($7, $1::date, $2, $3, $4::numeric, $5, NULL, NULL, 0, NULL, NULL, $6);

-- name: cash_entries.update
-- No row: missing, stale or a payment.
WITH old AS (
  SELECT * FROM cash_entries
  WHERE id = $1 AND row_version = $8 AND invoice_id IS NULL AND purchase_id IS NULL
), upd AS (
  UPDATE cash_entries c
     SET entry_date = $2::date, direction = $3, category = $4,
         amount = $5::numeric, description = $6, updated_by = $7,
         account_id = fn_cash_account(COALESCE($9, old.account_id), old.account_id)
    FROM old
   WHERE c.id = old.id AND c.row_version = $8
  RETURNING c.*
), log AS (
  INSERT INTO cash_entry_history (entry_id, action, before, after, changed_by)
  SELECT upd.id, 'update', fn_cash_values(old), fn_cash_values(upd), $7::bigint
  FROM upd JOIN old ON old.id = upd.id
)
SELECT id FROM upd;

-- name: cash_entries.linked
-- Whether it pays a document.
SELECT invoice_id IS NOT NULL OR purchase_id IS NOT NULL FROM cash_entries WHERE id = $1;

-- name: cash_entries.delete
-- Reopens the document it paid.
SELECT fn_cash_delete($1, $2);

-- name: cash_entries.proof
SELECT proof_key FROM cash_entries WHERE id = $1;

-- name: cash_entries.history
-- One entry's changes, oldest first, deleted too.
SELECT h.id, h.entry_id, h.action, h.before, h.after, h.changed_at, u.name AS changed_by_name
FROM cash_entry_history h
JOIN users u ON u.id = h.changed_by
WHERE h.entry_id = $1
ORDER BY h.changed_at, h.id;

-- name: cash_entries.deleted
-- Deleted entries, newest delete first.
SELECT h.id, h.entry_id, h.action, h.before, h.after, h.changed_at, u.name AS changed_by_name
FROM cash_entry_history h
JOIN users u ON u.id = h.changed_by
WHERE h.action = 'delete'
ORDER BY h.changed_at DESC, h.id DESC
LIMIT $1 OFFSET $2;

-- name: cash_entries.deleted_count
SELECT COUNT(*) FROM cash_entry_history WHERE action = 'delete';

-- name: cash_entries.categories
-- Categories in use, most used first.
SELECT category FROM cash_entries
WHERE invoice_id IS NULL AND purchase_id IS NULL
GROUP BY category
ORDER BY COUNT(*) DESC, category
LIMIT 50;
