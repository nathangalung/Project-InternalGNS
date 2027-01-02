-- name: ledger.accounts
-- Balance counts entries from opening day.
SELECT a.id, a.name, a.account_no, a.opening_balance::text AS opening_balance,
       a.opening_date::text AS opening_date, a.is_active, a.row_version,
       (a.opening_balance + COALESCE((
         SELECT SUM(CASE c.direction WHEN 'in' THEN c.amount ELSE -c.amount END)
         FROM cash_entries c WHERE c.account_id = a.id AND c.entry_date >= a.opening_date), 0))::text AS balance
FROM bank_accounts a
ORDER BY a.is_active DESC, a.id;

-- name: ledger.account_save
SELECT fn_bank_account_save($1, $2, $3, $4, $5::numeric, $6::date, $7, $8);

-- name: ledger.receivables_base
SELECT r.invoice_id, r.quotation_id, r.invoice_no, r.client_name, r.invoice_date::text AS invoice_date,
       r.due_date::text AS due_date, r.total::text AS total, r.paid::text AS paid, r.due::text AS due,
       r.days_late, r.state, r.row_version
FROM v_receivables r
WHERE 1=1;

-- name: ledger.receivables_count_base
SELECT COUNT(*) FROM v_receivables r
WHERE 1=1;

-- name: ledger.receivables_aging
-- Overpaid is owed back to clients.
SELECT COALESCE(SUM(due) FILTER (WHERE due > 0), 0)::text AS total, COUNT(*) FILTER (WHERE due > 0) AS count,
       COALESCE(SUM(due) FILTER (WHERE due > 0 AND days_late = 0), 0)::text AS current,
       COALESCE(SUM(due) FILTER (WHERE days_late BETWEEN 1 AND 30), 0)::text AS late1To30,
       COALESCE(SUM(due) FILTER (WHERE days_late BETWEEN 31 AND 60), 0)::text AS late31To60,
       COALESCE(SUM(due) FILTER (WHERE days_late > 60), 0)::text AS late_over_60,
       COUNT(*) FILTER (WHERE days_late > 0) AS late_count,
       COALESCE(-SUM(due) FILTER (WHERE due < 0), 0)::text AS overpaid
FROM v_receivables;

-- name: ledger.payables_base
-- Label filled in Go.
SELECT p.purchase_id, p.purchase_no, p.receipt_no, p.vendor_name, p.purchase_date::text AS purchase_date,
       p.due_date::text AS due_date, p.status, ''::text AS status_label, p.total::text AS total,
       p.ppn_amount::text AS ppn_amount, p.tax_invoice_no, p.tax_invoice_date::text AS tax_invoice_date, p.paid::text AS paid,
       p.due::text AS due, p.days_late, p.state, p.has_receipt, p.row_version,
       EXISTS (SELECT 1 FROM fn_purchase_tax_returns(p.purchase_id)) AS has_returns
FROM v_payables p
WHERE 1=1;

-- name: ledger.payables_count_base
SELECT COUNT(*) FROM v_payables p
WHERE 1=1;

-- name: ledger.payables_aging
-- Overpaid is what vendors owe back.
SELECT COALESCE(SUM(due) FILTER (WHERE due > 0), 0)::text AS total, COUNT(*) FILTER (WHERE due > 0) AS count,
       COALESCE(SUM(due) FILTER (WHERE due > 0 AND days_late = 0), 0)::text AS current,
       COALESCE(SUM(due) FILTER (WHERE days_late BETWEEN 1 AND 30), 0)::text AS late1To30,
       COALESCE(SUM(due) FILTER (WHERE days_late BETWEEN 31 AND 60), 0)::text AS late31To60,
       COALESCE(SUM(due) FILTER (WHERE days_late > 60), 0)::text AS late_over_60,
       COUNT(*) FILTER (WHERE days_late > 0) AS late_count,
       COALESCE(-SUM(due) FILTER (WHERE due < 0), 0)::text AS overpaid
FROM v_payables;

-- name: ledger.payments
-- A document's payments, oldest first.
SELECT c.id, c.entry_date::text AS entry_date, c.direction, a.name AS account_name, c.amount::text AS amount,
       c.pph_amount::text AS pph_amount, c.pph_doc_no, c.description, c.proof_key IS NOT NULL AS has_proof,
       u.name AS created_by_name, c.row_version
FROM cash_entries c
JOIN bank_accounts a ON a.id = c.account_id
JOIN users u ON u.id = c.created_by
WHERE c.invoice_id = $1 OR c.purchase_id = $2
ORDER BY c.entry_date, c.id;

-- name: ledger.invoice_exists
SELECT EXISTS (SELECT 1 FROM invoices WHERE id = $1);

-- name: ledger.purchase_exists
SELECT EXISTS (SELECT 1 FROM purchases WHERE id = $1);

-- name: ledger.invoice_pay
SELECT fn_invoice_pay($1, $2, $3, $4::date, $5::numeric, $6::numeric, $7, $8, $9, $10);

-- name: ledger.invoice_refund
SELECT fn_invoice_refund($1, $2, $3, $4::date, $5::numeric, $6, $7, $8);

-- name: ledger.opening_invoice_create
SELECT fn_opening_invoice_create($1, $2, $3::date, $4::date, $5::numeric, $6);

-- name: ledger.opening_invoice_delete
SELECT fn_opening_invoice_delete($1);

-- name: ledger.set_withholding_slip
SELECT fn_set_withholding_slip($1, $2, $3, $4, $5);

-- name: ledger.purchase_pay
SELECT fn_purchase_pay($1, $2, $3, $4::date, $5, $6::numeric, $7, $8);

-- name: ledger.purchase_set_tax
SELECT fn_purchase_set_tax($1, $2, $3::numeric, $4, $5::date, $6);

-- name: ledger.purchase_returns
SELECT r.po_id, o.po_number, r.returned_on::text AS returned_on, r.refund::text AS refund_amount,
       COALESCE(r.suggested_ppn, 0)::text AS suggested_ppn, r.note_no, r.note_date::text AS note_date, r.note_ppn::text AS ppn_amount
FROM fn_purchase_tax_returns($1) r
JOIN purchase_orders o ON o.id = r.po_id
ORDER BY r.returned_on, r.po_id;

-- name: ledger.purchase_set_return_note
SELECT fn_purchase_set_return_note($1, $2, $3, $4::numeric, $5, $6::date, $7);

-- name: ledger.tax_documents
-- Drafts and bases follow Coretax.
SELECT 'output' AS kind, i.invoice_date::text AS date, i.invoice_no AS document_no, NULL::text AS tax_document_no,
       i.buyer_name AS party, i.buyer_npwp AS npwp,
       COALESCE((SELECT SUM(x.dpp) FROM invoice_items x WHERE x.invoice_id = i.id AND x.ppn_rate > 0), i.dpp, 0)::text AS base,
       COALESCE(i.ppn_amount, 0)::text AS amount, i.quotation_id, i.id AS invoice_id, NULL::bigint AS purchase_id
FROM invoices i
WHERE (i.status IN ('sent', 'overdue', 'paid') OR (i.status = 'draft' AND i.coretax_exported_at IS NOT NULL)) AND i.ppn_enabled AND i.invoice_date BETWEEN $1::date AND $2::date
UNION ALL
SELECT 'input', p.tax_invoice_date::text, p.purchase_no, p.tax_invoice_no, v.name, NULL,
       (p.shipping_cost + (SELECT SUM(pl.line_total) FROM purchase_lines pl WHERE pl.purchase_id = p.id))::text, p.ppn_amount::text, NULL, NULL, p.id
FROM purchases p
JOIN vendors v ON v.id = p.vendor_id
WHERE p.status <> 'cancelled' AND p.tax_invoice_date BETWEEN $1::date AND $2::date
UNION ALL
SELECT 'input_return', r.note_date::text, p.purchase_no, r.note_no, v.name, NULL,
       (-r.note_base)::text, (-r.note_ppn)::text, NULL, NULL, p.id
FROM fn_purchase_tax_returns() r
JOIN purchases p ON p.id = r.purchase_id
JOIN vendors v ON v.id = p.vendor_id
WHERE r.note_date BETWEEN $1::date AND $2::date
UNION ALL
SELECT 'withheld', c.entry_date::text, i.invoice_no, c.pph_doc_no, i.buyer_name, i.buyer_npwp,
       COALESCE(i.dpp, 0)::text, c.pph_amount::text, i.quotation_id, i.id, NULL
FROM cash_entries c
JOIN invoices i ON i.id = c.invoice_id
WHERE c.pph_amount > 0 AND i.status <> 'cancelled' AND c.entry_date BETWEEN $1::date AND $2::date
ORDER BY 1 DESC, 2, 3;

-- name: ledger.tax_summary
-- A return waits until noted.
SELECT o.ppn::text AS output_vat, (n.ppn - r.ppn)::text AS input_vat, (o.ppn - n.ppn + r.ppn)::text AS net_vat,
       w.pph::text AS withheld, w.missing AS missing_withholding_slips, m.count AS missing_tax_invoices,
       r.missing AS missing_return_notes
FROM (SELECT COALESCE(SUM(ppn_amount), 0) AS ppn FROM invoices
      WHERE (status IN ('sent', 'overdue', 'paid') OR (status = 'draft' AND coretax_exported_at IS NOT NULL)) AND ppn_enabled AND invoice_date BETWEEN $1::date AND $2::date) o,
     (SELECT COALESCE(SUM(ppn_amount), 0) AS ppn FROM purchases
      WHERE status <> 'cancelled' AND tax_invoice_date BETWEEN $1::date AND $2::date) n,
     (SELECT COALESCE(SUM(x.note_ppn) FILTER (WHERE x.note_date BETWEEN $1::date AND $2::date), 0) AS ppn,
             COUNT(*) FILTER (WHERE x.note_no IS NULL AND p.tax_invoice_no IS NOT NULL AND x.returned_on <= $2::date) AS missing
      FROM fn_purchase_tax_returns() x JOIN purchases p ON p.id = x.purchase_id) r,
     (SELECT COALESCE(SUM(c.pph_amount), 0) AS pph,
             COUNT(*) FILTER (WHERE c.pph_amount > 0 AND c.pph_doc_no IS NULL) AS missing
      FROM cash_entries c JOIN invoices i ON i.id = c.invoice_id AND i.status <> 'cancelled'
      WHERE c.entry_date BETWEEN $1::date AND $2::date) w,
     (SELECT COUNT(*) AS count FROM purchases
      WHERE status <> 'cancelled' AND ppn_amount > 0 AND tax_invoice_no IS NULL
        AND purchase_date BETWEEN $1::date AND $2::date) m;
