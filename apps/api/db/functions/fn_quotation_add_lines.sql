-- Canonical current body of fn_quotation_add_lines (deployed by migration 00150).
CREATE OR REPLACE FUNCTION public.fn_quotation_add_lines(p_quotation_id bigint, p_items jsonb, p_user_id bigint, p_before_line bigint DEFAULT NULL::bigint)
 RETURNS bigint[]
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_items JSONB;
  v_item  JSONB;
  v_next  SMALLINT;
  v_id    BIGINT;
  v_ids   BIGINT[] := '{}';
  v_at    INT;
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Tambahkan minimal 1 baris produk.' USING ERRCODE = 'P0014';
  END IF;
  IF p_before_line IS NOT NULL THEN
    PERFORM fn_quotation_require_line(p_quotation_id, p_before_line);
  END IF;
  v_items := fn_prepare_quotation_lines(p_items, p_user_id);
  PERFORM fn_renew_entered_prices(p_quotation_id, v_items);

  SELECT COALESCE(MAX(line_number), 0) INTO v_next
  FROM quotation_items WHERE quotation_id = p_quotation_id AND item_type = 'product';
  -- The shipping line stays last.
  UPDATE quotation_items
  SET line_number = v_next + jsonb_array_length(v_items) + 1
  WHERE quotation_id = p_quotation_id AND item_type = 'shipping';

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_items) LOOP
    v_next := v_next + 1;
    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_item_id, requested_impa, requested_name,
      offered_item_id, vendor_product_id,
      qty, unit_id, selling_price, cost_price,
      is_available, is_checked, ship_destination, due_date,
      update_vendor_price, internal_note, created_by, updated_by
    ) VALUES (
      p_quotation_id, v_next, 'product',
      NULLIF((v_item->>'requested_item_id'),'')::BIGINT,
      v_item->>'requested_impa',
      v_item->>'requested_name',
      NULLIF((v_item->>'offered_item_id'),'')::BIGINT,
      NULLIF((v_item->>'vendor_product_id'),'')::BIGINT,
      (v_item->>'qty')::NUMERIC(12,2),
      (v_item->>'unit_id')::SMALLINT,
      (v_item->>'selling_price')::NUMERIC(15,2),
      NULLIF((v_item->>'cost_price'),'')::NUMERIC(15,2),
      COALESCE((v_item->>'is_available')::BOOLEAN, TRUE),
      COALESCE((v_item->>'is_checked')::BOOLEAN, TRUE),
      v_item->>'ship_destination',
      NULLIF((v_item->>'due_date'),'')::DATE,
      COALESCE((v_item->>'update_vendor_price')::BOOLEAN, FALSE),
      NULLIF(BTRIM(v_item->>'internal_note'), ''),
      p_user_id, p_user_id
    ) RETURNING id INTO v_id;
    v_ids := v_ids || v_id;
  END LOOP;

  -- Insert above the named line.
  IF p_before_line IS NOT NULL THEN
    SELECT COUNT(*) INTO v_at
    FROM quotation_items
    WHERE quotation_id = p_quotation_id AND item_type = 'product'
      AND line_number <= (SELECT line_number FROM quotation_items WHERE id = p_before_line);
    PERFORM fn_quotation_place_lines(p_quotation_id, v_ids, v_at);
  END IF;

  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'lines', NULL, p_user_id);
  RETURN v_ids;
END;
$function$
