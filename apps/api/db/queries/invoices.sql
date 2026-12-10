-- name: invoices.list_base
SELECT inv.id,
       inv.invoice_no,
       inv.legacy_no,
       inv.quotation_id,
       q.quotation_no,
       inv.po_id,
       inv.company_client_id,
       inv.buyer_name AS company_name,
       inv.buyer_npwp AS company_npwp,
       inv.buyer_address AS company_address,
       inv.invoice_date,
       inv.due_date,
       inv.subtotal,
       inv.total_discount,
       inv.dpp,
       inv.dpp_nilai_lain,
       inv.ppn_amount,
       inv.total,
       inv.status,
       fn_invoice_effective_status(inv.status, inv.due_date) AS effective_status,
       inv.tax_transaction_code,
       inv.faktur_type,
       inv.row_version,
       inv.created_at,
       inv.updated_at,
       inv.attachment_object_key,
       inv.paid_at,
       inv.payment_proof_key,
       inv.ppn_enabled,
       inv.shipping_ppn,
       inv.coretax_exported_at
FROM invoices inv
JOIN quotations q ON q.id = inv.quotation_id
JOIN company_client cc ON cc.id = inv.company_client_id
WHERE 1=1;

-- name: invoices.list_count_base
SELECT COUNT(*)
FROM invoices inv
JOIN quotations q ON q.id = inv.quotation_id
JOIN company_client cc ON cc.id = inv.company_client_id
WHERE 1=1;

-- name: invoices.get_by_id
SELECT inv.id,
       inv.invoice_no,
       inv.legacy_no,
       inv.quotation_id,
       q.quotation_no,
       inv.po_id,
       inv.company_client_id,
       inv.buyer_name AS company_name,
       inv.buyer_npwp AS company_npwp,
       inv.buyer_address AS company_address,
       inv.invoice_date,
       inv.due_date,
       inv.subtotal,
       inv.total_discount,
       inv.dpp,
       inv.dpp_nilai_lain,
       inv.ppn_amount,
       inv.total,
       inv.status,
       fn_invoice_effective_status(inv.status, inv.due_date) AS effective_status,
       inv.tax_transaction_code,
       inv.faktur_type,
       inv.row_version,
       inv.created_at,
       inv.updated_at,
       inv.attachment_object_key,
       inv.paid_at,
       inv.payment_proof_key,
       inv.ppn_enabled,
       inv.shipping_ppn,
       inv.coretax_exported_at
FROM invoices inv
JOIN quotations q ON q.id = inv.quotation_id
WHERE inv.id = $1;

-- name: invoices.get_detail_by_id
-- Finance never needs quotation or PO endpoints.
SELECT inv.id,
       inv.invoice_no,
       inv.legacy_no,
       inv.quotation_id,
       q.quotation_no,
       q.vessel_name,
       inv.client_ref_no,
       inv.po_id,
       po.po_number,
       po.po_date,
       inv.company_client_id,
       inv.buyer_name AS company_name,
       inv.buyer_npwp AS company_npwp,
       inv.buyer_address AS company_address,
       cc.email AS company_email,
       cc.country_code AS company_country_code,
       cc.tku_id AS company_tku_id,
       inv.contact_id,
       inv.bill_to_company,
       ct.name AS contact_name,
       CASE WHEN inv.bill_to_company THEN cc.email ELSE ct.email END AS contact_email,
       ct.phone AS contact_phone,
       (SELECT dial_code FROM countries WHERE code = ct.country_code) AS contact_dial_code,
       inv.invoice_date,
       inv.due_date,
       inv.subtotal,
       inv.total_discount,
       CASE WHEN inv.discount_steps IS NULL THEN dp.pct END::text AS discount_pct,
       inv.discount_steps,
       inv.dpp,
       inv.dpp_nilai_lain,
       inv.ppn_amount,
       inv.total,
       inv.status,
       fn_invoice_effective_status(inv.status, inv.due_date) AS effective_status,
       inv.tax_transaction_code,
       inv.faktur_type,
       inv.row_version,
       inv.created_at,
       inv.updated_at,
       inv.attachment_object_key,
       inv.paid_at,
       inv.payment_proof_key,
       inv.ppn_enabled,
       inv.shipping_ppn,
       inv.coretax_exported_at,
       inv.payment_terms,
       inv.replaces_invoice_id,
       rp.invoice_no AS replaces_invoice_no,
       rb.id AS replaced_by_invoice_id,
       rp.coretax_exported_at AS replaces_coretax_exported_at,
       COALESCE(fn_terms_days(inv.payment_terms) IS NULL
                AND inv.due_date = inv.invoice_date + 30, FALSE) AS due_date_defaulted
FROM invoices inv
JOIN quotations q ON q.id = inv.quotation_id
JOIN company_client cc ON cc.id = inv.company_client_id
LEFT JOIN purchase_orders po ON po.id = inv.po_id
LEFT JOIN invoices rp ON rp.id = inv.replaces_invoice_id
LEFT JOIN invoices rb ON rb.replaces_invoice_id = inv.id
-- Stored recipient by id, even deactivated.
LEFT JOIN company_contacts ct ON ct.id = inv.contact_id
-- Discount percent from the gross snapshot only.
-- Steps print no single percent.
LEFT JOIN LATERAL (
    SELECT ROUND(inv.total_discount * 100
                 / NULLIF(SUM(ROUND(ii.qty * ii.gross_unit_price, 2)), 0), 2) AS pct
    FROM invoice_items ii
    WHERE ii.invoice_id = inv.id AND ii.line_type = 'product'
    HAVING COUNT(*) = COUNT(ii.gross_unit_price) AND COALESCE(inv.total_discount, 0) <> 0
) dp ON TRUE
WHERE inv.id = $1;

-- name: invoices.get_detail_by_quotation
SELECT inv.id,
       inv.invoice_no,
       inv.legacy_no,
       inv.quotation_id,
       q.quotation_no,
       q.vessel_name,
       inv.client_ref_no,
       inv.po_id,
       po.po_number,
       po.po_date,
       inv.company_client_id,
       inv.buyer_name AS company_name,
       inv.buyer_npwp AS company_npwp,
       inv.buyer_address AS company_address,
       cc.email AS company_email,
       cc.country_code AS company_country_code,
       cc.tku_id AS company_tku_id,
       inv.contact_id,
       inv.bill_to_company,
       ct.name AS contact_name,
       CASE WHEN inv.bill_to_company THEN cc.email ELSE ct.email END AS contact_email,
       ct.phone AS contact_phone,
       (SELECT dial_code FROM countries WHERE code = ct.country_code) AS contact_dial_code,
       inv.invoice_date,
       inv.due_date,
       inv.subtotal,
       inv.total_discount,
       CASE WHEN inv.discount_steps IS NULL THEN dp.pct END::text AS discount_pct,
       inv.discount_steps,
       inv.dpp,
       inv.dpp_nilai_lain,
       inv.ppn_amount,
       inv.total,
       inv.status,
       fn_invoice_effective_status(inv.status, inv.due_date) AS effective_status,
       inv.tax_transaction_code,
       inv.faktur_type,
       inv.row_version,
       inv.created_at,
       inv.updated_at,
       inv.attachment_object_key,
       inv.paid_at,
       inv.payment_proof_key,
       inv.ppn_enabled,
       inv.shipping_ppn,
       inv.coretax_exported_at,
       inv.payment_terms,
       inv.replaces_invoice_id,
       rp.invoice_no AS replaces_invoice_no,
       rb.id AS replaced_by_invoice_id,
       rp.coretax_exported_at AS replaces_coretax_exported_at,
       COALESCE(fn_terms_days(inv.payment_terms) IS NULL
                AND inv.due_date = inv.invoice_date + 30, FALSE) AS due_date_defaulted
FROM invoices inv
JOIN quotations q ON q.id = inv.quotation_id
JOIN company_client cc ON cc.id = inv.company_client_id
LEFT JOIN purchase_orders po ON po.id = inv.po_id
LEFT JOIN invoices rp ON rp.id = inv.replaces_invoice_id
LEFT JOIN invoices rb ON rb.replaces_invoice_id = inv.id
-- Stored recipient by id, even deactivated.
LEFT JOIN company_contacts ct ON ct.id = inv.contact_id
-- Discount percent from the gross snapshot only.
-- Steps print no single percent.
LEFT JOIN LATERAL (
    SELECT ROUND(inv.total_discount * 100
                 / NULLIF(SUM(ROUND(ii.qty * ii.gross_unit_price, 2)), 0), 2) AS pct
    FROM invoice_items ii
    WHERE ii.invoice_id = inv.id AND ii.line_type = 'product'
    HAVING COUNT(*) = COUNT(ii.gross_unit_price) AND COALESCE(inv.total_discount, 0) <> 0
) dp ON TRUE
WHERE inv.quotation_id = $1
ORDER BY inv.id DESC
LIMIT 1;

-- name: invoices.change_status
SELECT fn_change_invoice_status($1::bigint, $2::text, $3::bigint, $4::text, $5::text, $6::date);

-- name: invoices.history
-- Status timeline, oldest first; $1=invoice id.
SELECT id, from_status, to_status, note, payment_proof_key, changed_by, changed_at
FROM invoice_status_history
WHERE invoice_id = $1
ORDER BY changed_at, id;

-- name: invoices.lock_for_replace
-- Locks the invoice before its PO.
SELECT status, po_id FROM invoices WHERE id = $1 FOR UPDATE;

-- name: invoices.replace
-- Pengganti for a cancelled invoice, returns id.
SELECT fn_replace_invoice($1::bigint, $2::bigint);

-- name: invoices.update_dates
-- Paid or cancelled invoice dates stay filed.
UPDATE invoices
SET invoice_date = COALESCE($2, invoice_date),
    due_date     = COALESCE($3, due_date),
    updated_by   = $4
WHERE id = $1
  AND status NOT IN ('paid', 'cancelled')
  AND (COALESCE($3::date, due_date) < COALESCE($2::date, invoice_date)) IS NOT TRUE
  AND ($5::int IS NULL OR row_version = $5::int)
RETURNING row_version;

-- name: invoices.status_and_version
-- Explains a refused invoices.update_dates.
SELECT status,
       row_version,
       COALESCE(COALESCE($3::date, due_date) < COALESCE($2::date, invoice_date), false) AS misordered
FROM invoices
WHERE id = $1;

-- name: invoices.is_overdue
-- Derived by fn_invoice_effective_status, never stored.
SELECT fn_invoice_effective_status(status, due_date) = 'overdue'
FROM invoices
WHERE id = $1;

-- name: invoices.update_attachment
-- Refuses a paid or cancelled invoice.
SELECT fn_update_invoice_attachment($1::bigint, $2::text, $3::bigint);

-- name: invoices.mark_coretax_exported
-- First export kept, so re-downloads change nothing.
UPDATE invoices
   SET coretax_exported_at = NOW()
 WHERE id = ANY($1::bigint[])
   AND coretax_exported_at IS NULL;

-- name: invoices.list_items
-- Snapshot names, so renames never restate invoices.
SELECT ii.id,
       ii.invoice_id,
       ii.line_number,
       ii.line_type,
       ii.item_code,
       ii.item_name,
       ii.offered_item_id,
       ii.unit_id,
       COALESCE(ii.unit_code, u.code) AS unit_code,
       u.coretax_code                 AS unit_coretax_code,
       ii.qty::text                AS qty,
       ii.unit_price::text         AS unit_price,
       ii.gross_unit_price::text   AS gross_unit_price,
       ii.cost_price::text         AS cost_price,
       ii.dpp::text             AS dpp,
       ii.dpp_nilai_lain::text  AS dpp_nilai_lain,
       ii.ppn_rate::text        AS ppn_rate,
       ii.ppn_amount::text      AS ppn_amount,
       ii.ship_destination,
       ii.description,
       ii.goods_or_service
FROM invoice_items ii
LEFT JOIN units u ON u.id = ii.unit_id
WHERE ii.invoice_id = $1
ORDER BY COALESCE(ii.line_number, 0), ii.id;

-- name: invoices.list_items_bulk
-- invoices.list_items for many invoices at once.
SELECT ii.id,
       ii.invoice_id,
       ii.line_number,
       ii.line_type,
       ii.item_code,
       ii.item_name,
       ii.offered_item_id,
       ii.unit_id,
       COALESCE(ii.unit_code, u.code) AS unit_code,
       u.coretax_code                 AS unit_coretax_code,
       ii.qty::text                AS qty,
       ii.unit_price::text         AS unit_price,
       ii.gross_unit_price::text   AS gross_unit_price,
       ii.cost_price::text         AS cost_price,
       ii.dpp::text             AS dpp,
       ii.dpp_nilai_lain::text  AS dpp_nilai_lain,
       ii.ppn_rate::text        AS ppn_rate,
       ii.ppn_amount::text      AS ppn_amount,
       ii.ship_destination,
       ii.description,
       ii.goods_or_service
FROM invoice_items ii
LEFT JOIN units u ON u.id = ii.unit_id
WHERE ii.invoice_id = ANY($1::bigint[])
ORDER BY ii.invoice_id, COALESCE(ii.line_number, 0), ii.id;

-- name: invoices.summary
-- Effective statuses, so tiles sum to total.
SELECT
  COUNT(*)::BIGINT AS total,
  COUNT(*) FILTER (WHERE fn_invoice_effective_status(status, due_date) = 'draft')::BIGINT   AS draft,
  COUNT(*) FILTER (WHERE fn_invoice_effective_status(status, due_date) = 'sent')::BIGINT    AS sent,
  COUNT(*) FILTER (WHERE status = 'paid')::BIGINT                                           AS paid,
  COUNT(*) FILTER (WHERE fn_invoice_effective_status(status, due_date) = 'overdue')::BIGINT AS overdue,
  (SELECT COUNT(*) FROM invoices c
    WHERE c.status = 'cancelled' AND fn_invoice_awaits_replacement(c.id))::BIGINT     AS awaiting_replacement
FROM invoices
WHERE status <> 'cancelled';

-- name: invoices.reminder_contacts
-- The stored recipient, the company by name.
SELECT inv.id, cc.email AS company_email,
       CASE WHEN inv.bill_to_company THEN inv.buyer_name ELSE ct.name END AS contact_name,
       CASE WHEN inv.bill_to_company THEN cc.email ELSE ct.email END AS contact_email,
       ct.phone AS contact_phone
FROM invoices inv
JOIN company_client cc ON cc.id = inv.company_client_id
LEFT JOIN company_contacts ct ON ct.id = inv.contact_id
WHERE inv.id = ANY($1::bigint[]);

-- name: invoices.update_recipient
-- Refuses a cancelled invoice or foreign contact.
SELECT fn_invoice_update_recipient($1::bigint, $2::int, $3::bigint, $4::boolean, $5::bigint);

-- name: invoices.update_descriptions
-- Refuses a filed invoice or foreign line.
SELECT fn_update_invoice_descriptions($1::bigint, $2::int, $3::jsonb, $4::bigint);
