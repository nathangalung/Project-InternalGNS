-- name: purchase_orders.list_base
SELECT po.id,
       po.po_number,
       po.delivery_note_number,
       po.legacy_dn_no,
       po.delivery_note_date,
       (SELECT i.invoice_no FROM invoices i WHERE i.po_id = po.id
         ORDER BY i.status = 'cancelled', i.id DESC LIMIT 1) AS invoice_no,
       fn_po_lines_locked(po.id, po.status) AS lines_locked,
       po.quotation_id,
       q.quotation_no,
       po.company_client_id,
       cc.name AS company_name,
       po.po_date,
       po.status,
       po.file_name,
       po.file_size,
       po.uploaded_at,
       po.notes,
       po.file_object_key,
       po.cancel_doc_key,
       po.cancel_refund_note,
       po.discount_pct::text AS discount_pct,
       CASE WHEN po.discount_steps IS NOT NULL THEN fn_po_discount_steps(po.id) END AS discount_steps,
       po.ppn_enabled,
       po.shipping_ppn,
       po.payment_terms,
       po.client_ref_no,
       q.grand_total::text AS quotation_total,
       q.subtotal::text     AS quotation_subtotal,
       COALESCE(t.po_subtotal::text, '0')         AS po_subtotal,
       COALESCE(t.po_product_total::text, '0')     AS po_product_total,
       COALESCE(t.po_total_profit::text, '0')     AS po_total_profit,
       COALESCE(t.po_other_tax_base::text, '0')   AS po_other_tax_base,
       COALESCE(t.po_ppn_amount::text, '0')       AS po_ppn_amount,
       COALESCE(t.po_grand_total::text, '0')      AS po_grand_total,
       COALESCE(t.po_total_discount::text, '0')   AS po_total_discount,
       po.row_version,
       po.created_at,
       po.updated_at,
       po.contact_id,
       ct.name  AS contact_name,
       ct.email AS contact_email,
       ct.phone AS contact_phone,
       (SELECT dial_code FROM countries WHERE code = ct.country_code) AS contact_dial_code
FROM purchase_orders po
JOIN quotations q ON q.id = po.quotation_id
JOIN company_client cc ON cc.id = po.company_client_id
-- PO's own narahubung, even when deactivated.
LEFT JOIN company_contacts ct ON ct.id = po.contact_id
-- OFFSET 0 stops the planner flattening this.
LEFT JOIN LATERAL (SELECT * FROM v_po_totals v WHERE v.po_id = po.id OFFSET 0) t ON TRUE
WHERE 1=1;

-- name: purchase_orders.list_count_base
SELECT COUNT(*)
FROM purchase_orders po
JOIN quotations q ON q.id = po.quotation_id
JOIN company_client cc ON cc.id = po.company_client_id
LEFT JOIN v_po_totals t ON t.po_id = po.id
WHERE 1=1;

-- name: purchase_orders.get
-- By id ($1) or quotation id ($2).
SELECT po.id,
       po.po_number,
       po.delivery_note_number,
       po.legacy_dn_no,
       po.delivery_note_date,
       (SELECT i.invoice_no FROM invoices i WHERE i.po_id = po.id
         ORDER BY i.status = 'cancelled', i.id DESC LIMIT 1) AS invoice_no,
       fn_po_lines_locked(po.id, po.status) AS lines_locked,
       po.quotation_id,
       q.quotation_no,
       po.company_client_id,
       cc.name AS company_name,
       po.po_date,
       po.status,
       po.file_name,
       po.file_size,
       po.uploaded_at,
       po.notes,
       po.file_object_key,
       po.cancel_doc_key,
       po.cancel_refund_note,
       po.discount_pct::text AS discount_pct,
       CASE WHEN po.discount_steps IS NOT NULL THEN fn_po_discount_steps(po.id) END AS discount_steps,
       po.ppn_enabled,
       po.shipping_ppn,
       po.payment_terms,
       po.client_ref_no,
       q.grand_total::text AS quotation_total,
       q.subtotal::text     AS quotation_subtotal,
       COALESCE(t.po_subtotal::text, '0')         AS po_subtotal,
       COALESCE(t.po_product_total::text, '0')     AS po_product_total,
       COALESCE(t.po_total_profit::text, '0')     AS po_total_profit,
       COALESCE(t.po_other_tax_base::text, '0')   AS po_other_tax_base,
       COALESCE(t.po_ppn_amount::text, '0')       AS po_ppn_amount,
       COALESCE(t.po_grand_total::text, '0')      AS po_grand_total,
       COALESCE(t.po_total_discount::text, '0')   AS po_total_discount,
       po.row_version,
       po.created_at,
       po.updated_at,
       po.contact_id,
       ct.name  AS contact_name,
       ct.email AS contact_email,
       ct.phone AS contact_phone,
       (SELECT dial_code FROM countries WHERE code = ct.country_code) AS contact_dial_code
FROM purchase_orders po
JOIN quotations q ON q.id = po.quotation_id
JOIN company_client cc ON cc.id = po.company_client_id
-- PO's own narahubung, even when deactivated.
LEFT JOIN company_contacts ct ON ct.id = po.contact_id
-- OFFSET 0 stops the planner flattening this.
LEFT JOIN LATERAL (SELECT * FROM v_po_totals v WHERE v.po_id = po.id OFFSET 0) t ON TRUE
WHERE po.id = $1 OR po.quotation_id = $2;

-- name: purchase_orders.list_items
-- Line snapshot names, never the live catalog.
SELECT poi.id,
       poi.po_id,
       poi.quotation_item_id,
       poi.line_number,
       poi.item_type,
       poi.offered_item_id,
       poi.item_code,
       COALESCE(poi.item_name, '') AS item_name,
       poi.qty::text          AS qty,
       poi.unit_id,
       u.code AS unit_code,
       poi.selling_price::text AS selling_price,
       poi.cost_price::text    AS cost_price,
       poi.subtotal::text      AS subtotal,
       poi.total_selling::text AS total_selling,
       poi.profit_amount::text AS profit_amount,
       poi.ship_destination,
       poi.shipping_days,
       poi.is_available,
       poi.vendor_product_id,
       v.id   AS vendor_id,
       v.name AS vendor_name,
       vp.product_url,
       poi.dn_note,
       v.store_url AS vendor_store_url,
       poi.requested_name,
       poi.requested_impa,
       oi.kind AS offered_kind
FROM purchase_order_items poi
LEFT JOIN items oi ON oi.id = poi.offered_item_id
LEFT JOIN units u ON u.id = poi.unit_id
LEFT JOIN vendor_products vp ON vp.id = poi.vendor_product_id
LEFT JOIN vendors v ON v.id = vp.vendor_id
WHERE poi.po_id = $1
ORDER BY poi.line_number;

-- name: purchase_orders.completeness_client
-- Client share-locked so edits wait for moves.
SELECT po.po_number,
       cc.id,
       cc.name,
       cc.number,
       cc.npwp,
       cc.country_code,
       cc.address,
       co.name  AS contact_name,
       co.email AS contact_email,
       co.phone AS contact_phone,
       COALESCE(NOT co.is_active, FALSE) AS contact_inactive
FROM purchase_orders po
JOIN company_client cc ON cc.id = po.company_client_id
LEFT JOIN LATERAL (
    SELECT name, email, phone, is_active
    FROM company_contacts
    WHERE company_id = cc.id
      AND CASE WHEN po.contact_id IS NULL THEN is_active = TRUE
               ELSE id = po.contact_id END
    ORDER BY id ASC
    LIMIT 1
) co ON TRUE
WHERE po.id = $1
FOR SHARE OF cc;

-- name: purchase_orders.lock_status
-- Locks the PO row for a move.
SELECT status, delivery_note_number FROM purchase_orders WHERE id = $1 FOR UPDATE;

-- name: purchase_orders.completeness_lines
-- Every PO line the gate reads.
SELECT id, item_type, item_name, qty::text AS qty,
       selling_price::text AS selling_price,
       fn_cost_missing(offered_item_id, cost_price) AS cost_missing,
       vendor_product_id, ship_destination
FROM purchase_order_items
WHERE po_id = $1
ORDER BY line_number;

-- name: purchase_orders.completeness_vendors
-- Line vendors, gated POs only.
SELECT DISTINCT v.id, v.name, v.store_url, v.phone, v.email, v.location
FROM purchase_order_items poi
JOIN purchase_orders po ON po.id = poi.po_id AND po.vendor_reach_gated
JOIN vendor_products vp ON vp.id = poi.vendor_product_id
JOIN vendors v ON v.id = vp.vendor_id
WHERE poi.po_id = $1
ORDER BY v.id;

-- name: purchase_orders.update_file
-- Attaching the file moves PENDING to UPLOADED.
SELECT fn_attach_po_file($1::bigint, $2::text, $3::bigint, $4::text, $5::bigint);

-- name: purchase_orders.remove_file
-- Detaching moves UPLOADED back to PENDING.
SELECT fn_detach_po_file($1::bigint, $2::bigint);

-- name: purchase_orders.status_history
SELECT h.id, h.from_status, h.to_status, h.note, h.changed_by, u.name AS changed_by_name, h.changed_at
FROM po_status_history h
JOIN users u ON u.id = h.changed_by
WHERE h.po_id = $1
ORDER BY h.changed_at, h.id;

-- name: purchase_orders.update_details
-- $2 is If-Match, NULL only for seeding.
SELECT fn_update_po_details($1::bigint, $2::int, $3::text, $4::date, $5::bigint);

-- name: purchase_orders.update_dn_notes
-- $2 is If-Match, $3 lists {lineId, note}.
SELECT fn_update_po_dn_notes($1::bigint, $2::int, $3::jsonb, $4::bigint);

-- name: purchase_orders.cancel_delivered
-- Voids its invoice, moves its goods.
SELECT fn_cancel_delivered_po($1, $2, $3, $4, $5, $6::jsonb, $7);

-- name: purchase_orders.update_client
-- $2 is If-Match, NULL $4 clears contact.
SELECT fn_po_update_client($1::bigint, $2::int, $3::bigint, $4::bigint, $5::bigint);

-- name: purchase_orders.client_address
-- Client address, the delivery note's fallback.
SELECT cc.address
FROM purchase_orders po
JOIN company_client cc ON cc.id = po.company_client_id
WHERE po.id = $1;

-- name: purchase_orders.issue_delivery_note
-- The first download issues the number.
SELECT fn_issue_delivery_note($1::bigint, $2::bigint);

-- name: purchase_orders.change_status
-- $4 is the note; CANCELLED requires it.
SELECT fn_change_po_status($1::bigint, $2::text, $3::bigint, $4::text);

-- name: purchase_orders.update_items
SELECT fn_update_po_items_versioned(
    $1::bigint, $2::int, $3::bigint, $4::numeric, $5::text,
    $6::text, $7::int, $8::numeric, $9::jsonb, $10::boolean,
    $11::boolean, $12::text, $13::text, $14::jsonb
);
