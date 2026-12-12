-- +goose Up
-- Nothing reads these views.
DROP VIEW v_items_with_cheapest_vendor;
DROP VIEW v_quotation_request_audit;
-- The (vendor_id, item_id) key covers it.
DROP INDEX idx_vendor_products_vendor;

-- +goose Down
CREATE INDEX idx_vendor_products_vendor ON vendor_products (vendor_id);

CREATE VIEW v_items_with_cheapest_vendor AS
SELECT DISTINCT ON (i.id) i.id AS item_id,
    i.name AS item_name,
    i.impa_code,
    i.default_unit_id,
    vp.id AS vendor_product_id,
    vp.vendor_id,
    v.name AS vendor_name,
    vp.vendor_sku,
    vp.cost_price AS lowest_cost,
    vp.last_quoted_at
   FROM items i
     LEFT JOIN vendor_products vp ON vp.item_id = i.id AND vp.is_active = true
     LEFT JOIN vendors v ON v.id = vp.vendor_id AND v.is_active = true
  WHERE i.is_active = true
  ORDER BY i.id, vp.cost_price;

COMMENT ON VIEW v_items_with_cheapest_vendor IS
  'Procurement lookup: for each active item, shows vendor with lowest cost_price. Items without a vendor_product still appear with vendor_id NULL.';

CREATE VIEW v_quotation_request_audit AS
SELECT q.id AS quotation_id,
    q.quotation_no,
    q.status AS quotation_status,
    qir.id AS request_id,
    qir.line_no,
    qir.request_text AS client_requested,
    qir.request_impa,
    qir.requested_qty,
    qir.requested_uom,
    qir.match_status,
    qir.source_type,
    qir.source_ref,
    i_match.id AS matched_item_id,
    i_match.name AS matched_item_name,
    i_match.impa_code AS matched_item_impa,
    qi.id AS quotation_item_id,
    qi.line_number AS quoted_line_number,
    qi.qty AS quoted_qty,
    qi.selling_price AS quoted_selling_price,
    qi.is_available AS quoted_is_available,
    i_offer.id AS offered_item_id,
    i_offer.name AS offered_item_name,
    qir.notes,
    qir.reviewed_by,
    qir.reviewed_at,
    qir.created_at,
    qir.updated_at
   FROM quotations q
     LEFT JOIN quotation_item_requests qir ON qir.quotation_id = q.id
     LEFT JOIN items i_match ON i_match.id = qir.matched_item_id
     LEFT JOIN quotation_items qi ON qi.request_id = qir.id
     LEFT JOIN items i_offer ON i_offer.id = qi.offered_item_id;

COMMENT ON VIEW v_quotation_request_audit IS
  'Owner-facing side-by-side: client_requested | matched_item_name | quoted_qty/price. One row per request line, repeated when 1 request maps to N quotation_items (1:N case). Quotations without requests still appear (LEFT JOIN, qir.* NULL). Order via ORDER BY quotation_id, line_no, quoted_line_number in queries.';
