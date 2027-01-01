-- +goose Up
-- PO lines run without gaps.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_create_purchase_order(p_quotation_id bigint, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_po_id        BIGINT;
  v_company_id   BIGINT;
  v_contact_id   BIGINT;
  v_ppn_on       BOOLEAN;
  v_ship_ppn     BOOLEAN;
  v_terms        TEXT;
  v_ref          TEXT;
  v_steps        JSONB;
BEGIN
  SELECT id INTO v_po_id FROM purchase_orders WHERE quotation_id = p_quotation_id;
  IF v_po_id IS NOT NULL THEN
    RETURN v_po_id;
  END IF;

  SELECT company_client_id, contact_id, ppn_enabled, shipping_ppn,
         NULLIF(btrim(payment_terms), ''), NULLIF(btrim(client_ref_no), ''), discount_steps
  INTO v_company_id, v_contact_id, v_ppn_on, v_ship_ppn, v_terms, v_ref, v_steps
  FROM quotations WHERE id = p_quotation_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  -- po_number is the client's own, entered later.
  INSERT INTO purchase_orders (
    quotation_id, company_client_id, contact_id,
    po_date, status, created_by, updated_by, ppn_enabled, shipping_ppn,
    payment_terms, client_ref_no, discount_steps
  ) VALUES (
    p_quotation_id, v_company_id, v_contact_id,
    CURRENT_DATE, 'PENDING', p_user_id, p_user_id, v_ppn_on, v_ship_ppn,
    v_terms, v_ref, v_steps
  ) RETURNING id INTO v_po_id;

  INSERT INTO purchase_order_items (
    po_id, quotation_item_id, line_number, item_type,
    offered_item_id, vendor_product_id, qty, unit_id, selling_price, cost_price,
    item_name, item_code, ship_destination, shipping_days,
    is_available, requested_name, requested_impa, created_by, updated_by
  )
  SELECT
    v_po_id, qi.id, ROW_NUMBER() OVER (ORDER BY qi.line_number), qi.item_type,
    qi.offered_item_id, vp.id, qi.qty, qi.unit_id, qi.selling_price, qi.cost_price,
    -- What the client accepted, frozen at send.
    COALESCE(NULLIF(qi.offered_name, ''), NULLIF(oi.name, ''), qi.requested_name, ''),
    CASE WHEN qi.offered_name IS NOT NULL THEN NULLIF(qi.offered_impa, '')
         WHEN oi.id IS NOT NULL THEN NULLIF(oi.impa_code, '')
         ELSE qi.requested_impa END,
    qi.ship_destination, qi.shipping_days,
    qi.is_available,
    -- The client's request travels with the line.
    CASE WHEN qi.item_type = 'product' THEN qi.requested_name END,
    CASE WHEN qi.item_type = 'product' THEN qi.requested_impa END,
    p_user_id, p_user_id
  FROM quotation_items qi
  LEFT JOIN items oi ON oi.id = qi.offered_item_id
  -- Only a link for the offered product is the line's supplier.
  LEFT JOIN vendor_products vp
    ON vp.id = qi.vendor_product_id AND vp.item_id = qi.offered_item_id
  WHERE qi.quotation_id = p_quotation_id
    -- A Tidak Ditawarkan request is never ordered.
    AND (qi.item_type <> 'product' OR qi.is_available)
  ORDER BY qi.line_number;

  -- Spread like quotation, offered only.
  PERFORM fn_po_spread_discount(v_po_id);

  RETURN v_po_id;
END;
$function$;
-- +goose StatementEnd

-- Stored lines close their gaps.
UPDATE purchase_order_items p SET line_number = -o.n
FROM (SELECT id, line_number, ROW_NUMBER() OVER (PARTITION BY po_id ORDER BY line_number) AS n
      FROM purchase_order_items) o
WHERE p.id = o.id AND o.line_number <> o.n;
-- Negative first keeps numbers unique.
UPDATE purchase_order_items SET line_number = -line_number WHERE line_number < 0;

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_create_purchase_order(p_quotation_id bigint, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_po_id        BIGINT;
  v_company_id   BIGINT;
  v_contact_id   BIGINT;
  v_ppn_on       BOOLEAN;
  v_ship_ppn     BOOLEAN;
  v_terms        TEXT;
  v_ref          TEXT;
  v_steps        JSONB;
BEGIN
  SELECT id INTO v_po_id FROM purchase_orders WHERE quotation_id = p_quotation_id;
  IF v_po_id IS NOT NULL THEN
    RETURN v_po_id;
  END IF;

  SELECT company_client_id, contact_id, ppn_enabled, shipping_ppn,
         NULLIF(btrim(payment_terms), ''), NULLIF(btrim(client_ref_no), ''), discount_steps
  INTO v_company_id, v_contact_id, v_ppn_on, v_ship_ppn, v_terms, v_ref, v_steps
  FROM quotations WHERE id = p_quotation_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  -- po_number is the client's own, entered later.
  INSERT INTO purchase_orders (
    quotation_id, company_client_id, contact_id,
    po_date, status, created_by, updated_by, ppn_enabled, shipping_ppn,
    payment_terms, client_ref_no, discount_steps
  ) VALUES (
    p_quotation_id, v_company_id, v_contact_id,
    CURRENT_DATE, 'PENDING', p_user_id, p_user_id, v_ppn_on, v_ship_ppn,
    v_terms, v_ref, v_steps
  ) RETURNING id INTO v_po_id;

  INSERT INTO purchase_order_items (
    po_id, quotation_item_id, line_number, item_type,
    offered_item_id, vendor_product_id, qty, unit_id, selling_price, cost_price,
    item_name, item_code, ship_destination, shipping_days,
    is_available, requested_name, requested_impa, created_by, updated_by
  )
  SELECT
    v_po_id, qi.id, qi.line_number, qi.item_type,
    qi.offered_item_id, vp.id, qi.qty, qi.unit_id, qi.selling_price, qi.cost_price,
    -- What the client accepted, frozen at send.
    COALESCE(NULLIF(qi.offered_name, ''), NULLIF(oi.name, ''), qi.requested_name, ''),
    CASE WHEN qi.offered_name IS NOT NULL THEN NULLIF(qi.offered_impa, '')
         WHEN oi.id IS NOT NULL THEN NULLIF(oi.impa_code, '')
         ELSE qi.requested_impa END,
    qi.ship_destination, qi.shipping_days,
    qi.is_available,
    -- The client's request travels with the line.
    CASE WHEN qi.item_type = 'product' THEN qi.requested_name END,
    CASE WHEN qi.item_type = 'product' THEN qi.requested_impa END,
    p_user_id, p_user_id
  FROM quotation_items qi
  LEFT JOIN items oi ON oi.id = qi.offered_item_id
  -- Only a link for the offered product is the line's supplier.
  LEFT JOIN vendor_products vp
    ON vp.id = qi.vendor_product_id AND vp.item_id = qi.offered_item_id
  WHERE qi.quotation_id = p_quotation_id
    -- A Tidak Ditawarkan request is never ordered.
    AND (qi.item_type <> 'product' OR qi.is_available)
  ORDER BY qi.line_number;

  -- Spread like quotation, offered only.
  PERFORM fn_po_spread_discount(v_po_id);

  RETURN v_po_id;
END;
$function$;
-- +goose StatementEnd
