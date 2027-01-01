-- +goose Up
-- One product per unit.
CREATE INDEX idx_items_name_key ON items ((regexp_replace(LOWER(name), '\s', '', 'g'))) WHERE is_active;

-- +goose StatementBegin
CREATE FUNCTION fn_price_in_unit(p_item_id BIGINT, p_unit_id SMALLINT) RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
  -- A missing unit fits any.
  SELECT COALESCE((SELECT i.default_unit_id = p_unit_id FROM items i WHERE i.id = p_item_id), TRUE);
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION fn_item_unit_sibling(p_item_id BIGINT, p_unit_id SMALLINT) RETURNS BIGINT
LANGUAGE sql STABLE AS $$
  -- Coded products never split.
  SELECT CASE
    WHEN NOT i.is_active OR i.impa_code IS NOT NULL OR fn_price_in_unit(i.id, p_unit_id) THEN i.id
    ELSE (SELECT s.id FROM items s
          WHERE s.is_active AND s.default_unit_id = p_unit_id
            AND regexp_replace(LOWER(s.name), '\s', '', 'g') = regexp_replace(LOWER(i.name), '\s', '', 'g')
          ORDER BY s.id LIMIT 1)
  END
  FROM items i WHERE i.id = p_item_id;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION fn_item_for_unit(p_item_id BIGINT, p_unit_id SMALLINT, p_user_id BIGINT) RETURNS BIGINT
LANGUAGE plpgsql AS $$
DECLARE
  v_item    items%ROWTYPE;
  v_sibling BIGINT;
BEGIN
  SELECT * INTO v_item FROM items WHERE id = p_item_id;
  IF NOT FOUND OR p_unit_id IS NULL OR NOT v_item.is_active THEN
    RETURN p_item_id;
  END IF;
  v_sibling := fn_item_unit_sibling(p_item_id, p_unit_id);
  IF v_item.default_unit_id IS NOT NULL AND v_sibling IS NOT NULL THEN
    RETURN v_sibling;
  END IF;

  -- One maker at a time.
  PERFORM pg_advisory_xact_lock(hashtext('fn_item_for_unit'));
  IF v_item.default_unit_id IS NULL THEN
    -- First unit offered wins.
    UPDATE items i SET default_unit_id = p_unit_id, updated_by = p_user_id
    WHERE i.id = p_item_id AND i.default_unit_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM quotation_items q
                      WHERE q.offered_item_id = i.id AND q.unit_id <> p_unit_id)
      AND NOT EXISTS (SELECT 1 FROM items s
                      WHERE s.is_active AND s.id <> i.id AND s.default_unit_id = p_unit_id
                        AND regexp_replace(LOWER(s.name), '\s', '', 'g') = regexp_replace(LOWER(i.name), '\s', '', 'g'));
    RETURN p_item_id;
  END IF;
  -- Recheck after waiting.
  v_sibling := fn_item_unit_sibling(p_item_id, p_unit_id);
  IF v_sibling IS NULL THEN
    INSERT INTO items (name, default_unit_id, description, kind, created_by, updated_by)
    VALUES (v_item.name, p_unit_id, v_item.description, v_item.kind, p_user_id, p_user_id)
    RETURNING id INTO v_sibling;
  END IF;
  RETURN v_sibling;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_prepare_quotation_lines(p_items jsonb, p_user_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_out     JSONB := '[]'::JSONB;
  v_item    JSONB;
  v_vendor  BIGINT;
  v_offered BIGINT;
  v_link    BIGINT;
  v_sent    BIGINT;
  v_offers  BIGINT[] := '{}';
  v_i       INT := 0;
BEGIN
  -- Leave a missing list to the caller's own validation.
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN p_items;
  END IF;

  -- Variants before vendor locks.
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_sent := NULLIF(v_item->>'offered_item_id', '')::BIGINT;
    v_offers := v_offers || CASE WHEN (v_item->>'is_available') = 'false' THEN v_sent
      ELSE fn_item_for_unit(v_sent, NULLIF(v_item->>'unit_id', '')::SMALLINT, p_user_id) END;
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_i := v_i + 1;
    v_sent := NULLIF(v_item->>'offered_item_id', '')::BIGINT;
    IF v_offers[v_i] IS DISTINCT FROM v_sent THEN
      v_item := jsonb_set(v_item, '{offered_item_id}', to_jsonb(v_offers[v_i]));
      -- Same vendor, variant link.
      SELECT vendor_id INTO v_vendor FROM vendor_products
      WHERE id = NULLIF(v_item->>'vendor_product_id', '')::BIGINT AND item_id = v_sent;
      IF FOUND THEN
        v_item := (v_item - 'vendor_product_id') || jsonb_build_object('vendor_id', v_vendor);
      END IF;
    END IF;
    v_vendor := NULLIF(v_item->>'vendor_id', '')::BIGINT;
    IF (v_item->>'is_available') = 'false' THEN
      -- Tidak Ditawarkan: nothing is sold, so nothing is priced.
      v_item := (v_item - 'vendor_product_id' - 'cost_price' - 'update_vendor_price' - 'product_url')
                || jsonb_build_object('selling_price', '0');
    ELSIF v_vendor IS NOT NULL AND NULLIF(v_item->>'vendor_product_id', '') IS NULL THEN
      v_offered := NULLIF(v_item->>'offered_item_id', '')::BIGINT;
      IF v_offered IS NULL THEN
        RAISE EXCEPTION 'Pilih produk yang ditawarkan sebelum memilih vendor.'
          USING ERRCODE = 'P0014';
      END IF;
      v_link := fn_link_vendor_item(
        v_vendor, v_offered,
        -- Other unit price stays.
        CASE WHEN fn_price_in_unit(v_offered, NULLIF(v_item->>'unit_id', '')::SMALLINT)
             THEN NULLIF(v_item->>'cost_price', '')::NUMERIC END, p_user_id);
      v_item := jsonb_set(v_item, '{vendor_product_id}', to_jsonb(v_link));
    ELSIF NULLIF(v_item->>'vendor_product_id', '') IS NOT NULL
      AND NULLIF(v_item->>'offered_item_id', '') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM vendor_products
        WHERE id = (v_item->>'vendor_product_id')::BIGINT
          AND item_id = (v_item->>'offered_item_id')::BIGINT) THEN
      -- A vendor link names one product.
      RAISE EXCEPTION 'Vendor ini tidak menyediakan produk tersebut. Pilih vendor lain.'
        USING ERRCODE = 'P0014';
    END IF;
    -- A typed Link Produk goes on the line's vendor link; none keeps it.
    v_link := NULLIF(v_item->>'vendor_product_id', '')::BIGINT;
    IF v_item ? 'product_url' AND v_link IS NOT NULL THEN
      UPDATE vendor_products
         SET product_url = NULLIF(BTRIM(v_item->>'product_url'), ''),
             updated_by  = p_user_id
       WHERE id = v_link
         AND item_id = NULLIF(v_item->>'offered_item_id', '')::BIGINT
         AND product_url IS DISTINCT FROM NULLIF(BTRIM(v_item->>'product_url'), '');
    END IF;
    -- A retired unit is never picked again.
    PERFORM fn_refuse_retired_unit(NULLIF(v_item->>'unit_id', '')::SMALLINT, NULL, NULL);
    v_out := v_out || jsonb_build_array(v_item - 'vendor_id' - 'product_url');
  END LOOP;
  RETURN v_out;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_update_po_items(p_po_id bigint, p_user_id bigint, p_discount_pct numeric, p_notes text, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_shipping_ppn boolean DEFAULT NULL::boolean, p_ppn_enabled boolean DEFAULT NULL::boolean, p_payment_terms text DEFAULT NULL::text, p_client_ref_no text DEFAULT NULL::text, p_discount_steps jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_status      VARCHAR(20);
  v_quotation   BIGINT;
  v_line        INT := 0;
  v_offered     BIGINT;
  v_vendor      BIGINT;
  v_link        BIGINT;
  v_link_vendor BIGINT;
  v_stored      BIGINT[];
  v_old_costs   JSONB;
  v_old_notes   JSONB;
  v_old_units   JSONB;
  v_old_reqs    JSONB;
  v_cost        NUMERIC;
  it            JSONB;
  v_pct         NUMERIC(5,2);
  v_old_lines   JSONB;
  v_new_id      BIGINT;
  v_cov         RECORD;
  v_prev        JSONB;
  v_key         TEXT;
  v_sent        BIGINT;
  v_offers      BIGINT[] := '{}';
  v_priced      BOOLEAN;
BEGIN
  SELECT status, quotation_id INTO v_status, v_quotation
  FROM purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_status = 'CANCELLED' THEN
    RAISE EXCEPTION 'PO yang dibatalkan tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;

  -- The PO lock above orders this with fn_replace_invoice.
  IF fn_po_lines_locked(p_po_id, v_status) THEN
    RAISE EXCEPTION 'PO yang sudah dikirim hanya bisa diubah jika invoicenya dibatalkan dan invoice pengganti belum diterbitkan.'
      USING ERRCODE = 'P0013';
  END IF;

  IF p_discount_pct IS NULL OR p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Daftar baris PO tidak valid.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Every element becomes a product line.
  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'PO harus memiliki minimal satu baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  -- One line, one cost owner.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE NULLIF(e->>'id', '') IS NOT NULL
    GROUP BY e->>'id' HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Baris PO terkirim dua kali. Muat ulang halaman.'
      USING ERRCODE = 'P0014';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE COALESCE(NULLIF(e->>'sellingPrice', '')::NUMERIC, 0) <= 0
  ) THEN
    RAISE EXCEPTION 'Semua baris produk harus memiliki harga jual.'
      USING ERRCODE = 'P0014';
  END IF;

  -- A PO line prints only its own name.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE NULLIF(BTRIM(e->>'itemName'), '') IS NULL
  ) THEN
    RAISE EXCEPTION 'Isi nama produk di setiap baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  -- A line links only this quotation.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE NULLIF(e->>'quotationItemId', '') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM quotation_items qi
        WHERE qi.id = (e->>'quotationItemId')::BIGINT
          AND qi.quotation_id = v_quotation
      )
  ) THEN
    RAISE EXCEPTION 'Baris quotation tidak termasuk dalam quotation PO ini.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Steps mode zeroes percent.
  p_discount_steps := fn_discount_steps_norm(p_discount_steps);
  v_pct := CASE WHEN p_discount_steps IS NULL THEN p_discount_pct ELSE 0 END;

  UPDATE purchase_orders
  SET discount_pct = v_pct,
      discount_steps = p_discount_steps,
      notes        = p_notes,
      shipping_ppn = COALESCE(p_shipping_ppn, shipping_ppn),
      ppn_enabled  = COALESCE(p_ppn_enabled, ppn_enabled),
      -- NULL keeps, blank clears.
      payment_terms = CASE WHEN p_payment_terms IS NULL THEN payment_terms
                           ELSE NULLIF(btrim(p_payment_terms), '') END,
      client_ref_no = CASE WHEN p_client_ref_no IS NULL THEN client_ref_no
                           ELSE NULLIF(btrim(p_client_ref_no), '') END,
      updated_by   = p_user_id
  WHERE id = p_po_id;

  -- Links the PO already stores stay valid.
  SELECT COALESCE(array_agg(vendor_product_id), '{}') INTO v_stored
  FROM purchase_order_items
  WHERE po_id = p_po_id AND vendor_product_id IS NOT NULL;

  -- What each link cost on this PO before the edit.
  SELECT COALESCE(jsonb_object_agg(vendor_product_id::TEXT, cost_price), '{}') INTO v_old_costs
  FROM purchase_order_items
  WHERE po_id = p_po_id AND vendor_product_id IS NOT NULL AND cost_price IS NOT NULL;

  -- Delivery note notes, kept by line id.
  SELECT COALESCE(jsonb_object_agg(id::TEXT, dn_note), '{}') INTO v_old_notes
  FROM purchase_order_items
  WHERE po_id = p_po_id AND dn_note IS NOT NULL;

  -- Requests kept by line id when unsent.
  SELECT COALESCE(jsonb_object_agg(id::TEXT,
           jsonb_build_object('name', requested_name, 'impa', requested_impa)), '{}')
    INTO v_old_reqs
  FROM purchase_order_items
  WHERE po_id = p_po_id AND item_type = 'product';

  -- Units, kept by line id: a line may keep a retired one.
  SELECT COALESCE(jsonb_object_agg(id::TEXT, unit_id), '{}') INTO v_old_units
  FROM purchase_order_items
  WHERE po_id = p_po_id AND unit_id IS NOT NULL;

  -- Costs follow a kept line.
  SELECT COALESCE(jsonb_object_agg(id::TEXT, jsonb_build_object(
           'item', offered_item_id, 'unit', unit_id, 'no', line_number, 'name', item_name)), '{}')
    INTO v_old_lines
  FROM purchase_order_items
  WHERE po_id = p_po_id AND item_type = 'product';

  -- Unchanged lines keep products.
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_sent := NULLIF(it->>'offeredItemId','')::BIGINT;
    v_prev := v_old_lines->(it->>'id');
    v_offers := v_offers || CASE
      WHEN v_prev IS NOT NULL AND (v_prev->>'item')::BIGINT IS NOT DISTINCT FROM v_sent
        AND (v_prev->>'unit')::SMALLINT IS NOT DISTINCT FROM NULLIF(it->>'unitId','')::SMALLINT THEN v_sent
      ELSE fn_item_for_unit(v_sent, NULLIF(it->>'unitId','')::SMALLINT, p_user_id) END;
  END LOOP;

  DELETE FROM purchase_order_items WHERE po_id = p_po_id;

  FOR it IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_line    := v_line + 1;
    v_sent    := NULLIF(it->>'offeredItemId','')::BIGINT;
    v_offered := v_offers[v_line];
    v_link    := NULLIF(it->>'vendorProductId','')::BIGINT;
    v_vendor  := NULLIF(it->>'vendorId','')::BIGINT;
    v_priced  := fn_price_in_unit(v_offered, NULLIF(it->>'unitId','')::SMALLINT);
    -- Same vendor, variant link.
    IF v_offered IS DISTINCT FROM v_sent AND v_link IS NOT NULL THEN
      SELECT vendor_id INTO v_link_vendor
      FROM vendor_products WHERE id = v_link AND item_id = v_sent;
      IF FOUND THEN
        v_vendor := v_link_vendor;
        v_link   := NULL;
      END IF;
    END IF;

    -- The supplier offers this product.
    IF (v_link IS NOT NULL OR v_vendor IS NOT NULL) AND v_offered IS NULL THEN
      RAISE EXCEPTION 'Pilih produk yang ditawarkan sebelum memilih vendor.'
        USING ERRCODE = 'P0014';
    END IF;
    IF v_link IS NOT NULL THEN
      SELECT vendor_id INTO v_link_vendor
      FROM vendor_products WHERE id = v_link AND item_id = v_offered;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Vendor ini tidak menyediakan produk tersebut. Pilih vendor lain.'
          USING ERRCODE = 'P0014';
      END IF;
      -- A new pick is linked like a vendor id.
      IF NOT v_link = ANY (v_stored) THEN
        v_link := fn_link_vendor_item(
          v_link_vendor, v_offered, CASE WHEN v_priced THEN NULLIF(it->>'costPrice','')::NUMERIC END, p_user_id);
      END IF;
    ELSIF v_vendor IS NOT NULL THEN
      v_link := fn_link_vendor_item(
        v_vendor, v_offered, CASE WHEN v_priced THEN NULLIF(it->>'costPrice','')::NUMERIC END, p_user_id);
    END IF;

    -- A typed Link Produk goes on the line's vendor link; none keeps it.
    IF it ? 'productUrl' AND v_link IS NOT NULL THEN
      UPDATE vendor_products
         SET product_url = NULLIF(BTRIM(it->>'productUrl'), ''), updated_by = p_user_id
       WHERE id = v_link
         AND product_url IS DISTINCT FROM NULLIF(BTRIM(it->>'productUrl'), '');
    END IF;

    -- A line keeps its stored unit, retired or not, but picks no retired one.
    PERFORM fn_refuse_retired_unit(
      NULLIF(it->>'unitId','')::SMALLINT, (v_old_units->>(it->>'id'))::SMALLINT, NULL);

    INSERT INTO purchase_order_items (
      po_id, quotation_item_id, line_number, item_type,
      offered_item_id, vendor_product_id, item_name, item_code,
      qty, unit_id, selling_price, cost_price,
      discount_pct, is_available, ship_destination, dn_note,
      requested_name, requested_impa,
      created_by, updated_by
    ) VALUES (
      p_po_id,
      NULLIF(it->>'quotationItemId','')::BIGINT,
      v_line,
      'product',
      v_offered,
      v_link,
      COALESCE(it->>'itemName',''),
      NULLIF(it->>'itemCode',''),
      COALESCE(NULLIF(it->>'qty','')::NUMERIC, 0),
      NULLIF(it->>'unitId','')::SMALLINT,
      COALESCE(NULLIF(it->>'sellingPrice','')::NUMERIC, 0),
      NULLIF(it->>'costPrice','')::NUMERIC,
      v_pct,
      COALESCE((it->>'isAvailable')::BOOLEAN, TRUE),
      NULLIF(it->>'shipDestination',''),
      v_old_notes->>(it->>'id'),
      CASE WHEN it ? 'requestedName' THEN NULLIF(BTRIM(it->>'requestedName'), '')
           ELSE v_old_reqs->(it->>'id')->>'name' END,
      CASE WHEN it ? 'requestedName' THEN NULLIF(it->>'requestedImpa', '')
           ELSE v_old_reqs->(it->>'id')->>'impa' END,
      p_user_id,
      p_user_id
    ) RETURNING id INTO v_new_id;

    -- Recorded costs follow the line.
    v_prev := v_old_lines->(it->>'id');
    IF v_prev IS NOT NULL THEN
      UPDATE purchase_lines  SET po_item_id = v_new_id WHERE po_item_id = (it->>'id')::BIGINT;
      UPDATE stock_movements SET po_item_id = v_new_id WHERE po_item_id = (it->>'id')::BIGINT;
      v_old_lines := v_old_lines - (it->>'id');
      SELECT * INTO v_cov FROM fn_po_line_cost_state(v_new_id);
      IF v_cov.live AND ((v_prev->>'item')::BIGINT IS DISTINCT FROM v_offered
           OR (v_prev->>'unit')::SMALLINT IS DISTINCT FROM NULLIF(it->>'unitId','')::SMALLINT) THEN
        RAISE EXCEPTION 'Produk atau satuan baris % tidak bisa diganti karena sudah punya pembelian atau stok yang diambil. Pindahkan ke stok atau batalkan pembeliannya dulu.', v_line
          USING ERRCODE = 'P0014', COLUMN = format('items[%s].offeredItemId', v_line - 1);
      END IF;
      IF COALESCE(NULLIF(it->>'qty','')::NUMERIC, 0) < v_cov.covered_qty THEN
        RAISE EXCEPTION 'Jumlah baris % tidak boleh kurang dari yang sudah dibeli atau diambil dari stok (% %).',
          v_line, fn_qty_text(v_cov.covered_qty), v_cov.unit_code
          USING ERRCODE = 'P0014', COLUMN = format('items[%s].qty', v_line - 1);
      END IF;
    END IF;

    -- A changed harga beli is the catalog's current price for that vendor.
    v_cost := NULLIF(it->>'costPrice','')::NUMERIC;
    -- Entered amount renews expired price.
    IF v_link IS NOT NULL AND v_cost > 0 AND v_priced THEN
      UPDATE vendor_products
         SET cost_price = v_cost, last_quoted_at = NOW(), updated_by = p_user_id
       WHERE id = v_link
         AND (v_old_costs->>(v_link::TEXT))::NUMERIC IS DISTINCT FROM v_cost
         AND (cost_price IS DISTINCT FROM v_cost OR NOT fn_price_is_fresh(last_quoted_at::date));
    END IF;
  END LOOP;

  -- Address, a charge or days keep the line, as on the quotation.
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    v_line := v_line + 1;
    INSERT INTO purchase_order_items (
      po_id, line_number, item_type,
      item_name, qty, unit_id, selling_price,
      discount_pct, is_available, ship_destination, shipping_days,
      created_by, updated_by
    ) VALUES (
      p_po_id,
      v_line,
      'shipping',
      'SHIPPING' || COALESCE(' - ' || NULLIF(TRIM(p_shipping_address), ''), ''),
      1,
      (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
      COALESCE(p_shipping_cost, 0),
      0,
      TRUE,
      NULLIF(TRIM(p_shipping_address), ''),
      p_shipping_days,
      p_user_id,
      p_user_id
    );
  END IF;

  -- Only kept ids left: drops.
  FOR v_key IN SELECT jsonb_object_keys(v_old_lines) LOOP
    IF (SELECT live FROM fn_po_line_cost_state(v_key::BIGINT)) THEN
      RAISE EXCEPTION 'Baris % % sudah punya pembelian atau stok yang diambil. Pindahkan ke stok atau batalkan pembeliannya dulu sebelum menghapus barisnya.',
        v_old_lines->v_key->>'no', v_old_lines->v_key->>'name'
        USING ERRCODE = 'P0014';
    END IF;
    -- Only dead links remain.
    UPDATE purchase_lines  SET po_item_id = NULL, po_qty = NULL WHERE po_item_id = v_key::BIGINT;
    UPDATE stock_movements SET po_item_id = NULL WHERE po_item_id = v_key::BIGINT;
  END LOOP;

  -- Refuses discount above gross.
  PERFORM fn_po_spread_discount(p_po_id);

  -- A delivered PO keeps what DELIVERED required.
  IF v_status = 'DELIVERED' AND NOT EXISTS (
    SELECT 1 FROM purchase_order_items
    WHERE po_id = p_po_id AND item_type = 'product' AND total_selling > 0
  ) THEN
    RAISE EXCEPTION 'Jumlah semua baris produk masih 0. Isi jumlah minimal satu baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Work started keeps what the gate required.
  IF v_status IN ('ON_PROGRESS', 'DELIVERED') THEN
    IF EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
        AND (vendor_product_id IS NULL OR fn_cost_missing(offered_item_id, cost_price))
    ) THEN
      RAISE EXCEPTION 'Setiap baris produk wajib memiliki vendor dan harga beli.'
        USING ERRCODE = 'P0014';
    END IF;
    IF NULLIF(TRIM(p_shipping_address), '') IS NULL AND EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
        AND NULLIF(TRIM(ship_destination), '') IS NULL
    ) THEN
      RAISE EXCEPTION 'Alamat pengiriman wajib diisi selama ada baris produk tanpa alamat tujuan.'
        USING ERRCODE = 'P0014';
    END IF;
  END IF;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_renew_entered_prices(p_quotation_id bigint, p_items jsonb)
 RETURNS void
 LANGUAGE sql
AS $function$
  -- Links lock in id order.
  WITH due AS (
    SELECT vp.id
      FROM vendor_products vp
      JOIN jsonb_array_elements(p_items) it
        ON vp.id = NULLIF(it->>'vendor_product_id', '')::BIGINT
       AND vp.item_id = NULLIF(it->>'offered_item_id', '')::BIGINT
     WHERE vp.cost_price > 0
       AND fn_price_in_unit(vp.item_id, NULLIF(it->>'unit_id', '')::SMALLINT)
       AND vp.cost_price = NULLIF(it->>'cost_price', '')::NUMERIC
       AND NOT fn_price_is_fresh(vp.last_quoted_at::date)
       -- Prices the quotation held stay.
       AND NOT EXISTS (
         SELECT 1 FROM quotation_items qi
         WHERE qi.quotation_id = p_quotation_id AND qi.vendor_product_id = vp.id
           AND qi.cost_price = vp.cost_price)
     ORDER BY vp.id
       FOR UPDATE OF vp
  )
  UPDATE vendor_products vp SET last_quoted_at = NOW()
    FROM due WHERE vp.id = due.id;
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

  -- Price 0 only while in progress.
  IF p_to = 'received' THEN
    SELECT x.i, x.name INTO l
    FROM (SELECT ROW_NUMBER() OVER (ORDER BY pl.id) - 1 AS i, pl.item_id, pl.unit_price, it.name
          FROM purchase_lines pl JOIN items it ON it.id = pl.item_id WHERE pl.purchase_id = p_id) x
    WHERE fn_cost_missing(x.item_id, x.unit_price) ORDER BY x.i LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Isi harga % dulu sebelum barang diterima.', l.name
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitPrice', l.i);
    END IF;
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
            FROM purchase_lines WHERE purchase_id = p_id AND fn_price_in_unit(item_id, unit_id)
            ORDER BY item_id, id) t
     WHERE vp.vendor_id = v_p.vendor_id AND vp.item_id = t.item_id AND vp.cost_price = 0;
  ELSIF p_to = 'cancelled' THEN
    -- Stock parts leave at cost.
    IF v_p.status = 'received' THEN
      FOR l IN
        SELECT pl.id, pl.item_id, pl.unit_id, it.name AS item_name, u.code AS unit_code, SUM(sm.qty) AS qty, SUM(sm.amount) AS amount
        FROM purchase_lines pl
        JOIN items it ON it.id = pl.item_id
        JOIN units u ON u.id = pl.unit_id
        JOIN stock_movements sm ON sm.purchase_line_id = pl.id AND sm.kind IN ('purchase', 'purchase_return')
        WHERE pl.purchase_id = p_id
        GROUP BY pl.id, it.name, u.code
        HAVING SUM(sm.qty) > 0
        ORDER BY pl.id
      LOOP
        SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(amount), 0) INTO v_have, v_value
        FROM stock_movements WHERE item_id = l.item_id AND unit_id = l.unit_id;
        IF v_have < l.qty THEN
          RAISE EXCEPTION 'Stok % tinggal % %, kurang dari % % yang masuk dari pembelian ini. Kembalikan atau sesuaikan dulu stoknya.',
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
CREATE OR REPLACE FUNCTION public.fn_recommend_lines(p_client_id bigint, p_item_ids bigint[])
 RETURNS TABLE(item_id bigint, vendor_product_id bigint, vendor_id bigint, vendor_name character varying, cost_price numeric, selling_price numeric, purchased_on date, cost_expired_on date, selling_expired_on date)
 LANGUAGE sql
 STABLE
AS $function$
  -- One row per item.
  WITH deals AS (
    SELECT qi.id AS line_id, qi.offered_item_id AS item_id, q.company_client_id,
           qi.vendor_product_id, qi.selling_price, q.created_at,
           fn_price_is_fresh(q.created_at::date) AS fresh
    FROM quotation_items qi
    JOIN quotations q ON q.id = qi.quotation_id
    WHERE qi.item_type = 'product'
      AND fn_price_in_unit(qi.offered_item_id, qi.unit_id)
      AND qi.offered_item_id = ANY(p_item_ids)
      AND q.status IN ('sent', 'accepted')
  ),
  own_price AS (
    SELECT DISTINCT ON (d.item_id) d.item_id, d.selling_price
    FROM deals d
    WHERE d.company_client_id = p_client_id AND d.selling_price > 0 AND d.fresh
    ORDER BY d.item_id, d.created_at DESC, d.line_id DESC
  ),
  any_price AS (
    SELECT DISTINCT ON (d.item_id) d.item_id, d.selling_price
    FROM deals d
    WHERE d.selling_price > 0 AND d.fresh
    ORDER BY d.item_id, d.created_at DESC, d.line_id DESC
  ),
  last_sold AS (
    SELECT d.item_id, MAX(d.created_at::date) AS sold_on
    FROM deals d
    WHERE d.selling_price > 0
    GROUP BY d.item_id
  ),
  -- Usable links: priced and fresh.
  links AS (
    SELECT lv.id, lv.item_id, lv.vendor_id, lv.cost_price,
           lv.last_quoted_at::date AS quoted_on,
           lv.cost_price > 0 AND fn_price_is_fresh(lv.last_quoted_at::date) AS usable
    FROM vendor_products lv
    JOIN vendors lvv ON lvv.id = lv.vendor_id AND lvv.is_active
    WHERE lv.item_id = ANY(p_item_ids) AND lv.is_active
  ),
  last_quoted AS (
    SELECT l.item_id, MAX(l.quoted_on) AS quoted_on, COUNT(*) AS priced
    FROM links l
    WHERE l.cost_price > 0
    GROUP BY l.item_id
  ),
  -- The newest live purchase wins.
  bought AS (
    SELECT DISTINCT ON (pl.item_id) pl.item_id, bl.id AS link_id,
           ROUND((pl.line_total + pl.shipping_share) / pl.qty, 2) AS landed,
           p.purchase_date, fn_price_is_fresh(p.purchase_date) AS fresh
    FROM purchase_lines pl
    JOIN purchases p ON p.id = pl.purchase_id AND p.status <> 'cancelled'
    JOIN items bi ON bi.id = pl.item_id
    JOIN links bl ON bl.item_id = pl.item_id AND bl.vendor_id = p.vendor_id
    WHERE pl.item_id = ANY(p_item_ids)
      AND pl.unit_id = COALESCE(bi.default_unit_id, pl.unit_id)
    ORDER BY pl.item_id, p.purchase_date DESC, p.id DESC, pl.id DESC
  ),
  -- Client's vendor, fresh price first.
  own_vendor AS (
    SELECT DISTINCT ON (d.item_id) d.item_id, ol.id, ol.usable
    FROM deals d
    JOIN links ol ON ol.id = d.vendor_product_id AND ol.cost_price > 0
    WHERE d.company_client_id = p_client_id
    ORDER BY d.item_id, ol.usable DESC, d.created_at DESC, d.line_id DESC
  ),
  -- Fresh, then priced, then cheapest.
  cheapest AS (
    SELECT DISTINCT ON (cl.item_id) cl.item_id, cl.id, cl.usable
    FROM links cl
    ORDER BY cl.item_id, cl.usable DESC, (cl.cost_price > 0) DESC, cl.cost_price ASC, cl.id ASC
  ),
  pick AS (
    SELECT i.id AS item_id,
           CASE WHEN b.fresh THEN b.link_id
                WHEN ow.usable THEN ow.id
                WHEN ch.usable THEN ch.id
                ELSE COALESCE(b.link_id, ow.id, ch.id) END AS link_id,
           CASE WHEN b.fresh THEN b.landed END AS landed,
           CASE WHEN b.fresh THEN b.purchase_date END AS purchased_on,
           -- Priced, but none fresh.
           (COALESCE(b.fresh, FALSE) OR COALESCE(ow.usable, FALSE) OR COALESCE(ch.usable, FALSE)) AS fresh,
           (b.item_id IS NOT NULL OR COALESCE(lq.priced, 0) > 0) AS priced,
           GREATEST(b.purchase_date, lq.quoted_on) AS last_priced_on,
           COALESCE(op.selling_price, ap.selling_price) AS selling_price,
           ls.sold_on
    FROM items i
    LEFT JOIN own_price op   ON op.item_id = i.id
    LEFT JOIN any_price ap   ON ap.item_id = i.id
    LEFT JOIN last_sold ls   ON ls.item_id = i.id
    LEFT JOIN bought b       ON b.item_id = i.id
    LEFT JOIN own_vendor ow  ON ow.item_id = i.id
    LEFT JOIN cheapest ch    ON ch.item_id = i.id
    LEFT JOIN last_quoted lq ON lq.item_id = i.id
    WHERE i.id = ANY(p_item_ids) AND i.is_active
  )
  SELECT pk.item_id, vp.id, v.id, v.name,
         CASE WHEN pk.landed IS NOT NULL THEN pk.landed
              WHEN pk.fresh OR NOT pk.priced THEN vp.cost_price END,
         pk.selling_price,
         pk.purchased_on,
         CASE WHEN pk.priced AND NOT pk.fresh THEN pk.last_priced_on END,
         CASE WHEN pk.selling_price IS NULL THEN pk.sold_on END
  FROM pick pk
  LEFT JOIN vendor_products vp ON vp.id = pk.link_id
  LEFT JOIN vendors v ON v.id = vp.vendor_id
  ORDER BY pk.item_id;
$function$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_prepare_quotation_lines(p_items jsonb, p_user_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_out     JSONB := '[]'::JSONB;
  v_item    JSONB;
  v_vendor  BIGINT;
  v_offered BIGINT;
  v_link    BIGINT;
BEGIN
  -- Leave a missing list to the caller's own validation.
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN p_items;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_vendor := NULLIF(v_item->>'vendor_id', '')::BIGINT;
    IF (v_item->>'is_available') = 'false' THEN
      -- Tidak Ditawarkan: nothing is sold, so nothing is priced.
      v_item := (v_item - 'vendor_product_id' - 'cost_price' - 'update_vendor_price' - 'product_url')
                || jsonb_build_object('selling_price', '0');
    ELSIF v_vendor IS NOT NULL AND NULLIF(v_item->>'vendor_product_id', '') IS NULL THEN
      v_offered := NULLIF(v_item->>'offered_item_id', '')::BIGINT;
      IF v_offered IS NULL THEN
        RAISE EXCEPTION 'Pilih produk yang ditawarkan sebelum memilih vendor.'
          USING ERRCODE = 'P0014';
      END IF;
      v_link := fn_link_vendor_item(
        v_vendor, v_offered, NULLIF(v_item->>'cost_price', '')::NUMERIC, p_user_id);
      v_item := jsonb_set(v_item, '{vendor_product_id}', to_jsonb(v_link));
    ELSIF NULLIF(v_item->>'vendor_product_id', '') IS NOT NULL
      AND NULLIF(v_item->>'offered_item_id', '') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM vendor_products
        WHERE id = (v_item->>'vendor_product_id')::BIGINT
          AND item_id = (v_item->>'offered_item_id')::BIGINT) THEN
      -- A vendor link names one product.
      RAISE EXCEPTION 'Vendor ini tidak menyediakan produk tersebut. Pilih vendor lain.'
        USING ERRCODE = 'P0014';
    END IF;
    -- A typed Link Produk goes on the line's vendor link; none keeps it.
    v_link := NULLIF(v_item->>'vendor_product_id', '')::BIGINT;
    IF v_item ? 'product_url' AND v_link IS NOT NULL THEN
      UPDATE vendor_products
         SET product_url = NULLIF(BTRIM(v_item->>'product_url'), ''),
             updated_by  = p_user_id
       WHERE id = v_link
         AND item_id = NULLIF(v_item->>'offered_item_id', '')::BIGINT
         AND product_url IS DISTINCT FROM NULLIF(BTRIM(v_item->>'product_url'), '');
    END IF;
    -- A retired unit is never picked again.
    PERFORM fn_refuse_retired_unit(NULLIF(v_item->>'unit_id', '')::SMALLINT, NULL, NULL);
    v_out := v_out || jsonb_build_array(v_item - 'vendor_id' - 'product_url');
  END LOOP;
  RETURN v_out;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_update_po_items(p_po_id bigint, p_user_id bigint, p_discount_pct numeric, p_notes text, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_shipping_ppn boolean DEFAULT NULL::boolean, p_ppn_enabled boolean DEFAULT NULL::boolean, p_payment_terms text DEFAULT NULL::text, p_client_ref_no text DEFAULT NULL::text, p_discount_steps jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_status      VARCHAR(20);
  v_quotation   BIGINT;
  v_line        INT := 0;
  v_offered     BIGINT;
  v_vendor      BIGINT;
  v_link        BIGINT;
  v_link_vendor BIGINT;
  v_stored      BIGINT[];
  v_old_costs   JSONB;
  v_old_notes   JSONB;
  v_old_units   JSONB;
  v_old_reqs    JSONB;
  v_cost        NUMERIC;
  it            JSONB;
  v_pct         NUMERIC(5,2);
  v_old_lines   JSONB;
  v_new_id      BIGINT;
  v_cov         RECORD;
  v_prev        JSONB;
  v_key         TEXT;
BEGIN
  SELECT status, quotation_id INTO v_status, v_quotation
  FROM purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_status = 'CANCELLED' THEN
    RAISE EXCEPTION 'PO yang dibatalkan tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;

  -- The PO lock above orders this with fn_replace_invoice.
  IF fn_po_lines_locked(p_po_id, v_status) THEN
    RAISE EXCEPTION 'PO yang sudah dikirim hanya bisa diubah jika invoicenya dibatalkan dan invoice pengganti belum diterbitkan.'
      USING ERRCODE = 'P0013';
  END IF;

  IF p_discount_pct IS NULL OR p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Daftar baris PO tidak valid.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Every element becomes a product line.
  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'PO harus memiliki minimal satu baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  -- One line, one cost owner.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE NULLIF(e->>'id', '') IS NOT NULL
    GROUP BY e->>'id' HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Baris PO terkirim dua kali. Muat ulang halaman.'
      USING ERRCODE = 'P0014';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE COALESCE(NULLIF(e->>'sellingPrice', '')::NUMERIC, 0) <= 0
  ) THEN
    RAISE EXCEPTION 'Semua baris produk harus memiliki harga jual.'
      USING ERRCODE = 'P0014';
  END IF;

  -- A PO line prints only its own name.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE NULLIF(BTRIM(e->>'itemName'), '') IS NULL
  ) THEN
    RAISE EXCEPTION 'Isi nama produk di setiap baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  -- A line links only this quotation.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE NULLIF(e->>'quotationItemId', '') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM quotation_items qi
        WHERE qi.id = (e->>'quotationItemId')::BIGINT
          AND qi.quotation_id = v_quotation
      )
  ) THEN
    RAISE EXCEPTION 'Baris quotation tidak termasuk dalam quotation PO ini.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Steps mode zeroes percent.
  p_discount_steps := fn_discount_steps_norm(p_discount_steps);
  v_pct := CASE WHEN p_discount_steps IS NULL THEN p_discount_pct ELSE 0 END;

  UPDATE purchase_orders
  SET discount_pct = v_pct,
      discount_steps = p_discount_steps,
      notes        = p_notes,
      shipping_ppn = COALESCE(p_shipping_ppn, shipping_ppn),
      ppn_enabled  = COALESCE(p_ppn_enabled, ppn_enabled),
      -- NULL keeps, blank clears.
      payment_terms = CASE WHEN p_payment_terms IS NULL THEN payment_terms
                           ELSE NULLIF(btrim(p_payment_terms), '') END,
      client_ref_no = CASE WHEN p_client_ref_no IS NULL THEN client_ref_no
                           ELSE NULLIF(btrim(p_client_ref_no), '') END,
      updated_by   = p_user_id
  WHERE id = p_po_id;

  -- Links the PO already stores stay valid.
  SELECT COALESCE(array_agg(vendor_product_id), '{}') INTO v_stored
  FROM purchase_order_items
  WHERE po_id = p_po_id AND vendor_product_id IS NOT NULL;

  -- What each link cost on this PO before the edit.
  SELECT COALESCE(jsonb_object_agg(vendor_product_id::TEXT, cost_price), '{}') INTO v_old_costs
  FROM purchase_order_items
  WHERE po_id = p_po_id AND vendor_product_id IS NOT NULL AND cost_price IS NOT NULL;

  -- Delivery note notes, kept by line id.
  SELECT COALESCE(jsonb_object_agg(id::TEXT, dn_note), '{}') INTO v_old_notes
  FROM purchase_order_items
  WHERE po_id = p_po_id AND dn_note IS NOT NULL;

  -- Requests kept by line id when unsent.
  SELECT COALESCE(jsonb_object_agg(id::TEXT,
           jsonb_build_object('name', requested_name, 'impa', requested_impa)), '{}')
    INTO v_old_reqs
  FROM purchase_order_items
  WHERE po_id = p_po_id AND item_type = 'product';

  -- Units, kept by line id: a line may keep a retired one.
  SELECT COALESCE(jsonb_object_agg(id::TEXT, unit_id), '{}') INTO v_old_units
  FROM purchase_order_items
  WHERE po_id = p_po_id AND unit_id IS NOT NULL;

  -- Costs follow a kept line.
  SELECT COALESCE(jsonb_object_agg(id::TEXT, jsonb_build_object(
           'item', offered_item_id, 'unit', unit_id, 'no', line_number, 'name', item_name)), '{}')
    INTO v_old_lines
  FROM purchase_order_items
  WHERE po_id = p_po_id AND item_type = 'product';

  DELETE FROM purchase_order_items WHERE po_id = p_po_id;

  FOR it IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_line    := v_line + 1;
    v_offered := NULLIF(it->>'offeredItemId','')::BIGINT;
    v_link    := NULLIF(it->>'vendorProductId','')::BIGINT;
    v_vendor  := NULLIF(it->>'vendorId','')::BIGINT;

    -- The supplier offers this product.
    IF (v_link IS NOT NULL OR v_vendor IS NOT NULL) AND v_offered IS NULL THEN
      RAISE EXCEPTION 'Pilih produk yang ditawarkan sebelum memilih vendor.'
        USING ERRCODE = 'P0014';
    END IF;
    IF v_link IS NOT NULL THEN
      SELECT vendor_id INTO v_link_vendor
      FROM vendor_products WHERE id = v_link AND item_id = v_offered;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Vendor ini tidak menyediakan produk tersebut. Pilih vendor lain.'
          USING ERRCODE = 'P0014';
      END IF;
      -- A new pick is linked like a vendor id.
      IF NOT v_link = ANY (v_stored) THEN
        v_link := fn_link_vendor_item(
          v_link_vendor, v_offered, NULLIF(it->>'costPrice','')::NUMERIC, p_user_id);
      END IF;
    ELSIF v_vendor IS NOT NULL THEN
      v_link := fn_link_vendor_item(
        v_vendor, v_offered, NULLIF(it->>'costPrice','')::NUMERIC, p_user_id);
    END IF;

    -- A typed Link Produk goes on the line's vendor link; none keeps it.
    IF it ? 'productUrl' AND v_link IS NOT NULL THEN
      UPDATE vendor_products
         SET product_url = NULLIF(BTRIM(it->>'productUrl'), ''), updated_by = p_user_id
       WHERE id = v_link
         AND product_url IS DISTINCT FROM NULLIF(BTRIM(it->>'productUrl'), '');
    END IF;

    -- A line keeps its stored unit, retired or not, but picks no retired one.
    PERFORM fn_refuse_retired_unit(
      NULLIF(it->>'unitId','')::SMALLINT, (v_old_units->>(it->>'id'))::SMALLINT, NULL);

    INSERT INTO purchase_order_items (
      po_id, quotation_item_id, line_number, item_type,
      offered_item_id, vendor_product_id, item_name, item_code,
      qty, unit_id, selling_price, cost_price,
      discount_pct, is_available, ship_destination, dn_note,
      requested_name, requested_impa,
      created_by, updated_by
    ) VALUES (
      p_po_id,
      NULLIF(it->>'quotationItemId','')::BIGINT,
      v_line,
      'product',
      v_offered,
      v_link,
      COALESCE(it->>'itemName',''),
      NULLIF(it->>'itemCode',''),
      COALESCE(NULLIF(it->>'qty','')::NUMERIC, 0),
      NULLIF(it->>'unitId','')::SMALLINT,
      COALESCE(NULLIF(it->>'sellingPrice','')::NUMERIC, 0),
      NULLIF(it->>'costPrice','')::NUMERIC,
      v_pct,
      COALESCE((it->>'isAvailable')::BOOLEAN, TRUE),
      NULLIF(it->>'shipDestination',''),
      v_old_notes->>(it->>'id'),
      CASE WHEN it ? 'requestedName' THEN NULLIF(BTRIM(it->>'requestedName'), '')
           ELSE v_old_reqs->(it->>'id')->>'name' END,
      CASE WHEN it ? 'requestedName' THEN NULLIF(it->>'requestedImpa', '')
           ELSE v_old_reqs->(it->>'id')->>'impa' END,
      p_user_id,
      p_user_id
    ) RETURNING id INTO v_new_id;

    -- Recorded costs follow the line.
    v_prev := v_old_lines->(it->>'id');
    IF v_prev IS NOT NULL THEN
      UPDATE purchase_lines  SET po_item_id = v_new_id WHERE po_item_id = (it->>'id')::BIGINT;
      UPDATE stock_movements SET po_item_id = v_new_id WHERE po_item_id = (it->>'id')::BIGINT;
      v_old_lines := v_old_lines - (it->>'id');
      SELECT * INTO v_cov FROM fn_po_line_cost_state(v_new_id);
      IF v_cov.live AND ((v_prev->>'item')::BIGINT IS DISTINCT FROM v_offered
           OR (v_prev->>'unit')::SMALLINT IS DISTINCT FROM NULLIF(it->>'unitId','')::SMALLINT) THEN
        RAISE EXCEPTION 'Produk atau satuan baris % tidak bisa diganti karena sudah punya pembelian atau stok yang diambil. Pindahkan ke stok atau batalkan pembeliannya dulu.', v_line
          USING ERRCODE = 'P0014', COLUMN = format('items[%s].offeredItemId', v_line - 1);
      END IF;
      IF COALESCE(NULLIF(it->>'qty','')::NUMERIC, 0) < v_cov.covered_qty THEN
        RAISE EXCEPTION 'Jumlah baris % tidak boleh kurang dari yang sudah dibeli atau diambil dari stok (% %).',
          v_line, fn_qty_text(v_cov.covered_qty), v_cov.unit_code
          USING ERRCODE = 'P0014', COLUMN = format('items[%s].qty', v_line - 1);
      END IF;
    END IF;

    -- A changed harga beli is the catalog's current price for that vendor.
    v_cost := NULLIF(it->>'costPrice','')::NUMERIC;
    -- Entered amount renews expired price.
    IF v_link IS NOT NULL AND v_cost > 0 THEN
      UPDATE vendor_products
         SET cost_price = v_cost, last_quoted_at = NOW(), updated_by = p_user_id
       WHERE id = v_link
         AND (v_old_costs->>(v_link::TEXT))::NUMERIC IS DISTINCT FROM v_cost
         AND (cost_price IS DISTINCT FROM v_cost OR NOT fn_price_is_fresh(last_quoted_at::date));
    END IF;
  END LOOP;

  -- Address, a charge or days keep the line, as on the quotation.
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    v_line := v_line + 1;
    INSERT INTO purchase_order_items (
      po_id, line_number, item_type,
      item_name, qty, unit_id, selling_price,
      discount_pct, is_available, ship_destination, shipping_days,
      created_by, updated_by
    ) VALUES (
      p_po_id,
      v_line,
      'shipping',
      'SHIPPING' || COALESCE(' - ' || NULLIF(TRIM(p_shipping_address), ''), ''),
      1,
      (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
      COALESCE(p_shipping_cost, 0),
      0,
      TRUE,
      NULLIF(TRIM(p_shipping_address), ''),
      p_shipping_days,
      p_user_id,
      p_user_id
    );
  END IF;

  -- Only kept ids left: drops.
  FOR v_key IN SELECT jsonb_object_keys(v_old_lines) LOOP
    IF (SELECT live FROM fn_po_line_cost_state(v_key::BIGINT)) THEN
      RAISE EXCEPTION 'Baris % % sudah punya pembelian atau stok yang diambil. Pindahkan ke stok atau batalkan pembeliannya dulu sebelum menghapus barisnya.',
        v_old_lines->v_key->>'no', v_old_lines->v_key->>'name'
        USING ERRCODE = 'P0014';
    END IF;
    -- Only dead links remain.
    UPDATE purchase_lines  SET po_item_id = NULL, po_qty = NULL WHERE po_item_id = v_key::BIGINT;
    UPDATE stock_movements SET po_item_id = NULL WHERE po_item_id = v_key::BIGINT;
  END LOOP;

  -- Refuses discount above gross.
  PERFORM fn_po_spread_discount(p_po_id);

  -- A delivered PO keeps what DELIVERED required.
  IF v_status = 'DELIVERED' AND NOT EXISTS (
    SELECT 1 FROM purchase_order_items
    WHERE po_id = p_po_id AND item_type = 'product' AND total_selling > 0
  ) THEN
    RAISE EXCEPTION 'Jumlah semua baris produk masih 0. Isi jumlah minimal satu baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Work started keeps what the gate required.
  IF v_status IN ('ON_PROGRESS', 'DELIVERED') THEN
    IF EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
        AND (vendor_product_id IS NULL OR fn_cost_missing(offered_item_id, cost_price))
    ) THEN
      RAISE EXCEPTION 'Setiap baris produk wajib memiliki vendor dan harga beli.'
        USING ERRCODE = 'P0014';
    END IF;
    IF NULLIF(TRIM(p_shipping_address), '') IS NULL AND EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
        AND NULLIF(TRIM(ship_destination), '') IS NULL
    ) THEN
      RAISE EXCEPTION 'Alamat pengiriman wajib diisi selama ada baris produk tanpa alamat tujuan.'
        USING ERRCODE = 'P0014';
    END IF;
  END IF;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_renew_entered_prices(p_quotation_id bigint, p_items jsonb)
 RETURNS void
 LANGUAGE sql
AS $function$
  -- Links lock in id order.
  WITH due AS (
    SELECT vp.id
      FROM vendor_products vp
      JOIN jsonb_array_elements(p_items) it
        ON vp.id = NULLIF(it->>'vendor_product_id', '')::BIGINT
       AND vp.item_id = NULLIF(it->>'offered_item_id', '')::BIGINT
     WHERE vp.cost_price > 0
       AND vp.cost_price = NULLIF(it->>'cost_price', '')::NUMERIC
       AND NOT fn_price_is_fresh(vp.last_quoted_at::date)
       -- Prices the quotation held stay.
       AND NOT EXISTS (
         SELECT 1 FROM quotation_items qi
         WHERE qi.quotation_id = p_quotation_id AND qi.vendor_product_id = vp.id
           AND qi.cost_price = vp.cost_price)
     ORDER BY vp.id
       FOR UPDATE OF vp
  )
  UPDATE vendor_products vp SET last_quoted_at = NOW()
    FROM due WHERE vp.id = due.id;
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

  -- Price 0 only while in progress.
  IF p_to = 'received' THEN
    SELECT x.i, x.name INTO l
    FROM (SELECT ROW_NUMBER() OVER (ORDER BY pl.id) - 1 AS i, pl.item_id, pl.unit_price, it.name
          FROM purchase_lines pl JOIN items it ON it.id = pl.item_id WHERE pl.purchase_id = p_id) x
    WHERE fn_cost_missing(x.item_id, x.unit_price) ORDER BY x.i LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Isi harga % dulu sebelum barang diterima.', l.name
        USING ERRCODE = 'P0014', COLUMN = format('lines[%s].unitPrice', l.i);
    END IF;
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
        JOIN stock_movements sm ON sm.purchase_line_id = pl.id AND sm.kind IN ('purchase', 'purchase_return')
        WHERE pl.purchase_id = p_id
        GROUP BY pl.id, it.name, u.code
        HAVING SUM(sm.qty) > 0
        ORDER BY pl.id
      LOOP
        SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(amount), 0) INTO v_have, v_value
        FROM stock_movements WHERE item_id = l.item_id AND unit_id = l.unit_id;
        IF v_have < l.qty THEN
          RAISE EXCEPTION 'Stok % tinggal % %, kurang dari % % yang masuk dari pembelian ini. Kembalikan atau sesuaikan dulu stoknya.',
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
CREATE OR REPLACE FUNCTION public.fn_recommend_lines(p_client_id bigint, p_item_ids bigint[])
 RETURNS TABLE(item_id bigint, vendor_product_id bigint, vendor_id bigint, vendor_name character varying, cost_price numeric, selling_price numeric, purchased_on date, cost_expired_on date, selling_expired_on date)
 LANGUAGE sql
 STABLE
AS $function$
  -- One row per item.
  WITH deals AS (
    SELECT qi.id AS line_id, qi.offered_item_id AS item_id, q.company_client_id,
           qi.vendor_product_id, qi.selling_price, q.created_at,
           fn_price_is_fresh(q.created_at::date) AS fresh
    FROM quotation_items qi
    JOIN quotations q ON q.id = qi.quotation_id
    WHERE qi.item_type = 'product'
      AND qi.offered_item_id = ANY(p_item_ids)
      AND q.status IN ('sent', 'accepted')
  ),
  own_price AS (
    SELECT DISTINCT ON (d.item_id) d.item_id, d.selling_price
    FROM deals d
    WHERE d.company_client_id = p_client_id AND d.selling_price > 0 AND d.fresh
    ORDER BY d.item_id, d.created_at DESC, d.line_id DESC
  ),
  any_price AS (
    SELECT DISTINCT ON (d.item_id) d.item_id, d.selling_price
    FROM deals d
    WHERE d.selling_price > 0 AND d.fresh
    ORDER BY d.item_id, d.created_at DESC, d.line_id DESC
  ),
  last_sold AS (
    SELECT d.item_id, MAX(d.created_at::date) AS sold_on
    FROM deals d
    WHERE d.selling_price > 0
    GROUP BY d.item_id
  ),
  -- Usable links: priced and fresh.
  links AS (
    SELECT lv.id, lv.item_id, lv.vendor_id, lv.cost_price,
           lv.last_quoted_at::date AS quoted_on,
           lv.cost_price > 0 AND fn_price_is_fresh(lv.last_quoted_at::date) AS usable
    FROM vendor_products lv
    JOIN vendors lvv ON lvv.id = lv.vendor_id AND lvv.is_active
    WHERE lv.item_id = ANY(p_item_ids) AND lv.is_active
  ),
  last_quoted AS (
    SELECT l.item_id, MAX(l.quoted_on) AS quoted_on, COUNT(*) AS priced
    FROM links l
    WHERE l.cost_price > 0
    GROUP BY l.item_id
  ),
  -- The newest live purchase wins.
  bought AS (
    SELECT DISTINCT ON (pl.item_id) pl.item_id, bl.id AS link_id,
           ROUND((pl.line_total + pl.shipping_share) / pl.qty, 2) AS landed,
           p.purchase_date, fn_price_is_fresh(p.purchase_date) AS fresh
    FROM purchase_lines pl
    JOIN purchases p ON p.id = pl.purchase_id AND p.status <> 'cancelled'
    JOIN items bi ON bi.id = pl.item_id
    JOIN links bl ON bl.item_id = pl.item_id AND bl.vendor_id = p.vendor_id
    WHERE pl.item_id = ANY(p_item_ids)
      AND pl.unit_id = COALESCE(bi.default_unit_id, pl.unit_id)
    ORDER BY pl.item_id, p.purchase_date DESC, p.id DESC, pl.id DESC
  ),
  -- Client's vendor, fresh price first.
  own_vendor AS (
    SELECT DISTINCT ON (d.item_id) d.item_id, ol.id, ol.usable
    FROM deals d
    JOIN links ol ON ol.id = d.vendor_product_id AND ol.cost_price > 0
    WHERE d.company_client_id = p_client_id
    ORDER BY d.item_id, ol.usable DESC, d.created_at DESC, d.line_id DESC
  ),
  -- Fresh, then priced, then cheapest.
  cheapest AS (
    SELECT DISTINCT ON (cl.item_id) cl.item_id, cl.id, cl.usable
    FROM links cl
    ORDER BY cl.item_id, cl.usable DESC, (cl.cost_price > 0) DESC, cl.cost_price ASC, cl.id ASC
  ),
  pick AS (
    SELECT i.id AS item_id,
           CASE WHEN b.fresh THEN b.link_id
                WHEN ow.usable THEN ow.id
                WHEN ch.usable THEN ch.id
                ELSE COALESCE(b.link_id, ow.id, ch.id) END AS link_id,
           CASE WHEN b.fresh THEN b.landed END AS landed,
           CASE WHEN b.fresh THEN b.purchase_date END AS purchased_on,
           -- Priced, but none fresh.
           (COALESCE(b.fresh, FALSE) OR COALESCE(ow.usable, FALSE) OR COALESCE(ch.usable, FALSE)) AS fresh,
           (b.item_id IS NOT NULL OR COALESCE(lq.priced, 0) > 0) AS priced,
           GREATEST(b.purchase_date, lq.quoted_on) AS last_priced_on,
           COALESCE(op.selling_price, ap.selling_price) AS selling_price,
           ls.sold_on
    FROM items i
    LEFT JOIN own_price op   ON op.item_id = i.id
    LEFT JOIN any_price ap   ON ap.item_id = i.id
    LEFT JOIN last_sold ls   ON ls.item_id = i.id
    LEFT JOIN bought b       ON b.item_id = i.id
    LEFT JOIN own_vendor ow  ON ow.item_id = i.id
    LEFT JOIN cheapest ch    ON ch.item_id = i.id
    LEFT JOIN last_quoted lq ON lq.item_id = i.id
    WHERE i.id = ANY(p_item_ids) AND i.is_active
  )
  SELECT pk.item_id, vp.id, v.id, v.name,
         CASE WHEN pk.landed IS NOT NULL THEN pk.landed
              WHEN pk.fresh OR NOT pk.priced THEN vp.cost_price END,
         pk.selling_price,
         pk.purchased_on,
         CASE WHEN pk.priced AND NOT pk.fresh THEN pk.last_priced_on END,
         CASE WHEN pk.selling_price IS NULL THEN pk.sold_on END
  FROM pick pk
  LEFT JOIN vendor_products vp ON vp.id = pk.link_id
  LEFT JOIN vendors v ON v.id = vp.vendor_id
  ORDER BY pk.item_id;
$function$;
-- +goose StatementEnd

DROP FUNCTION fn_item_for_unit(BIGINT, SMALLINT, BIGINT);
DROP FUNCTION fn_item_unit_sibling(BIGINT, SMALLINT);
DROP FUNCTION fn_price_in_unit(BIGINT, SMALLINT);
DROP INDEX idx_items_name_key;
