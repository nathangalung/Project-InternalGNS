-- +goose Up
-- Line order, Note Internal, author marks.
ALTER TABLE quotation_items
  ADD COLUMN internal_note TEXT CHECK (char_length(internal_note) BETWEEN 1 AND 500),
  ADD COLUMN edited_by     BIGINT REFERENCES users(id) ON DELETE RESTRICT,
  ADD COLUMN edited_at     TIMESTAMPTZ,
  ADD CONSTRAINT quotation_items_edited_shape CHECK ((edited_by IS NULL) = (edited_at IS NULL)),
  -- Renumbering checks after the statement.
  DROP CONSTRAINT quotation_items_quotation_id_line_number_key,
  ADD CONSTRAINT quotation_items_quotation_id_line_number_key
    UNIQUE (quotation_id, line_number) DEFERRABLE INITIALLY IMMEDIATE;

-- Old edits have no known author.

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_place_lines(p_quotation_id bigint, p_ids bigint[], p_position integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_rest BIGINT[];
BEGIN
  -- Product lines number 1 to n.
  SELECT COALESCE(array_agg(id ORDER BY line_number), '{}') INTO v_rest
  FROM quotation_items
  WHERE quotation_id = p_quotation_id AND item_type = 'product' AND id <> ALL (p_ids);
  UPDATE quotation_items qi SET line_number = o.n
  FROM (
    SELECT t.id, t.n
    FROM unnest(v_rest[1:p_position - 1] || p_ids || v_rest[p_position:]
                -- The shipping line stays last.
                || ARRAY(SELECT id FROM quotation_items
                         WHERE quotation_id = p_quotation_id AND item_type = 'shipping'))
         WITH ORDINALITY AS t(id, n)
  ) o
  WHERE qi.id = o.id AND qi.line_number <> o.n;
END;
$function$;
-- +goose StatementEnd

-- Close gaps older deletes left.
ALTER TABLE quotation_items DISABLE TRIGGER USER;
SELECT fn_quotation_place_lines(id, '{}', 1) FROM quotations WHERE status = 'draft';
ALTER TABLE quotation_items ENABLE TRIGGER USER;

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_move_line(p_quotation_id bigint, p_line_id bigint, p_position integer, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_n INT;
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  PERFORM fn_quotation_line_of(p_quotation_id, p_line_id);
  SELECT COUNT(*) INTO v_n
  FROM quotation_items WHERE quotation_id = p_quotation_id AND item_type = 'product';
  IF p_position IS NULL OR p_position < 1 OR p_position > v_n THEN
    RAISE EXCEPTION 'Nomor harus antara 1 dan %.', v_n
      USING ERRCODE = 'P0014', COLUMN = 'position';
  END IF;
  PERFORM fn_quotation_place_lines(p_quotation_id, ARRAY[p_line_id], p_position);
  -- Leftover sen follow line order.
  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'lines', 'line:' || p_line_id, p_user_id);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_delete_line(p_quotation_id bigint, p_line_id bigint, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  PERFORM fn_quotation_line_of(p_quotation_id, p_line_id);
  PERFORM fn_quotation_part_free(p_quotation_id, 'line:' || p_line_id, p_user_id);
  IF (SELECT count(*) FROM quotation_items
      WHERE quotation_id = p_quotation_id AND item_type = 'product') <= 1 THEN
    RAISE EXCEPTION 'Quotation harus memiliki minimal satu baris.' USING ERRCODE = 'P0014';
  END IF;

  DELETE FROM quotation_edit_locks WHERE quotation_id = p_quotation_id AND part = 'line:' || p_line_id;
  DELETE FROM quotation_items WHERE id = p_line_id;
  PERFORM fn_quotation_place_lines(p_quotation_id, '{}', 1);

  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'lines', 'line:' || p_line_id, p_user_id);
END;
$function$;
-- +goose StatementEnd

DROP FUNCTION fn_quotation_add_lines(bigint, jsonb, bigint);
-- +goose StatementBegin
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
    RAISE EXCEPTION 'Tambahkan minimal satu baris produk.' USING ERRCODE = 'P0014';
  END IF;
  IF p_before_line IS NOT NULL THEN
    PERFORM fn_quotation_line_of(p_quotation_id, p_before_line);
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
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_update_line(p_quotation_id bigint, p_line_id bigint, p_item jsonb, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_item JSONB;
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  PERFORM fn_quotation_line_of(p_quotation_id, p_line_id);
  PERFORM fn_quotation_part_held(p_quotation_id, 'line:' || p_line_id, p_user_id);
  v_item := fn_prepare_quotation_lines(jsonb_build_array(p_item), p_user_id) -> 0;
  PERFORM fn_renew_entered_prices(p_quotation_id, jsonb_build_array(v_item));

  UPDATE quotation_items SET
    requested_item_id   = NULLIF((v_item->>'requested_item_id'),'')::BIGINT,
    requested_impa      = v_item->>'requested_impa',
    requested_name      = v_item->>'requested_name',
    offered_item_id     = NULLIF((v_item->>'offered_item_id'),'')::BIGINT,
    vendor_product_id   = NULLIF((v_item->>'vendor_product_id'),'')::BIGINT,
    qty                 = (v_item->>'qty')::NUMERIC(12,2),
    unit_id             = (v_item->>'unit_id')::SMALLINT,
    selling_price       = (v_item->>'selling_price')::NUMERIC(15,2),
    cost_price          = NULLIF((v_item->>'cost_price'),'')::NUMERIC(15,2),
    is_available        = COALESCE((v_item->>'is_available')::BOOLEAN, TRUE),
    is_checked          = COALESCE((v_item->>'is_checked')::BOOLEAN, is_checked),
    ship_destination    = v_item->>'ship_destination',
    due_date            = NULLIF((v_item->>'due_date'),'')::DATE,
    update_vendor_price = COALESCE((v_item->>'update_vendor_price')::BOOLEAN, FALSE),
    -- Absent keeps, blank clears.
    internal_note       = CASE WHEN v_item ? 'internal_note'
                               THEN NULLIF(BTRIM(v_item->>'internal_note'), '') ELSE internal_note END,
    edited_by           = p_user_id,
    edited_at           = NOW(),
    updated_by          = p_user_id
  WHERE id = p_line_id;

  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'line', 'line:' || p_line_id, p_user_id);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_set_line_offer(p_quotation_id bigint, p_line_id bigint, p_available boolean, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  PERFORM fn_quotation_line_of(p_quotation_id, p_line_id);
  PERFORM fn_quotation_part_free(p_quotation_id, 'line:' || p_line_id, p_user_id);

  IF p_available THEN
    -- Back on offer: the line is priced again by hand.
    UPDATE quotation_items SET is_available = TRUE, edited_by = p_user_id, edited_at = NOW(), updated_by = p_user_id WHERE id = p_line_id;
  ELSE
    -- Tidak Ditawarkan, as fn_prepare_quotation_lines stores it.
    UPDATE quotation_items
    SET is_available = FALSE, selling_price = 0, cost_price = NULL,
        vendor_product_id = NULL, update_vendor_price = FALSE,
        edited_by = p_user_id, edited_at = NOW(), updated_by = p_user_id
    WHERE id = p_line_id;
  END IF;

  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'line', 'line:' || p_line_id, p_user_id);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_create_quotation(p_company_client_id bigint, p_contact_id bigint, p_client_ref_no text, p_vessel_name text, p_payment_terms text, p_validity_days integer, p_discount_pct numeric, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_created_by bigint, p_notes text DEFAULT NULL::text, p_status text DEFAULT 'draft'::text, p_ppn_enabled boolean DEFAULT true, p_shipping_ppn boolean DEFAULT true, p_discount_steps jsonb DEFAULT NULL::jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_quotation_id        BIGINT;
  v_quotation_no        TEXT;
  v_company_name        VARCHAR;
  v_contact_name        VARCHAR;
  v_item                JSONB;
  v_line_no             SMALLINT := 0;
  v_total_produk        NUMERIC(15,2) := 0;
  v_total               NUMERIC(15,2) := 0;
  v_total_discount      NUMERIC(15,2) := 0;
  v_qty                 NUMERIC(12,2);
  v_selling_price       NUMERIC(15,2);
  v_pct                 NUMERIC(5,2);
  v_line                NUMERIC(15,2);
  v_dpp                 NUMERIC(15,2) := 0;
  v_ppn                 NUMERIC(15,2) := 0;
BEGIN
  -- 1. Validation
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Quotation harus memiliki minimal satu baris.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100. Nilai yang dikirim %.', p_discount_pct
      USING ERRCODE = 'P0014';
  END IF;

  -- Number first, before any lock.
  -- The counter row is then the first lock this transaction takes, so the
  -- line preparation (fn_link_vendor_item, trg_fn_sync_vendor_cost) never
  -- holds a row another creator needs while it waits for the counter. A
  -- refused quotation rolls the number back with it.
  v_quotation_no := fn_next_doc_no('Q');

  -- The pct the lines inherit, at column scale.
  p_discount_steps := fn_discount_steps_norm(p_discount_steps);
  v_pct := CASE WHEN p_discount_steps IS NULL THEN p_discount_pct ELSE 0 END;

  -- 2. Snapshot company_client_name + contact_name
  SELECT name INTO v_company_name
  FROM company_client WHERE id = p_company_client_id AND is_active = TRUE;

  IF v_company_name IS NULL THEN
    RAISE EXCEPTION 'Klien tidak ditemukan atau sudah nonaktif. Pilih klien lain.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_contact_id IS NOT NULL THEN
    SELECT name INTO v_contact_name
    FROM company_contacts
    WHERE id = p_contact_id AND company_id = p_company_client_id AND is_active = TRUE;

    IF v_contact_name IS NULL THEN
      RAISE EXCEPTION 'Narahubung tidak ditemukan, sudah nonaktif, atau bukan milik klien ini.'
        USING ERRCODE = 'P0014';
    END IF;
  END IF;

  -- Lines are prepared after the client checks, as fn_quotation_update_line
  -- prepares them after its row lock and status checks.
  p_items := fn_prepare_quotation_lines(p_items, p_created_by);
  PERFORM fn_renew_entered_prices(NULL, p_items);

  -- 3. Pre-calculate totals. The discount is gross minus net per line, as
  -- quotation_items.subtotal and v_po_totals round them, so the header
  -- subtotal is the sum of the line subtotals. DPP and PPN are rounded per
  -- line and summed, as v_po_totals and fn_create_invoice do.
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_item->>'qty')::NUMERIC(12,2);
    v_selling_price := (v_item->>'selling_price')::NUMERIC(15,2);
    v_line := ROUND(v_qty * v_selling_price * (1 - v_pct / 100), 2);

    v_total          := v_total + (v_qty * v_selling_price);
    v_total_produk   := v_total_produk + (v_qty * v_selling_price);
    v_total_discount := v_total_discount
                        + ROUND(v_qty * v_selling_price, 2)
                        - v_line;
    v_dpp            := v_dpp + fn_line_dpp(v_line);
    v_ppn            := v_ppn + fn_line_ppn(v_line);
  END LOOP;

  IF p_shipping_cost IS NOT NULL AND p_shipping_cost > 0 THEN
    v_total := v_total + p_shipping_cost;
    v_dpp   := v_dpp + fn_line_dpp(p_shipping_cost);
    v_ppn   := v_ppn + fn_line_ppn(p_shipping_cost);
  END IF;

  -- 5. INSERT header
  INSERT INTO quotations (
    quotation_no, version, company_client_id, company_client_name,
    contact_id, contact_name,
    client_ref_no, vessel_name, status,
    payment_terms, validity_days, discount_pct, discount_steps,
    total_produk, total, total_discount,
    dpp_nilai_lain, ppn_amount, grand_total,
    notes, created_by, updated_by, ppn_enabled, shipping_ppn
  ) VALUES (
    v_quotation_no, 1, p_company_client_id, v_company_name,
    p_contact_id, v_contact_name,
    p_client_ref_no, p_vessel_name, p_status,
    p_payment_terms, p_validity_days, v_pct, p_discount_steps,
    v_total_produk, v_total, v_total_discount,
    v_dpp, v_ppn, v_total - v_total_discount + v_ppn,
    p_notes, p_created_by, p_created_by, p_ppn_enabled, p_shipping_ppn
  ) RETURNING id INTO v_quotation_id;

  -- 6. INSERT product items
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_line_no := v_line_no + 1;
    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_item_id, requested_impa, requested_name,
      offered_item_id, vendor_product_id,
      qty, unit_id, selling_price, cost_price,
      is_available, is_checked, ship_destination, due_date,
      update_vendor_price, internal_note, created_by, updated_by
    ) VALUES (
      v_quotation_id,
      v_line_no,
      'product',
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
      p_created_by, p_created_by
    );
  END LOOP;

  -- 7. INSERT shipping line
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    v_line_no := v_line_no + 1;
    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_name,
      qty, unit_id, selling_price,
      ship_destination, shipping_days,
      created_by, updated_by
    ) VALUES (
      v_quotation_id,
      v_line_no,
      'shipping',
      'SHIPPING' || COALESCE(' - ' || p_shipping_address, ''),
      1,
      (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
      COALESCE(p_shipping_cost, 0),
      p_shipping_address,
      p_shipping_days,
      p_created_by, p_created_by
    );
  END IF;

  PERFORM fn_recompute_quotation_totals(v_quotation_id);

  -- Created past draft, it is filed.
  IF p_status <> 'draft' THEN
    PERFORM fn_freeze_quotation_offer(v_quotation_id);
  END IF;

  RETURN v_quotation_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_revise_quotation(p_quotation_id bigint, p_user_id bigint, p_note text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_orig   quotations%ROWTYPE;
  v_new_id BIGINT;
  v_new_no TEXT;
  v_base   TEXT;
  v_rev    INTEGER;
  v_learn  TEXT;
BEGIN
  SELECT * INTO v_orig
  FROM quotations
  WHERE id = p_quotation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_orig.status <> 'sent' THEN
    RAISE EXCEPTION 'Hanya quotation berstatus Dikirim yang dapat direvisi. Status saat ini %.',
      fn_quotation_status_label(v_orig.status)
      USING ERRCODE = 'P0012';
  END IF;

  -- Version n+1 prints as Rev.n on the base number.
  -- Count every revision, cancelled included, never reuse.
  v_base := regexp_replace(v_orig.quotation_no, ' Rev\.[0-9]+$', '');
  SELECT GREATEST(v_orig.version,
                  COALESCE(MAX(substring(quotation_no FROM ' Rev\.([0-9]+)$')::int), 0) + 1)
  INTO v_rev
  FROM quotations
  WHERE starts_with(quotation_no, v_base || ' Rev.');
  v_new_no := v_base || ' Rev.' || v_rev;

  INSERT INTO quotations (
    quotation_no, version, parent_id,
    company_client_id, company_client_name, contact_id, contact_name,
    client_ref_no, vessel_name, status, notes,
    payment_terms, validity_days, discount_pct, discount_steps,
    total_produk, total, total_discount,
    dpp_nilai_lain, ppn_amount, grand_total,
    created_by, updated_by, ppn_enabled, shipping_ppn
  ) VALUES (
    v_new_no, v_rev + 1, v_orig.id,
    v_orig.company_client_id, v_orig.company_client_name, v_orig.contact_id, v_orig.contact_name,
    v_orig.client_ref_no, v_orig.vessel_name, 'draft', v_orig.notes,
    v_orig.payment_terms, v_orig.validity_days, v_orig.discount_pct, v_orig.discount_steps,
    v_orig.total_produk, v_orig.total, v_orig.total_discount,
    -- The lines are copied as they are, so their tax is too.
    v_orig.dpp_nilai_lain, v_orig.ppn_amount, v_orig.grand_total,
    p_user_id, p_user_id, v_orig.ppn_enabled, v_orig.shipping_ppn
  ) RETURNING id INTO v_new_id;

  UPDATE quotation_status_history
  SET note = 'Revisi dari ' || v_orig.quotation_no
  WHERE quotation_id = v_new_id;

  INSERT INTO quotation_item_requests (
    quotation_id, line_no, request_text, request_impa,
    requested_qty, requested_uom, matched_item_id, match_status,
    source_type, source_ref, notes, reviewed_by, reviewed_at,
    created_by, updated_by
  )
  SELECT v_new_id, r.line_no, r.request_text, r.request_impa,
         r.requested_qty, r.requested_uom, r.matched_item_id, r.match_status,
         r.source_type, r.source_ref, r.notes, r.reviewed_by, r.reviewed_at,
         p_user_id, p_user_id
  FROM quotation_item_requests r
  WHERE r.quotation_id = v_orig.id;

  -- The copy teaches trg_learn_match nothing.
  v_learn := current_setting('gns.learn_match', true);
  PERFORM set_config('gns.learn_match', 'off', true);

  -- Vendor cost sync stays off: the copy quotes no new price.
  -- A retired unit is left out, so the revision asks for a current one.
  INSERT INTO quotation_items (
    quotation_id, line_number, item_type,
    requested_item_id, requested_impa, requested_name,
    offered_item_id, vendor_product_id,
    qty, unit_id, selling_price, cost_price, discount_pct, discount_share,
    is_available, is_checked, ship_destination, due_date, shipping_days,
    update_vendor_price, request_id, internal_note,
    created_by, created_at, edited_by, edited_at, updated_by
  )
  -- An old gap ends here.
  SELECT v_new_id, ROW_NUMBER() OVER (ORDER BY qi.item_type = 'shipping', qi.line_number), qi.item_type,
         qi.requested_item_id, qi.requested_impa, qi.requested_name,
         qi.offered_item_id, qi.vendor_product_id,
         qi.qty, u.id, qi.selling_price, qi.cost_price, qi.discount_pct, qi.discount_share,
         qi.is_available, qi.is_checked, qi.ship_destination, qi.due_date, qi.shipping_days,
         FALSE, nr.id, qi.internal_note,
         -- Marks name who typed them.
         qi.created_by, qi.created_at, qi.edited_by, qi.edited_at, p_user_id
  FROM quotation_items qi
  LEFT JOIN units u ON u.id = qi.unit_id AND u.is_active
  LEFT JOIN quotation_item_requests orr ON orr.id = qi.request_id
  LEFT JOIN quotation_item_requests nr
         ON nr.quotation_id = v_new_id AND nr.line_no = orr.line_no
  WHERE qi.quotation_id = v_orig.id
  ORDER BY qi.line_number;

  PERFORM set_config('gns.learn_match', COALESCE(v_learn, ''), true);

  UPDATE quotations
  SET status     = 'revision',
      updated_by = p_user_id
  WHERE id = v_orig.id;

  INSERT INTO quotation_status_history
    (quotation_id, from_status, to_status, note, changed_by)
  VALUES
    (v_orig.id, 'sent', 'revision',
     COALESCE(NULLIF(BTRIM(p_note), ''), 'Direvisi menjadi ' || v_new_no),
     p_user_id);

  RETURN v_new_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_change_purchase_status(p_id bigint, p_if_match integer, p_to text, p_user_id bigint, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_p       purchases%ROWTYPE;
  v_reason  TEXT := NULLIF(BTRIM(p_reason), '');
  v_ids     BIGINT[];
  v_orig    NUMERIC[];
  v_i       INT;
  l         RECORD;
  v_open    NUMERIC;
  v_po_qty  NUMERIC;
  v_stock   NUMERIC;
  v_have    NUMERIC;
  v_value   NUMERIC;
  v_version INT;
BEGIN
  SELECT * INTO v_p FROM purchases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_p.row_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF p_to = v_p.status THEN
    RETURN v_p.row_version;
  END IF;
  -- Mirrors purchases.Transitions.
  IF NOT ((v_p.status = 'ordered' AND p_to IN ('shipped', 'received', 'cancelled'))
          OR (v_p.status = 'shipped' AND p_to IN ('ordered', 'received', 'cancelled'))
          OR (v_p.status = 'received' AND p_to = 'cancelled')) THEN
    RAISE EXCEPTION 'Status pembelian ini tidak dapat diubah ke %.',
      CASE p_to WHEN 'ordered' THEN 'Dipesan' WHEN 'shipped' THEN 'Dikirim' WHEN 'received' THEN 'Diterima'
                WHEN 'cancelled' THEN 'Dibatalkan' ELSE p_to END
      USING ERRCODE = 'P0012';
  END IF;
  IF p_to = 'cancelled' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'Isi alasan pembatalan.'
      USING ERRCODE = 'P0014', COLUMN = 'reason';
  END IF;

  IF p_to = 'received' AND v_p.receipt_object_key IS NULL THEN
    RAISE EXCEPTION 'Unggah berkas nota dulu sebelum barang diterima.'
      USING ERRCODE = 'P0014', COLUMN = 'receipt';
  END IF;

  -- POs, then items, then lines.
  PERFORM 1 FROM purchase_orders
  WHERE id IN (SELECT pi.po_id FROM purchase_lines pl
               JOIN purchase_order_items pi ON pi.id = pl.po_item_id
               WHERE pl.purchase_id = p_id)
  ORDER BY id FOR UPDATE;
  PERFORM fn_stock_lock(ARRAY(SELECT item_id FROM purchase_lines WHERE purchase_id = p_id));

  IF p_to = 'received' THEN
    SELECT array_agg(id ORDER BY id), array_agg(po_qty ORDER BY id) INTO v_ids, v_orig
    FROM purchase_lines WHERE purchase_id = p_id;
    -- Earlier lines count as covered.
    UPDATE purchases SET status = 'received', received_at = NOW(), received_by = p_user_id, updated_by = p_user_id WHERE id = p_id RETURNING row_version INTO v_version;
    UPDATE purchase_lines SET po_qty = 0 WHERE purchase_id = p_id AND po_item_id IS NOT NULL;
    FOR v_i IN 1 .. COALESCE(array_length(v_ids, 1), 0) LOOP
      SELECT pl.id, pl.item_id, pl.unit_id, pl.qty, pl.line_total, pl.shipping_share, pl.po_item_id,
             pi.po_id, it.name AS item_name, it.kind
        INTO l
      FROM purchase_lines pl
      JOIN items it ON it.id = pl.item_id
      LEFT JOIN purchase_order_items pi ON pi.id = pl.po_item_id
      WHERE pl.id = v_ids[v_i];
      v_po_qty := 0;
      IF l.po_item_id IS NOT NULL THEN
        SELECT c.open_qty INTO v_open FROM fn_po_line_coverage(l.po_id) c WHERE c.line_id = l.po_item_id;
        v_po_qty := LEAST(v_orig[v_i], COALESCE(v_open, 0));
        UPDATE purchase_lines SET po_qty = v_po_qty WHERE id = l.id;
      END IF;
      v_stock := l.qty - v_po_qty;
      IF v_stock > 0 THEN
        IF l.kind <> 'goods' THEN
          RAISE EXCEPTION 'Jumlah % melebihi kebutuhan PO dan jasa tidak bisa masuk stok. Kurangi jumlahnya.', l.item_name
            USING ERRCODE = 'P0014', COLUMN = format('lines[%s].qty', v_i - 1);
        END IF;
        PERFORM fn_stock_post(l.item_id, l.unit_id, 'purchase', v_stock,
          l.line_total + l.shipping_share - fn_purchase_line_po_cost(l.line_total, l.shipping_share, l.qty, v_po_qty),
          v_p.purchase_date, l.id, NULL, NULL, NULL, p_user_id);
      END IF;
    END LOOP;
    -- Unpriced links take nota prices.
    PERFORM 1 FROM vendor_products
    WHERE vendor_id = v_p.vendor_id AND item_id IN (SELECT item_id FROM purchase_lines WHERE purchase_id = p_id)
    ORDER BY item_id FOR UPDATE;
    UPDATE vendor_products vp
       SET cost_price = t.unit_price, last_quoted_at = v_p.purchase_date, updated_by = p_user_id
      FROM (SELECT DISTINCT ON (item_id) item_id, unit_price
            FROM purchase_lines WHERE purchase_id = p_id ORDER BY item_id, id) t
     WHERE vp.vendor_id = v_p.vendor_id AND vp.item_id = t.item_id AND vp.cost_price = 0;
  ELSIF p_to = 'cancelled' THEN
    -- Stock parts leave at cost.
    IF v_p.status = 'received' THEN
      FOR l IN
        SELECT pl.id, pl.item_id, pl.unit_id, it.name AS item_name, u.code AS unit_code, SUM(sm.qty) AS qty, SUM(sm.amount) AS amount
        FROM purchase_lines pl
        JOIN items it ON it.id = pl.item_id
        JOIN units u ON u.id = pl.unit_id
        JOIN stock_movements sm ON sm.purchase_line_id = pl.id AND sm.kind = 'purchase'
        WHERE pl.purchase_id = p_id
        GROUP BY pl.id, it.name, u.code
        ORDER BY pl.id
      LOOP
        SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(amount), 0) INTO v_have, v_value
        FROM stock_movements WHERE item_id = l.item_id AND unit_id = l.unit_id;
        IF v_have < l.qty THEN
          RAISE EXCEPTION 'Stok % tinggal % %, kurang dari % % yang masuk dari pembelian ini. Kembalikan dulu ke stok yang sudah diambil.',
            l.item_name, fn_qty_text(v_have), l.unit_code, fn_qty_text(l.qty), l.unit_code
            USING ERRCODE = 'P0013';
        END IF;
        PERFORM fn_stock_post(l.item_id, l.unit_id, 'purchase_cancel', -l.qty,
          -- No rest is worth nothing.
          -CASE WHEN v_have = l.qty THEN v_value WHEN l.amount < v_value THEN l.amount END, NULL, l.id, NULL, NULL, NULL, p_user_id);
      END LOOP;
    END IF;
    UPDATE purchases SET status = 'cancelled', cancel_reason = v_reason, updated_by = p_user_id
    WHERE id = p_id RETURNING row_version INTO v_version;
  ELSE
    UPDATE purchases SET status = p_to, updated_by = p_user_id
    WHERE id = p_id RETURNING row_version INTO v_version;
  END IF;

  -- The trigger bumps row_version.
  INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
  VALUES (p_id, v_p.status, p_to, CASE p_to WHEN 'received' THEN 'Barang diterima' WHEN 'cancelled' THEN v_reason END, p_user_id);
  RETURN v_version;
END;
$function$;
-- +goose StatementEnd

-- Receiving is its own step.
DROP FUNCTION fn_purchase_save(bigint, integer, bigint, bigint, date, text, numeric, text, jsonb, boolean, date);
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_save(p_id bigint, p_if_match integer, p_user_id bigint, p_vendor_id bigint, p_date date, p_receipt_no text, p_shipping_cost numeric, p_notes text, p_lines jsonb, p_expected_date date)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id      BIGINT := p_id;
  v_status  TEXT;
  v_version INT;
  v_receipt TEXT := NULLIF(BTRIM(p_receipt_no), '');
  v_n       INT := CASE jsonb_typeof(p_lines) WHEN 'array' THEN jsonb_array_length(p_lines) ELSE 0 END;
  v_line    JSONB;
  v_i       INT;
  v_item    BIGINT;
  v_unit    SMALLINT;
  v_qty     NUMERIC;
  v_price   NUMERIC;
  v_po_item BIGINT;
  v_kind    TEXT;
  r         RECORD;
BEGIN
  IF v_id IS NOT NULL THEN
    SELECT status, row_version INTO v_status, v_version FROM purchases WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
        USING ERRCODE = 'P0011';
    END IF;
    IF v_version <> p_if_match THEN
      RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
        USING ERRCODE = 'P0010';
    END IF;
    IF v_status NOT IN ('ordered', 'shipped') THEN
      RAISE EXCEPTION 'Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah.'
        USING ERRCODE = 'P0013';
    END IF;
  END IF;
  IF v_receipt IS NOT NULL AND EXISTS (
       SELECT 1 FROM purchases
       WHERE vendor_id = p_vendor_id AND lower(receipt_no) = lower(v_receipt)
         AND status <> 'cancelled' AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'Nomor nota ini sudah dicatat untuk vendor yang sama.'
      USING ERRCODE = 'P0014', COLUMN = 'receiptNo';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND is_active) THEN
    RAISE EXCEPTION 'Vendor tidak ditemukan atau sudah nonaktif. Pilih vendor lain.'
      USING ERRCODE = 'P0014', COLUMN = 'vendorId';
  END IF;
  IF p_date IS NULL OR p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal pembelian tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal pembelian terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_expected_date < p_date THEN
    RAISE EXCEPTION 'Perkiraan tiba tidak boleh sebelum tanggal pembelian.'
      USING ERRCODE = 'P0014', COLUMN = 'expectedDate';
  END IF;
  IF COALESCE(p_shipping_cost, 0) < 0 THEN
    RAISE EXCEPTION 'Ongkir tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'shippingCost';
  END IF;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Isi minimal satu baris pembelian.'
      USING ERRCODE = 'P0014', COLUMN = 'lines';
  END IF;
  IF v_n > 200 THEN
    RAISE EXCEPTION 'Satu pembelian paling banyak 200 baris.'
      USING ERRCODE = 'P0014', COLUMN = 'lines';
  END IF;

  -- POs before lines, id order.
  PERFORM 1 FROM purchase_orders
  WHERE id IN (SELECT pi.po_id FROM purchase_order_items pi
               WHERE pi.id IN (SELECT NULLIF(e->>'poItemId', '')::BIGINT FROM jsonb_array_elements(p_lines) e))
  ORDER BY id FOR SHARE;

  IF v_id IS NULL THEN
    INSERT INTO purchases (purchase_no, vendor_id, purchase_date, receipt_no, shipping_cost, notes, expected_date, created_by, updated_by)
    VALUES (fn_next_doc_no('PB'), p_vendor_id, p_date, v_receipt, COALESCE(p_shipping_cost, 0),
            NULLIF(BTRIM(p_notes), ''), p_expected_date, p_user_id, p_user_id)
    RETURNING id INTO v_id;
    INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
    VALUES (v_id, NULL, 'ordered', 'Pembelian dibuat', p_user_id);
  ELSE
    UPDATE purchases
       SET vendor_id = p_vendor_id, purchase_date = p_date, receipt_no = v_receipt,
           shipping_cost = COALESCE(p_shipping_cost, 0), notes = NULLIF(BTRIM(p_notes), ''),
           expected_date = p_expected_date, updated_by = p_user_id
     WHERE id = v_id;
    DELETE FROM purchase_lines WHERE purchase_id = v_id;
  END IF;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_line := p_lines->v_i;
    v_item := NULLIF(v_line->>'itemId', '')::BIGINT;
    v_unit := NULLIF(v_line->>'unitId', '')::SMALLINT;
    v_qty := NULLIF(v_line->>'qty', '')::NUMERIC;
    v_price := NULLIF(v_line->>'unitPrice', '')::NUMERIC;
    v_po_item := NULLIF(v_line->>'poItemId', '')::BIGINT;
    SELECT kind INTO v_kind FROM items WHERE id = v_item AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produk tidak ditemukan atau sudah nonaktif.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].itemId', v_i);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM units WHERE id = v_unit) THEN
      RAISE EXCEPTION 'Satuan tidak ditemukan. Pilih satuan lain.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitId', v_i);
    END IF;
    PERFORM fn_refuse_retired_unit(v_unit, NULL, format('lines[%s].unitId', v_i));
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Jumlah harus lebih dari 0.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].qty', v_i);
    END IF;
    IF v_price IS NULL OR v_price < 0 THEN
      RAISE EXCEPTION 'Harga satuan tidak boleh negatif.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitPrice', v_i);
    END IF;
    IF v_po_item IS NULL THEN
      IF v_kind <> 'goods' THEN
        RAISE EXCEPTION 'Jasa dan Pengiriman tidak bisa masuk stok. Pilih baris PO-nya.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
    ELSE
      SELECT pi.item_type, pi.offered_item_id, pi.unit_id, u.code AS unit_code, po.status,
             EXISTS (SELECT 1 FROM fn_po_billed_lines(pi.po_id) b WHERE b.line_id = pi.id) AS billed
        INTO r
      FROM purchase_order_items pi
      JOIN purchase_orders po ON po.id = pi.po_id
      LEFT JOIN units u ON u.id = pi.unit_id
      WHERE pi.id = v_po_item;
      IF NOT FOUND OR r.item_type <> 'product' OR r.status = 'CANCELLED' THEN
        RAISE EXCEPTION 'PO ini sudah dibatalkan atau barisnya sudah dihapus. Pilih Stok atau baris PO lain.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF r.unit_id IS NULL OR r.offered_item_id IS NULL THEN
        RAISE EXCEPTION 'Baris PO ini belum punya produk atau satuan. Lengkapi lewat Ubah PO.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF r.offered_item_id <> v_item OR r.unit_id <> v_unit THEN
        RAISE EXCEPTION 'Produk dan satuan harus sama dengan baris PO (%).', r.unit_code
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF NOT r.billed THEN
        RAISE EXCEPTION 'Baris ini ditagih lewat PO jasanya sendiri. Catat pembeliannya di PO itu.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
    END IF;
    INSERT INTO purchase_lines (purchase_id, item_id, unit_id, qty, unit_price, po_item_id, po_qty)
    VALUES (v_id, v_item, v_unit, v_qty, v_price, v_po_item, CASE WHEN v_po_item IS NOT NULL THEN v_qty END);
  END LOOP;

  -- Link only, receive prices.
  PERFORM fn_link_vendor_item(p_vendor_id, l.item_id, 0, p_user_id)
  FROM (SELECT DISTINCT item_id FROM purchase_lines WHERE purchase_id = v_id ORDER BY item_id) l;
  PERFORM fn_purchase_spread_shipping(v_id);
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

-- +goose Down
DROP FUNCTION fn_quotation_add_lines(bigint, jsonb, bigint, bigint);
DROP FUNCTION fn_quotation_move_line(bigint, bigint, integer, bigint);
DROP FUNCTION fn_quotation_place_lines(bigint, bigint[], integer);
DROP FUNCTION fn_purchase_save(bigint, integer, bigint, bigint, date, text, numeric, text, jsonb, date);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_delete_line(p_quotation_id bigint, p_line_id bigint, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  PERFORM fn_quotation_line_of(p_quotation_id, p_line_id);
  PERFORM fn_quotation_part_free(p_quotation_id, 'line:' || p_line_id, p_user_id);
  IF (SELECT count(*) FROM quotation_items
      WHERE quotation_id = p_quotation_id AND item_type = 'product') <= 1 THEN
    RAISE EXCEPTION 'Quotation harus memiliki minimal satu baris.' USING ERRCODE = 'P0014';
  END IF;

  DELETE FROM quotation_edit_locks WHERE quotation_id = p_quotation_id AND part = 'line:' || p_line_id;
  DELETE FROM quotation_items WHERE id = p_line_id;

  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'lines', 'line:' || p_line_id, p_user_id);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_add_lines(p_quotation_id bigint, p_items jsonb, p_user_id bigint)
 RETURNS bigint[]
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_items JSONB;
  v_item  JSONB;
  v_next  SMALLINT;
  v_id    BIGINT;
  v_ids   BIGINT[] := '{}';
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Tambahkan minimal satu baris produk.' USING ERRCODE = 'P0014';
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
      update_vendor_price, created_by, updated_by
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
      p_user_id, p_user_id
    ) RETURNING id INTO v_id;
    v_ids := v_ids || v_id;
  END LOOP;

  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'lines', NULL, p_user_id);
  RETURN v_ids;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_update_line(p_quotation_id bigint, p_line_id bigint, p_item jsonb, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_item JSONB;
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  PERFORM fn_quotation_line_of(p_quotation_id, p_line_id);
  PERFORM fn_quotation_part_held(p_quotation_id, 'line:' || p_line_id, p_user_id);
  v_item := fn_prepare_quotation_lines(jsonb_build_array(p_item), p_user_id) -> 0;
  PERFORM fn_renew_entered_prices(p_quotation_id, jsonb_build_array(v_item));

  UPDATE quotation_items SET
    requested_item_id   = NULLIF((v_item->>'requested_item_id'),'')::BIGINT,
    requested_impa      = v_item->>'requested_impa',
    requested_name      = v_item->>'requested_name',
    offered_item_id     = NULLIF((v_item->>'offered_item_id'),'')::BIGINT,
    vendor_product_id   = NULLIF((v_item->>'vendor_product_id'),'')::BIGINT,
    qty                 = (v_item->>'qty')::NUMERIC(12,2),
    unit_id             = (v_item->>'unit_id')::SMALLINT,
    selling_price       = (v_item->>'selling_price')::NUMERIC(15,2),
    cost_price          = NULLIF((v_item->>'cost_price'),'')::NUMERIC(15,2),
    is_available        = COALESCE((v_item->>'is_available')::BOOLEAN, TRUE),
    is_checked          = COALESCE((v_item->>'is_checked')::BOOLEAN, is_checked),
    ship_destination    = v_item->>'ship_destination',
    due_date            = NULLIF((v_item->>'due_date'),'')::DATE,
    update_vendor_price = COALESCE((v_item->>'update_vendor_price')::BOOLEAN, FALSE),
    updated_by          = p_user_id
  WHERE id = p_line_id;

  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'line', 'line:' || p_line_id, p_user_id);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_set_line_offer(p_quotation_id bigint, p_line_id bigint, p_available boolean, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  PERFORM fn_quotation_line_of(p_quotation_id, p_line_id);
  PERFORM fn_quotation_part_free(p_quotation_id, 'line:' || p_line_id, p_user_id);

  IF p_available THEN
    -- Back on offer: the line is priced again by hand.
    UPDATE quotation_items SET is_available = TRUE, updated_by = p_user_id WHERE id = p_line_id;
  ELSE
    -- Tidak Ditawarkan, as fn_prepare_quotation_lines stores it.
    UPDATE quotation_items
    SET is_available = FALSE, selling_price = 0, cost_price = NULL,
        vendor_product_id = NULL, update_vendor_price = FALSE, updated_by = p_user_id
    WHERE id = p_line_id;
  END IF;

  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'line', 'line:' || p_line_id, p_user_id);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_create_quotation(p_company_client_id bigint, p_contact_id bigint, p_client_ref_no text, p_vessel_name text, p_payment_terms text, p_validity_days integer, p_discount_pct numeric, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_created_by bigint, p_notes text DEFAULT NULL::text, p_status text DEFAULT 'draft'::text, p_ppn_enabled boolean DEFAULT true, p_shipping_ppn boolean DEFAULT true, p_discount_steps jsonb DEFAULT NULL::jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_quotation_id        BIGINT;
  v_quotation_no        TEXT;
  v_company_name        VARCHAR;
  v_contact_name        VARCHAR;
  v_item                JSONB;
  v_line_no             SMALLINT := 0;
  v_total_produk        NUMERIC(15,2) := 0;
  v_total               NUMERIC(15,2) := 0;
  v_total_discount      NUMERIC(15,2) := 0;
  v_qty                 NUMERIC(12,2);
  v_selling_price       NUMERIC(15,2);
  v_pct                 NUMERIC(5,2);
  v_line                NUMERIC(15,2);
  v_dpp                 NUMERIC(15,2) := 0;
  v_ppn                 NUMERIC(15,2) := 0;
BEGIN
  -- 1. Validation
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Quotation harus memiliki minimal satu baris.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100. Nilai yang dikirim %.', p_discount_pct
      USING ERRCODE = 'P0014';
  END IF;

  -- Number first, before any lock.
  -- The counter row is then the first lock this transaction takes, so the
  -- line preparation (fn_link_vendor_item, trg_fn_sync_vendor_cost) never
  -- holds a row another creator needs while it waits for the counter. A
  -- refused quotation rolls the number back with it.
  v_quotation_no := fn_next_doc_no('Q');

  -- The pct the lines inherit, at column scale.
  p_discount_steps := fn_discount_steps_norm(p_discount_steps);
  v_pct := CASE WHEN p_discount_steps IS NULL THEN p_discount_pct ELSE 0 END;

  -- 2. Snapshot company_client_name + contact_name
  SELECT name INTO v_company_name
  FROM company_client WHERE id = p_company_client_id AND is_active = TRUE;

  IF v_company_name IS NULL THEN
    RAISE EXCEPTION 'Klien tidak ditemukan atau sudah nonaktif. Pilih klien lain.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_contact_id IS NOT NULL THEN
    SELECT name INTO v_contact_name
    FROM company_contacts
    WHERE id = p_contact_id AND company_id = p_company_client_id AND is_active = TRUE;

    IF v_contact_name IS NULL THEN
      RAISE EXCEPTION 'Narahubung tidak ditemukan, sudah nonaktif, atau bukan milik klien ini.'
        USING ERRCODE = 'P0014';
    END IF;
  END IF;

  -- Lines are prepared after the client checks, as fn_quotation_update_line
  -- prepares them after its row lock and status checks.
  p_items := fn_prepare_quotation_lines(p_items, p_created_by);
  PERFORM fn_renew_entered_prices(NULL, p_items);

  -- 3. Pre-calculate totals. The discount is gross minus net per line, as
  -- quotation_items.subtotal and v_po_totals round them, so the header
  -- subtotal is the sum of the line subtotals. DPP and PPN are rounded per
  -- line and summed, as v_po_totals and fn_create_invoice do.
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_item->>'qty')::NUMERIC(12,2);
    v_selling_price := (v_item->>'selling_price')::NUMERIC(15,2);
    v_line := ROUND(v_qty * v_selling_price * (1 - v_pct / 100), 2);

    v_total          := v_total + (v_qty * v_selling_price);
    v_total_produk   := v_total_produk + (v_qty * v_selling_price);
    v_total_discount := v_total_discount
                        + ROUND(v_qty * v_selling_price, 2)
                        - v_line;
    v_dpp            := v_dpp + fn_line_dpp(v_line);
    v_ppn            := v_ppn + fn_line_ppn(v_line);
  END LOOP;

  IF p_shipping_cost IS NOT NULL AND p_shipping_cost > 0 THEN
    v_total := v_total + p_shipping_cost;
    v_dpp   := v_dpp + fn_line_dpp(p_shipping_cost);
    v_ppn   := v_ppn + fn_line_ppn(p_shipping_cost);
  END IF;

  -- 5. INSERT header
  INSERT INTO quotations (
    quotation_no, version, company_client_id, company_client_name,
    contact_id, contact_name,
    client_ref_no, vessel_name, status,
    payment_terms, validity_days, discount_pct, discount_steps,
    total_produk, total, total_discount,
    dpp_nilai_lain, ppn_amount, grand_total,
    notes, created_by, updated_by, ppn_enabled, shipping_ppn
  ) VALUES (
    v_quotation_no, 1, p_company_client_id, v_company_name,
    p_contact_id, v_contact_name,
    p_client_ref_no, p_vessel_name, p_status,
    p_payment_terms, p_validity_days, v_pct, p_discount_steps,
    v_total_produk, v_total, v_total_discount,
    v_dpp, v_ppn, v_total - v_total_discount + v_ppn,
    p_notes, p_created_by, p_created_by, p_ppn_enabled, p_shipping_ppn
  ) RETURNING id INTO v_quotation_id;

  -- 6. INSERT product items
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_line_no := v_line_no + 1;
    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_item_id, requested_impa, requested_name,
      offered_item_id, vendor_product_id,
      qty, unit_id, selling_price, cost_price,
      is_available, is_checked, ship_destination, due_date,
      update_vendor_price, created_by, updated_by
    ) VALUES (
      v_quotation_id,
      v_line_no,
      'product',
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
      p_created_by, p_created_by
    );
  END LOOP;

  -- 7. INSERT shipping line
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    v_line_no := v_line_no + 1;
    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_name,
      qty, unit_id, selling_price,
      ship_destination, shipping_days,
      created_by, updated_by
    ) VALUES (
      v_quotation_id,
      v_line_no,
      'shipping',
      'SHIPPING' || COALESCE(' - ' || p_shipping_address, ''),
      1,
      (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
      COALESCE(p_shipping_cost, 0),
      p_shipping_address,
      p_shipping_days,
      p_created_by, p_created_by
    );
  END IF;

  PERFORM fn_recompute_quotation_totals(v_quotation_id);

  -- Created past draft, it is filed.
  IF p_status <> 'draft' THEN
    PERFORM fn_freeze_quotation_offer(v_quotation_id);
  END IF;

  RETURN v_quotation_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_revise_quotation(p_quotation_id bigint, p_user_id bigint, p_note text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_orig   quotations%ROWTYPE;
  v_new_id BIGINT;
  v_new_no TEXT;
  v_base   TEXT;
  v_rev    INTEGER;
  v_learn  TEXT;
BEGIN
  SELECT * INTO v_orig
  FROM quotations
  WHERE id = p_quotation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_orig.status <> 'sent' THEN
    RAISE EXCEPTION 'Hanya quotation berstatus Dikirim yang dapat direvisi. Status saat ini %.',
      fn_quotation_status_label(v_orig.status)
      USING ERRCODE = 'P0012';
  END IF;

  -- Version n+1 prints as Rev.n on the base number.
  -- Count every revision, cancelled included, never reuse.
  v_base := regexp_replace(v_orig.quotation_no, ' Rev\.[0-9]+$', '');
  SELECT GREATEST(v_orig.version,
                  COALESCE(MAX(substring(quotation_no FROM ' Rev\.([0-9]+)$')::int), 0) + 1)
  INTO v_rev
  FROM quotations
  WHERE starts_with(quotation_no, v_base || ' Rev.');
  v_new_no := v_base || ' Rev.' || v_rev;

  INSERT INTO quotations (
    quotation_no, version, parent_id,
    company_client_id, company_client_name, contact_id, contact_name,
    client_ref_no, vessel_name, status, notes,
    payment_terms, validity_days, discount_pct, discount_steps,
    total_produk, total, total_discount,
    dpp_nilai_lain, ppn_amount, grand_total,
    created_by, updated_by, ppn_enabled, shipping_ppn
  ) VALUES (
    v_new_no, v_rev + 1, v_orig.id,
    v_orig.company_client_id, v_orig.company_client_name, v_orig.contact_id, v_orig.contact_name,
    v_orig.client_ref_no, v_orig.vessel_name, 'draft', v_orig.notes,
    v_orig.payment_terms, v_orig.validity_days, v_orig.discount_pct, v_orig.discount_steps,
    v_orig.total_produk, v_orig.total, v_orig.total_discount,
    -- The lines are copied as they are, so their tax is too.
    v_orig.dpp_nilai_lain, v_orig.ppn_amount, v_orig.grand_total,
    p_user_id, p_user_id, v_orig.ppn_enabled, v_orig.shipping_ppn
  ) RETURNING id INTO v_new_id;

  UPDATE quotation_status_history
  SET note = 'Revisi dari ' || v_orig.quotation_no
  WHERE quotation_id = v_new_id;

  INSERT INTO quotation_item_requests (
    quotation_id, line_no, request_text, request_impa,
    requested_qty, requested_uom, matched_item_id, match_status,
    source_type, source_ref, notes, reviewed_by, reviewed_at,
    created_by, updated_by
  )
  SELECT v_new_id, r.line_no, r.request_text, r.request_impa,
         r.requested_qty, r.requested_uom, r.matched_item_id, r.match_status,
         r.source_type, r.source_ref, r.notes, r.reviewed_by, r.reviewed_at,
         p_user_id, p_user_id
  FROM quotation_item_requests r
  WHERE r.quotation_id = v_orig.id;

  -- The copy teaches trg_learn_match nothing.
  v_learn := current_setting('gns.learn_match', true);
  PERFORM set_config('gns.learn_match', 'off', true);

  -- Vendor cost sync stays off: the copy quotes no new price.
  -- A retired unit is left out, so the revision asks for a current one.
  INSERT INTO quotation_items (
    quotation_id, line_number, item_type,
    requested_item_id, requested_impa, requested_name,
    offered_item_id, vendor_product_id,
    qty, unit_id, selling_price, cost_price, discount_pct, discount_share,
    is_available, is_checked, ship_destination, due_date, shipping_days,
    update_vendor_price, request_id, created_by, updated_by
  )
  SELECT v_new_id, qi.line_number, qi.item_type,
         qi.requested_item_id, qi.requested_impa, qi.requested_name,
         qi.offered_item_id, qi.vendor_product_id,
         qi.qty, u.id, qi.selling_price, qi.cost_price, qi.discount_pct, qi.discount_share,
         qi.is_available, qi.is_checked, qi.ship_destination, qi.due_date, qi.shipping_days,
         FALSE, nr.id, p_user_id, p_user_id
  FROM quotation_items qi
  LEFT JOIN units u ON u.id = qi.unit_id AND u.is_active
  LEFT JOIN quotation_item_requests orr ON orr.id = qi.request_id
  LEFT JOIN quotation_item_requests nr
         ON nr.quotation_id = v_new_id AND nr.line_no = orr.line_no
  WHERE qi.quotation_id = v_orig.id
  ORDER BY qi.line_number;

  PERFORM set_config('gns.learn_match', COALESCE(v_learn, ''), true);

  UPDATE quotations
  SET status     = 'revision',
      updated_by = p_user_id
  WHERE id = v_orig.id;

  INSERT INTO quotation_status_history
    (quotation_id, from_status, to_status, note, changed_by)
  VALUES
    (v_orig.id, 'sent', 'revision',
     COALESCE(NULLIF(BTRIM(p_note), ''), 'Direvisi menjadi ' || v_new_no),
     p_user_id);

  RETURN v_new_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_change_purchase_status(p_id bigint, p_if_match integer, p_to text, p_user_id bigint, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_p       purchases%ROWTYPE;
  v_reason  TEXT := NULLIF(BTRIM(p_reason), '');
  v_ids     BIGINT[];
  v_orig    NUMERIC[];
  v_i       INT;
  l         RECORD;
  v_open    NUMERIC;
  v_po_qty  NUMERIC;
  v_stock   NUMERIC;
  v_have    NUMERIC;
  v_value   NUMERIC;
  v_version INT;
BEGIN
  SELECT * INTO v_p FROM purchases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_p.row_version <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;
  IF p_to = v_p.status THEN
    RETURN v_p.row_version;
  END IF;
  -- Mirrors purchases.Transitions.
  IF NOT ((v_p.status = 'ordered' AND p_to IN ('shipped', 'received', 'cancelled'))
          OR (v_p.status = 'shipped' AND p_to IN ('ordered', 'received', 'cancelled'))
          OR (v_p.status = 'received' AND p_to = 'cancelled')) THEN
    RAISE EXCEPTION 'Status pembelian ini tidak dapat diubah ke %.',
      CASE p_to WHEN 'ordered' THEN 'Dipesan' WHEN 'shipped' THEN 'Dikirim' WHEN 'received' THEN 'Diterima'
                WHEN 'cancelled' THEN 'Dibatalkan' ELSE p_to END
      USING ERRCODE = 'P0012';
  END IF;
  IF p_to = 'cancelled' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'Isi alasan pembatalan.'
      USING ERRCODE = 'P0014', COLUMN = 'reason';
  END IF;

  -- POs, then items, then lines.
  PERFORM 1 FROM purchase_orders
  WHERE id IN (SELECT pi.po_id FROM purchase_lines pl
               JOIN purchase_order_items pi ON pi.id = pl.po_item_id
               WHERE pl.purchase_id = p_id)
  ORDER BY id FOR UPDATE;
  PERFORM fn_stock_lock(ARRAY(SELECT item_id FROM purchase_lines WHERE purchase_id = p_id));

  IF p_to = 'received' THEN
    SELECT array_agg(id ORDER BY id), array_agg(po_qty ORDER BY id) INTO v_ids, v_orig
    FROM purchase_lines WHERE purchase_id = p_id;
    -- Earlier lines count as covered.
    UPDATE purchases SET status = 'received', received_at = NOW(), received_by = p_user_id, updated_by = p_user_id WHERE id = p_id RETURNING row_version INTO v_version;
    UPDATE purchase_lines SET po_qty = 0 WHERE purchase_id = p_id AND po_item_id IS NOT NULL;
    FOR v_i IN 1 .. COALESCE(array_length(v_ids, 1), 0) LOOP
      SELECT pl.id, pl.item_id, pl.unit_id, pl.qty, pl.line_total, pl.shipping_share, pl.po_item_id,
             pi.po_id, it.name AS item_name, it.kind
        INTO l
      FROM purchase_lines pl
      JOIN items it ON it.id = pl.item_id
      LEFT JOIN purchase_order_items pi ON pi.id = pl.po_item_id
      WHERE pl.id = v_ids[v_i];
      v_po_qty := 0;
      IF l.po_item_id IS NOT NULL THEN
        SELECT c.open_qty INTO v_open FROM fn_po_line_coverage(l.po_id) c WHERE c.line_id = l.po_item_id;
        v_po_qty := LEAST(v_orig[v_i], COALESCE(v_open, 0));
        UPDATE purchase_lines SET po_qty = v_po_qty WHERE id = l.id;
      END IF;
      v_stock := l.qty - v_po_qty;
      IF v_stock > 0 THEN
        IF l.kind <> 'goods' THEN
          RAISE EXCEPTION 'Jumlah % melebihi kebutuhan PO dan jasa tidak bisa masuk stok. Kurangi jumlahnya.', l.item_name
            USING ERRCODE = 'P0014', COLUMN = format('lines[%s].qty', v_i - 1);
        END IF;
        PERFORM fn_stock_post(l.item_id, l.unit_id, 'purchase', v_stock,
          l.line_total + l.shipping_share - fn_purchase_line_po_cost(l.line_total, l.shipping_share, l.qty, v_po_qty),
          v_p.purchase_date, l.id, NULL, NULL, NULL, p_user_id);
      END IF;
    END LOOP;
    -- Unpriced links take nota prices.
    PERFORM 1 FROM vendor_products
    WHERE vendor_id = v_p.vendor_id AND item_id IN (SELECT item_id FROM purchase_lines WHERE purchase_id = p_id)
    ORDER BY item_id FOR UPDATE;
    UPDATE vendor_products vp
       SET cost_price = t.unit_price, last_quoted_at = v_p.purchase_date, updated_by = p_user_id
      FROM (SELECT DISTINCT ON (item_id) item_id, unit_price
            FROM purchase_lines WHERE purchase_id = p_id ORDER BY item_id, id) t
     WHERE vp.vendor_id = v_p.vendor_id AND vp.item_id = t.item_id AND vp.cost_price = 0;
  ELSIF p_to = 'cancelled' THEN
    -- Stock parts leave at cost.
    IF v_p.status = 'received' THEN
      FOR l IN
        SELECT pl.id, pl.item_id, pl.unit_id, it.name AS item_name, u.code AS unit_code, SUM(sm.qty) AS qty, SUM(sm.amount) AS amount
        FROM purchase_lines pl
        JOIN items it ON it.id = pl.item_id
        JOIN units u ON u.id = pl.unit_id
        JOIN stock_movements sm ON sm.purchase_line_id = pl.id AND sm.kind = 'purchase'
        WHERE pl.purchase_id = p_id
        GROUP BY pl.id, it.name, u.code
        ORDER BY pl.id
      LOOP
        SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(amount), 0) INTO v_have, v_value
        FROM stock_movements WHERE item_id = l.item_id AND unit_id = l.unit_id;
        IF v_have < l.qty THEN
          RAISE EXCEPTION 'Stok % tinggal % %, kurang dari % % yang masuk dari pembelian ini. Kembalikan dulu ke stok yang sudah diambil.',
            l.item_name, fn_qty_text(v_have), l.unit_code, fn_qty_text(l.qty), l.unit_code
            USING ERRCODE = 'P0013';
        END IF;
        PERFORM fn_stock_post(l.item_id, l.unit_id, 'purchase_cancel', -l.qty,
          -- No rest is worth nothing.
          -CASE WHEN v_have = l.qty THEN v_value WHEN l.amount < v_value THEN l.amount END, NULL, l.id, NULL, NULL, NULL, p_user_id);
      END LOOP;
    END IF;
    UPDATE purchases SET status = 'cancelled', cancel_reason = v_reason, updated_by = p_user_id
    WHERE id = p_id RETURNING row_version INTO v_version;
  ELSE
    UPDATE purchases SET status = p_to, updated_by = p_user_id
    WHERE id = p_id RETURNING row_version INTO v_version;
  END IF;

  -- The trigger bumps row_version.
  INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
  VALUES (p_id, v_p.status, p_to, CASE p_to WHEN 'received' THEN 'Barang diterima' WHEN 'cancelled' THEN v_reason END, p_user_id);
  RETURN v_version;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_save(p_id bigint, p_if_match integer, p_user_id bigint, p_vendor_id bigint, p_date date, p_receipt_no text, p_shipping_cost numeric, p_notes text, p_lines jsonb, p_receive boolean, p_expected_date date)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id      BIGINT := p_id;
  v_status  TEXT;
  v_version INT;
  v_receipt TEXT := NULLIF(BTRIM(p_receipt_no), '');
  v_n       INT := CASE jsonb_typeof(p_lines) WHEN 'array' THEN jsonb_array_length(p_lines) ELSE 0 END;
  v_line    JSONB;
  v_i       INT;
  v_item    BIGINT;
  v_unit    SMALLINT;
  v_qty     NUMERIC;
  v_price   NUMERIC;
  v_po_item BIGINT;
  v_kind    TEXT;
  r         RECORD;
BEGIN
  IF v_id IS NOT NULL THEN
    SELECT status, row_version INTO v_status, v_version FROM purchases WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pembelian tidak ditemukan. Muat ulang halaman.'
        USING ERRCODE = 'P0011';
    END IF;
    IF v_version <> p_if_match THEN
      RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
        USING ERRCODE = 'P0010';
    END IF;
    IF v_status NOT IN ('ordered', 'shipped') THEN
      RAISE EXCEPTION 'Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah.'
        USING ERRCODE = 'P0013';
    END IF;
  END IF;
  IF v_receipt IS NOT NULL AND EXISTS (
       SELECT 1 FROM purchases
       WHERE vendor_id = p_vendor_id AND lower(receipt_no) = lower(v_receipt)
         AND status <> 'cancelled' AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'Nomor nota ini sudah dicatat untuk vendor yang sama.'
      USING ERRCODE = 'P0014', COLUMN = 'receiptNo';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND is_active) THEN
    RAISE EXCEPTION 'Vendor tidak ditemukan atau sudah nonaktif. Pilih vendor lain.'
      USING ERRCODE = 'P0014', COLUMN = 'vendorId';
  END IF;
  IF p_date IS NULL OR p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal pembelian tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal pembelian terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'purchaseDate';
  END IF;
  IF p_expected_date < p_date THEN
    RAISE EXCEPTION 'Perkiraan tiba tidak boleh sebelum tanggal pembelian.'
      USING ERRCODE = 'P0014', COLUMN = 'expectedDate';
  END IF;
  IF COALESCE(p_shipping_cost, 0) < 0 THEN
    RAISE EXCEPTION 'Ongkir tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'shippingCost';
  END IF;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Isi minimal satu baris pembelian.'
      USING ERRCODE = 'P0014', COLUMN = 'lines';
  END IF;
  IF v_n > 200 THEN
    RAISE EXCEPTION 'Satu pembelian paling banyak 200 baris.'
      USING ERRCODE = 'P0014', COLUMN = 'lines';
  END IF;

  -- POs before lines, id order.
  IF p_receive THEN
    PERFORM 1 FROM purchase_orders
    WHERE id IN (SELECT pi.po_id FROM purchase_order_items pi
                 WHERE pi.id IN (SELECT NULLIF(e->>'poItemId', '')::BIGINT FROM jsonb_array_elements(p_lines) e))
    ORDER BY id FOR UPDATE;
    -- Items lock before vendor links.
    PERFORM fn_stock_lock(ARRAY(SELECT NULLIF(e->>'itemId', '')::BIGINT FROM jsonb_array_elements(p_lines) e));
  ELSE
    PERFORM 1 FROM purchase_orders
    WHERE id IN (SELECT pi.po_id FROM purchase_order_items pi
                 WHERE pi.id IN (SELECT NULLIF(e->>'poItemId', '')::BIGINT FROM jsonb_array_elements(p_lines) e))
    ORDER BY id FOR SHARE;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO purchases (purchase_no, vendor_id, purchase_date, receipt_no, shipping_cost, notes, expected_date, created_by, updated_by)
    VALUES (fn_next_doc_no('PB'), p_vendor_id, p_date, v_receipt, COALESCE(p_shipping_cost, 0),
            NULLIF(BTRIM(p_notes), ''), p_expected_date, p_user_id, p_user_id)
    RETURNING id INTO v_id;
    INSERT INTO purchase_status_history (purchase_id, from_status, to_status, note, changed_by)
    VALUES (v_id, NULL, 'ordered', 'Pembelian dibuat', p_user_id);
  ELSE
    UPDATE purchases
       SET vendor_id = p_vendor_id, purchase_date = p_date, receipt_no = v_receipt,
           shipping_cost = COALESCE(p_shipping_cost, 0), notes = NULLIF(BTRIM(p_notes), ''),
           expected_date = p_expected_date, updated_by = p_user_id
     WHERE id = v_id;
    DELETE FROM purchase_lines WHERE purchase_id = v_id;
  END IF;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_line := p_lines->v_i;
    v_item := NULLIF(v_line->>'itemId', '')::BIGINT;
    v_unit := NULLIF(v_line->>'unitId', '')::SMALLINT;
    v_qty := NULLIF(v_line->>'qty', '')::NUMERIC;
    v_price := NULLIF(v_line->>'unitPrice', '')::NUMERIC;
    v_po_item := NULLIF(v_line->>'poItemId', '')::BIGINT;
    SELECT kind INTO v_kind FROM items WHERE id = v_item AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produk tidak ditemukan atau sudah nonaktif.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].itemId', v_i);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM units WHERE id = v_unit) THEN
      RAISE EXCEPTION 'Satuan tidak ditemukan. Pilih satuan lain.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitId', v_i);
    END IF;
    PERFORM fn_refuse_retired_unit(v_unit, NULL, format('lines[%s].unitId', v_i));
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Jumlah harus lebih dari 0.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].qty', v_i);
    END IF;
    IF v_price IS NULL OR v_price < 0 THEN
      RAISE EXCEPTION 'Harga satuan tidak boleh negatif.'
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitPrice', v_i);
    END IF;
    IF v_po_item IS NULL THEN
      IF v_kind <> 'goods' THEN
        RAISE EXCEPTION 'Jasa dan Pengiriman tidak bisa masuk stok. Pilih baris PO-nya.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
    ELSE
      SELECT pi.item_type, pi.offered_item_id, pi.unit_id, u.code AS unit_code, po.status,
             EXISTS (SELECT 1 FROM fn_po_billed_lines(pi.po_id) b WHERE b.line_id = pi.id) AS billed
        INTO r
      FROM purchase_order_items pi
      JOIN purchase_orders po ON po.id = pi.po_id
      LEFT JOIN units u ON u.id = pi.unit_id
      WHERE pi.id = v_po_item;
      IF NOT FOUND OR r.item_type <> 'product' OR r.status = 'CANCELLED' THEN
        RAISE EXCEPTION 'PO ini sudah dibatalkan atau barisnya sudah dihapus. Pilih Stok atau baris PO lain.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF r.unit_id IS NULL OR r.offered_item_id IS NULL THEN
        RAISE EXCEPTION 'Baris PO ini belum punya produk atau satuan. Lengkapi lewat Ubah PO.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF r.offered_item_id <> v_item OR r.unit_id <> v_unit THEN
        RAISE EXCEPTION 'Produk dan satuan harus sama dengan baris PO (%).', r.unit_code
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
      IF NOT r.billed THEN
        RAISE EXCEPTION 'Baris ini ditagih lewat PO jasanya sendiri. Catat pembeliannya di PO itu.'
          USING ERRCODE = 'P0014', COLUMN = format('lines[%s].poItemId', v_i);
      END IF;
    END IF;
    INSERT INTO purchase_lines (purchase_id, item_id, unit_id, qty, unit_price, po_item_id, po_qty)
    VALUES (v_id, v_item, v_unit, v_qty, v_price, v_po_item, CASE WHEN v_po_item IS NOT NULL THEN v_qty END);
  END LOOP;

  -- Link only, receive prices.
  PERFORM fn_link_vendor_item(p_vendor_id, l.item_id, 0, p_user_id)
  FROM (SELECT DISTINCT item_id FROM purchase_lines WHERE purchase_id = v_id ORDER BY item_id) l;
  PERFORM fn_purchase_spread_shipping(v_id);

  IF p_receive THEN
    SELECT row_version INTO v_version FROM purchases WHERE id = v_id;
    PERFORM fn_change_purchase_status(v_id, v_version, 'received', p_user_id, NULL);
  END IF;
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

ALTER TABLE quotation_items
  DROP CONSTRAINT quotation_items_quotation_id_line_number_key,
  ADD CONSTRAINT quotation_items_quotation_id_line_number_key UNIQUE (quotation_id, line_number),
  DROP COLUMN edited_at,
  DROP COLUMN edited_by,
  DROP COLUMN internal_note;
