-- Canonical current body of fn_update_po_items (deployed by migration 00155).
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
    RAISE EXCEPTION 'PO harus memiliki minimal 1 baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Each line has a single cost owner.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE NULLIF(e->>'id', '') IS NOT NULL
    GROUP BY e->>'id' HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Baris PO terkirim 2 kali. Muat ulang halaman.'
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
  SELECT COALESCE(jsonb_object_agg(vendor_product_id || ':' || cost_price, TRUE), '{}') INTO v_old_costs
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

  -- Units, kept by line id: a line may keep a retired unit.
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
    v_priced  := fn_item_sold_in_unit(v_offered, NULLIF(it->>'unitId','')::SMALLINT);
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

    -- A line keeps its stored unit, retired or not, but picks no retired unit.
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
         AND NOT v_old_costs ? (v_link || ':' || v_cost::NUMERIC(15,2))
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
    RAISE EXCEPTION 'Jumlah semua baris produk masih 0. Isi jumlah minimal 1 baris produk.'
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
$function$
