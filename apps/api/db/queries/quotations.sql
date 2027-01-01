-- name: quotations.stats
SELECT status, COUNT(*) AS count
FROM quotations
GROUP BY status
ORDER BY status;

-- name: quotations.get_header
SELECT id, quotation_no, legacy_no, version, company_client_id, company_client_name,
       contact_id, contact_name, client_ref_no, vessel_name, status,
       payment_terms, validity_days,
       discount_pct::text,
       CASE WHEN discount_steps IS NOT NULL THEN fn_quotation_discount_steps(id) END AS discount_steps,
       product_total::text, total::text, total_discount::text,
       subtotal::text, other_tax_base::text, ppn_amount::text, grand_total::text,
       notes, ppn_enabled, shipping_ppn, row_version, created_at, updated_at
FROM quotations
WHERE id = $1;

-- name: quotations.get_contact_channels
-- Read by id even once deactivated.
SELECT co.email, co.phone, cn.dial_code
FROM company_contacts co
LEFT JOIN countries cn ON cn.code = co.country_code
WHERE co.id = $1 AND co.company_id = $2;

-- name: quotations.get_items
-- Past draft reads the frozen offer.
SELECT qi.id, qi.quotation_id, qi.line_number, qi.item_type,
       qi.requested_item_id, qi.requested_impa, qi.requested_name,
       qi.offered_item_id, qi.vendor_product_id,
       COALESCE(qi.offered_name, oi.name) AS offered_name,
       CASE WHEN qi.offered_name IS NOT NULL THEN qi.offered_impa
            ELSE oi.impa_code END AS offered_impa,
       oi.kind       AS offered_kind,
       v.id          AS vendor_id,
       v.name        AS vendor_name,
       vp.product_url,
       v.store_url   AS vendor_store_url,
       qi.qty::text, qi.unit_id,
       qi.selling_price::text, qi.cost_price::text,
       qi.discount_pct::text, qi.total_selling::text,
       qi.discount_amount::text, qi.subtotal::text,
       qi.is_available, qi.is_checked, qi.ship_destination, qi.shipping_days,
       qi.internal_note,
       cu.name AS created_by_name, qi.created_at,
       eu.name AS edited_by_name, qi.edited_at
FROM quotation_items qi
JOIN users cu ON cu.id = qi.created_by
LEFT JOIN users eu ON eu.id = qi.edited_by
LEFT JOIN items oi ON oi.id = qi.offered_item_id
LEFT JOIN vendor_products vp ON vp.id = qi.vendor_product_id
LEFT JOIN vendors v ON v.id = vp.vendor_id
WHERE qi.quotation_id = $1
ORDER BY qi.line_number;

-- name: quotations.get_history
SELECT h.id, h.from_status, h.to_status, h.note, h.changed_by, u.name AS changed_by_name, h.changed_at
FROM quotation_status_history h
LEFT JOIN users u ON u.id = h.changed_by
WHERE h.quotation_id = $1
ORDER BY h.changed_at, h.id;

-- name: quotations.list_base
SELECT
    q.id,
    q.quotation_no,
    q.legacy_no,
    q.version,
    q.company_client_id,
    q.company_client_name AS company_name,
    q.status,
    q.grand_total::text       AS grand_total,
    q.subtotal::text          AS subtotal,
    q.total_discount::text    AS total_discount,
    -- The export's breakdown, as printed.
    q.product_total::text      AS product_total,
    (q.total - q.product_total)::text AS shipping_total,
    q.ppn_amount::text        AS ppn_amount,
    q.ppn_enabled,
    q.shipping_ppn,
    COALESCE(c.total_cost, '0') AS total_cost,
    c.product_count,
    q.created_at
FROM quotations q
LEFT JOIN LATERAL (
    SELECT SUM(qi.qty * qi.cost_price)::text AS total_cost,
           COUNT(*)                          AS product_count
    FROM quotation_items qi
    WHERE qi.quotation_id = q.id AND qi.item_type = 'product'
) c ON TRUE
WHERE 1=1;

-- name: quotations.list_count_base
SELECT COUNT(*) FROM quotations q WHERE 1=1;

-- name: quotations.fn_create
-- Lines are prepared after client checks (00092).
SELECT fn_create_quotation(
    $1, $2, $3, $4, $5, $6, $7::numeric(5,2),
    $8, $9, $10::numeric(15,2),
    $11::jsonb, $12, $13, $14,
    COALESCE($15::boolean, TRUE), COALESCE($16::boolean, TRUE),
    $17::jsonb
);

-- name: quotations.row_version
SELECT row_version FROM quotations WHERE id = $1;

-- name: quotations.fn_change_status
SELECT fn_change_quotation_status($1, $2, $3, $4);

-- name: quotations.fn_revise
SELECT fn_revise_quotation($1, $2, $3);

-- name: quotations.list_revisions
WITH RECURSIVE chain AS (
    SELECT id, parent_id FROM quotations WHERE id = $1
    UNION
    SELECT q.id, q.parent_id
    FROM quotations q
    JOIN chain c ON q.id = c.parent_id OR q.parent_id = c.id
)
SELECT q.id, q.parent_id, q.quotation_no, q.version, q.status,
       q.grand_total::text  AS grand_total,
       q.product_total::text AS product_total,
       q.created_at, q.updated_at
FROM chain c
JOIN quotations q ON q.id = c.id
ORDER BY q.version, q.id;

-- name: quotations.item_request_list
SELECT id, quotation_id, line_no, request_text, request_impa,
       requested_qty::text, requested_uom,
       matched_item_id, match_status, source_type, source_ref, notes,
       reviewed_by, reviewed_at, row_version,
       created_by, updated_by, created_at, updated_at
FROM quotation_item_requests
WHERE quotation_id = $1
ORDER BY line_no;

-- name: quotations.item_request_create
-- Draft only; open editors hear of it.
SELECT id, quotation_id, line_no, request_text, request_impa,
       requested_qty::text, requested_uom,
       matched_item_id, match_status, source_type, source_ref, notes,
       reviewed_by, reviewed_at, row_version,
       created_by, updated_by, created_at, updated_at
FROM fn_quotation_request_add($1, $2, $3, $4, $5::numeric, $6, $7, $8, $9, $10, $11, $12);

-- name: quotations.item_request_update
-- A stale $3 version raises P0010.
SELECT id, quotation_id, line_no, request_text, request_impa,
       requested_qty::text, requested_uom,
       matched_item_id, match_status, source_type, source_ref, notes,
       reviewed_by, reviewed_at, row_version,
       created_by, updated_by, created_at, updated_at
FROM fn_quotation_request_update($1, $2, $3, $4, $5, $6, $7::numeric, $8, $9, $10, $11, $12, $13, $14);

-- name: quotations.item_request_delete
-- Refused while a linked line is held.
SELECT fn_quotation_request_delete($1, $2, $3);

-- name: quotations.update_contact
-- Only draft or accepted quotations change contact.
SELECT fn_quotation_update_contact($1, $2, $3) AS result;

-- name: quotations.update_client
-- Draft header change, NULL $3 clears contact.
SELECT fn_quotation_update_client($1::bigint, $2::bigint, $3::bigint, $4::bigint);

-- name: quotations.lock
SELECT fn_quotation_lock($1, $2, $3, $4, $5);

-- name: quotations.unlock
SELECT fn_quotation_unlock($1, $2, $3);

-- name: quotations.edit_locks
SELECT l.part, l.user_id, u.name AS user_name, l.expires_at
FROM quotation_edit_locks l
JOIN users u ON u.id = l.user_id
WHERE l.quotation_id = $1 AND l.expires_at > NOW()
ORDER BY l.part;

-- name: quotations.add_lines
-- NULL $4 adds after the last.
SELECT fn_quotation_add_lines($1, $2::jsonb, $3, $4::bigint);

-- name: quotations.update_line
SELECT fn_quotation_update_line($1, $2, $3::jsonb, $4);

-- name: quotations.set_line_offer
SELECT fn_quotation_set_line_offer($1, $2, $3, $4);

-- name: quotations.set_line_check
SELECT fn_quotation_set_line_check($1, $2, $3, $4);

-- name: quotations.move_line
SELECT fn_quotation_move_line($1, $2, $3::int, $4);

-- name: quotations.delete_line
SELECT fn_quotation_delete_line($1, $2, $3);

-- name: quotations.update_header
SELECT fn_quotation_update_header(
    $1, $2, $3, $4, $5, $6::numeric(5,2), $7, $8, $9::numeric(15,2), $10, $11, $12::boolean, $13::boolean,
    $14::jsonb
);

-- name: quotations.lock_status
-- Same lock as fn_quotation_lock_draft.
SELECT status, row_version FROM quotations WHERE id = $1 FOR UPDATE;

-- name: quotations.stored_line_price
-- Separate statement, reads prices committed meanwhile.
SELECT selling_price::text, selling_price > 0, offered_item_id, COALESCE(unit_id, 0)
FROM quotation_items WHERE quotation_id = $1 AND id = $2;

-- name: quotations.stored_header_prices
-- Discount and shipping a header save keeps.
SELECT q.discount_pct::text, q.discount_steps,
       (SELECT qi.selling_price::text FROM quotation_items qi
         WHERE qi.quotation_id = q.id AND qi.item_type = 'shipping'
         ORDER BY qi.id LIMIT 1)
FROM quotations q
WHERE q.id = $1;
