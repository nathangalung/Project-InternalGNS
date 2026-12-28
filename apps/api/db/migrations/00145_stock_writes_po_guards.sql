-- +goose Up
-- 00145 Stock writes, PO guards.

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_po_line_cost_state(p_line_id bigint)
 RETURNS TABLE(live boolean, covered_qty numeric, unit_code text)
 LANGUAGE sql
 STABLE
AS $function$
  -- Works on dropped ids.
  WITH p AS (
    SELECT COALESCE(bool_or(pu.status <> 'cancelled' AND pl.po_qty > 0), FALSE) AS live,
           COALESCE(SUM(pl.po_qty) FILTER (WHERE pu.status = 'received'), 0) AS received
    FROM purchase_lines pl
    JOIN purchases pu ON pu.id = pl.purchase_id
    WHERE pl.po_item_id = p_line_id
  ), m AS (
    SELECT COALESCE(-SUM(sm.qty), 0) AS taken
    FROM stock_movements sm
    WHERE sm.po_item_id = p_line_id AND sm.kind IN ('take', 'return')
  )
  SELECT p.live OR m.taken > 0, p.received + m.taken,
         (SELECT u.code::text FROM purchase_order_items pi JOIN units u ON u.id = pi.unit_id
           WHERE pi.id = p_line_id)
  FROM p, m;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_po_has_costs(p_po_id bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  SELECT EXISTS (
           SELECT 1 FROM purchase_order_items pi
           CROSS JOIN LATERAL fn_po_line_cost_state(pi.id) c
           WHERE pi.po_id = p_po_id AND pi.item_type = 'product' AND c.live);
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_stock_opening(p_item bigint, p_unit smallint, p_qty numeric, p_unit_cost numeric, p_date date, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_name TEXT;
  v_unit TEXT;
BEGIN
  PERFORM fn_stock_lock(ARRAY[p_item]);
  SELECT name INTO v_name FROM items WHERE id = p_item AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk tidak ditemukan atau sudah nonaktif.'
      USING ERRCODE = 'P0014', COLUMN = 'itemId';
  END IF;
  SELECT code INTO v_unit FROM units WHERE id = p_unit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Satuan tidak ditemukan.'
      USING ERRCODE = 'P0014', COLUMN = 'unitId';
  END IF;
  PERFORM fn_refuse_retired_unit(p_unit, NULL, 'unitId');
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Jumlah harus lebih dari 0.'
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  IF p_unit_cost IS NULL OR p_unit_cost < 0 THEN
    RAISE EXCEPTION 'Harga per satuan tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'unitCost';
  END IF;
  IF p_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Tanggal stok awal tidak boleh setelah hari ini.'
      USING ERRCODE = 'P0014', COLUMN = 'movementDate';
  END IF;
  IF p_date < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Tanggal stok awal terlalu lama. Cek tahunnya.'
      USING ERRCODE = 'P0014', COLUMN = 'movementDate';
  END IF;
  -- Opening starts a balance once.
  IF EXISTS (SELECT 1 FROM stock_movements WHERE item_id = p_item AND unit_id = p_unit) THEN
    RAISE EXCEPTION 'Stok awal % (%) sudah tercatat atau stoknya sudah bergerak. Pakai Sesuaikan untuk mengubah jumlahnya.', v_name, v_unit
      USING ERRCODE = 'P0013';
  END IF;
  RETURN fn_stock_post(p_item, p_unit, 'opening', p_qty, ROUND(p_qty * p_unit_cost, 2), p_date,
                       NULL, NULL, NULL, NULL, p_user_id);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_stock_adjust(p_item bigint, p_unit smallint, p_counted numeric, p_expected numeric, p_reason text, p_unit_cost numeric, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_qty   NUMERIC;
  v_delta NUMERIC;
BEGIN
  IF NULLIF(BTRIM(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Isi alasan penyesuaian.'
      USING ERRCODE = 'P0014', COLUMN = 'reason';
  END IF;
  IF p_counted IS NULL OR p_counted < 0 THEN
    RAISE EXCEPTION 'Jumlah fisik tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'countedQty';
  END IF;
  IF p_unit_cost < 0 THEN
    RAISE EXCEPTION 'Harga per satuan tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'unitCost';
  END IF;
  PERFORM fn_stock_lock(ARRAY[p_item]);
  IF NOT EXISTS (SELECT 1 FROM items WHERE id = p_item) THEN
    RAISE EXCEPTION 'Produk tidak ditemukan.'
      USING ERRCODE = 'P0014', COLUMN = 'itemId';
  END IF;
  SELECT COALESCE(SUM(qty), 0) INTO v_qty
  FROM stock_movements WHERE item_id = p_item AND unit_id = p_unit;
  -- New balance, no retired unit.
  IF NOT EXISTS (SELECT 1 FROM stock_movements WHERE item_id = p_item AND unit_id = p_unit) THEN
    PERFORM fn_refuse_retired_unit(p_unit, NULL, 'unitId');
  END IF;
  IF v_qty IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'Stok sudah berubah. Muat ulang halaman.'
      USING ERRCODE = 'P0010';
  END IF;
  v_delta := p_counted - v_qty;
  IF v_delta = 0 THEN
    RAISE EXCEPTION 'Jumlah fisik sama dengan stok tercatat.'
      USING ERRCODE = 'P0014', COLUMN = 'countedQty';
  END IF;
  -- Gain at average or cost.
  RETURN fn_stock_post(p_item, p_unit, 'adjust', v_delta,
                       CASE WHEN v_delta > 0 AND v_qty <= 0 THEN ROUND(v_delta * p_unit_cost, 2) END,
                       CURRENT_DATE, NULL, NULL, NULL, p_reason, p_user_id);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_stock_take(p_po_item_id bigint, p_qty numeric, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_po     BIGINT;
  v_status TEXT;
  v_line   RECORD;
  v_id     BIGINT;
BEGIN
  SELECT po_id INTO v_po FROM purchase_order_items WHERE id = p_po_item_id;
  SELECT status INTO v_status FROM purchase_orders WHERE id = v_po FOR UPDATE;
  -- Reread under PO lock.
  SELECT c.*, i.name AS item_name, u.code AS unit_code INTO v_line
  FROM fn_po_line_coverage(v_po) c
  LEFT JOIN items i ON i.id = c.item_id
  LEFT JOIN units u ON u.id = c.unit_id
  WHERE c.line_id = p_po_item_id;
  IF v_status IS NULL OR v_line.line_id IS NULL THEN
    RAISE EXCEPTION 'Baris PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF v_status = 'CANCELLED' THEN
    RAISE EXCEPTION 'PO yang dibatalkan tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;
  IF v_line.item_id IS NULL OR v_line.unit_id IS NULL OR NOT v_line.billed THEN
    RAISE EXCEPTION 'Baris ini tidak bisa diambil dari stok.'
      USING ERRCODE = 'P0014', COLUMN = 'poItemId';
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Jumlah harus lebih dari 0.'
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  IF p_qty > v_line.open_qty THEN
    RAISE EXCEPTION 'Jumlah melebihi sisa kebutuhan baris ini (% %).', fn_qty_text(v_line.open_qty), v_line.unit_code
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  v_id := fn_stock_post(v_line.item_id, v_line.unit_id, 'take', -p_qty, NULL, CURRENT_DATE,
                        NULL, v_po, p_po_item_id, NULL, p_user_id);
  INSERT INTO po_status_history (po_id, from_status, to_status, note, changed_by)
  VALUES (v_po, v_status, v_status,
          format('Ambil dari stok %s %s %s', fn_qty_text(p_qty), v_line.unit_code, v_line.item_name), p_user_id);
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_stock_return(p_po_item_id bigint, p_qty numeric, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_po     BIGINT;
  v_status TEXT;
  v_line   RECORD;
  v_id     BIGINT;
BEGIN
  SELECT po_id INTO v_po FROM purchase_order_items WHERE id = p_po_item_id;
  SELECT status INTO v_status FROM purchase_orders WHERE id = v_po FOR UPDATE;
  -- Reread under PO lock.
  SELECT c.*, i.name AS item_name, u.code AS unit_code INTO v_line
  FROM fn_po_line_coverage(v_po) c
  LEFT JOIN items i ON i.id = c.item_id
  LEFT JOIN units u ON u.id = c.unit_id
  WHERE c.line_id = p_po_item_id;
  IF v_status IS NULL OR v_line.line_id IS NULL THEN
    RAISE EXCEPTION 'Baris PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Jumlah harus lebih dari 0.'
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  IF p_qty > v_line.taken_qty THEN
    RAISE EXCEPTION 'Jumlah melebihi yang diambil dari stok (% %).', fn_qty_text(v_line.taken_qty), v_line.unit_code
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  -- Back at take cost.
  v_id := fn_stock_post(v_line.item_id, v_line.unit_id, 'return', p_qty,
                        ROUND(v_line.taken_cost * p_qty / v_line.taken_qty, 2), CURRENT_DATE,
                        NULL, v_po, p_po_item_id, NULL, p_user_id);
  INSERT INTO po_status_history (po_id, from_status, to_status, note, changed_by)
  VALUES (v_po, v_status, v_status,
          format('%s %s %s dikembalikan ke stok', fn_qty_text(p_qty), v_line.unit_code, v_line.item_name), p_user_id);
  RETURN v_id;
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
CREATE OR REPLACE FUNCTION public.fn_change_po_status(p_po_id bigint, p_new_status text, p_user_id bigint, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_old        TEXT;
  v_ok         BOOLEAN;
  v_po_number  TEXT;
  v_dn_current TEXT;
  v_file       TEXT;
  v_dn         TEXT;
  v_note       TEXT := NULLIF(BTRIM(p_note), '');
BEGIN
  SELECT status, po_number, delivery_note_number, file_url
    INTO v_old, v_po_number, v_dn_current, v_file
    FROM purchase_orders WHERE id = p_po_id FOR UPDATE;

  IF v_old IS NULL THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_old = p_new_status THEN
    RETURN;
  END IF;

  IF v_old IN ('DELIVERED', 'CANCELLED') THEN
    RAISE EXCEPTION 'PO yang sudah dikirim atau dibatalkan tidak dapat diubah statusnya.'
      USING ERRCODE = 'P0012';
  END IF;

  -- PENDING and UPLOADED follow the file.
  IF (v_old = 'PENDING' AND p_new_status = 'UPLOADED')
     OR (v_old = 'UPLOADED' AND p_new_status = 'PENDING') THEN
    RAISE EXCEPTION 'Status ini mengikuti berkas PO. Unggah atau hapus berkas PO untuk mengubahnya.'
      USING ERRCODE = 'P0012';
  END IF;

  v_ok := CASE
    WHEN v_old = 'PENDING'     AND p_new_status IN ('CANCELLED')                        THEN TRUE
    WHEN v_old = 'UPLOADED'    AND p_new_status IN ('ON_PROGRESS','CANCELLED')          THEN TRUE
    WHEN v_old = 'ON_PROGRESS' AND p_new_status IN ('DELIVERED','UPLOADED','CANCELLED') THEN TRUE
    ELSE FALSE
  END;

  IF NOT v_ok THEN
    RAISE EXCEPTION 'Perubahan status PO ini tidak diizinkan.'
      USING ERRCODE = 'P0012';
  END IF;

  IF p_new_status = 'CANCELLED' AND v_note IS NULL THEN
    RAISE EXCEPTION 'Alasan pembatalan wajib diisi.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Recorded goods block cancel.
  IF p_new_status = 'CANCELLED' AND fn_po_has_costs(p_po_id) THEN
    RAISE EXCEPTION 'PO ini sudah punya pembelian atau stok yang diambil. Pindahkan semuanya ke stok atau batalkan pembeliannya dulu, lalu batalkan PO.'
      USING ERRCODE = 'P0013';
  END IF;

  IF p_new_status = 'UPLOADED' AND v_file IS NULL THEN
    RAISE EXCEPTION 'PO belum memiliki berkas. Unggah berkas PO terlebih dahulu.'
      USING ERRCODE = 'P0012';
  END IF;

  -- Work needs the client's PO number.
  IF p_new_status IN ('ON_PROGRESS', 'DELIVERED') AND v_po_number IS NULL THEN
    RAISE EXCEPTION 'No. PO klien belum diisi. Isi No. PO terlebih dahulu.'
      USING ERRCODE = 'P0012';
  END IF;

  -- Work needs a priced product.
  IF p_new_status IN ('ON_PROGRESS', 'DELIVERED') AND (
    NOT EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
    )
    OR EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
        AND (selling_price IS NULL OR selling_price <= 0)
    )
  ) THEN
    RAISE EXCEPTION 'PO harus memiliki minimal satu baris produk dan setiap baris produk harus memiliki harga jual. Lengkapi melalui Ubah PO.'
      USING ERRCODE = 'P0012';
  END IF;

  -- Every product line needs its supplier and cost.
  IF p_new_status IN ('ON_PROGRESS', 'DELIVERED') AND EXISTS (
    SELECT 1 FROM purchase_order_items
    WHERE po_id = p_po_id AND item_type = 'product'
      AND (vendor_product_id IS NULL OR fn_cost_missing(offered_item_id, cost_price))
  ) THEN
    RAISE EXCEPTION 'Setiap baris produk harus memiliki vendor dan harga beli. Lengkapi melalui Ubah PO.'
      USING ERRCODE = 'P0012';
  END IF;

  -- One qty 0 line is allowed; an all-zero PO would bill Rp 0.
  IF p_new_status IN ('ON_PROGRESS', 'DELIVERED') AND NOT EXISTS (
    SELECT 1 FROM purchase_order_items
    WHERE po_id = p_po_id AND item_type = 'product' AND total_selling > 0
  ) THEN
    RAISE EXCEPTION 'Jumlah semua baris produk masih 0. Isi jumlah minimal satu baris produk melalui Ubah PO.'
      USING ERRCODE = 'P0012';
  END IF;

  -- A note never downloaded is issued on delivery, since the invoice
  -- carries its number.
  IF p_new_status = 'DELIVERED' AND v_dn_current IS NULL THEN
    v_dn := fn_next_doc_no('DN');
  END IF;

  UPDATE purchase_orders
  SET status               = p_new_status,
      delivery_note_number = COALESCE(v_dn, delivery_note_number),
      -- The note is dated the WIB day its number is issued.
      delivery_note_date   = CASE WHEN v_dn IS NOT NULL THEN CURRENT_DATE
                                  ELSE delivery_note_date END,
      updated_by           = p_user_id
  WHERE id = p_po_id;

  INSERT INTO po_status_history (po_id, from_status, to_status, note, changed_by)
  VALUES (p_po_id, v_old, p_new_status, v_note, p_user_id);

  IF p_new_status = 'DELIVERED' THEN
    PERFORM fn_create_invoice(p_po_id, p_user_id);
  END IF;
END;
$function$;
-- +goose StatementEnd

-- +goose Down

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_change_po_status(p_po_id bigint, p_new_status text, p_user_id bigint, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_old        TEXT;
  v_ok         BOOLEAN;
  v_po_number  TEXT;
  v_dn_current TEXT;
  v_file       TEXT;
  v_dn         TEXT;
  v_note       TEXT := NULLIF(BTRIM(p_note), '');
BEGIN
  SELECT status, po_number, delivery_note_number, file_url
    INTO v_old, v_po_number, v_dn_current, v_file
    FROM purchase_orders WHERE id = p_po_id FOR UPDATE;

  IF v_old IS NULL THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_old = p_new_status THEN
    RETURN;
  END IF;

  IF v_old IN ('DELIVERED', 'CANCELLED') THEN
    RAISE EXCEPTION 'PO yang sudah dikirim atau dibatalkan tidak dapat diubah statusnya.'
      USING ERRCODE = 'P0012';
  END IF;

  -- PENDING and UPLOADED follow the file.
  IF (v_old = 'PENDING' AND p_new_status = 'UPLOADED')
     OR (v_old = 'UPLOADED' AND p_new_status = 'PENDING') THEN
    RAISE EXCEPTION 'Status ini mengikuti berkas PO. Unggah atau hapus berkas PO untuk mengubahnya.'
      USING ERRCODE = 'P0012';
  END IF;

  v_ok := CASE
    WHEN v_old = 'PENDING'     AND p_new_status IN ('CANCELLED')                        THEN TRUE
    WHEN v_old = 'UPLOADED'    AND p_new_status IN ('ON_PROGRESS','CANCELLED')          THEN TRUE
    WHEN v_old = 'ON_PROGRESS' AND p_new_status IN ('DELIVERED','UPLOADED','CANCELLED') THEN TRUE
    ELSE FALSE
  END;

  IF NOT v_ok THEN
    RAISE EXCEPTION 'Perubahan status PO ini tidak diizinkan.'
      USING ERRCODE = 'P0012';
  END IF;

  IF p_new_status = 'CANCELLED' AND v_note IS NULL THEN
    RAISE EXCEPTION 'Alasan pembatalan wajib diisi.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_new_status = 'UPLOADED' AND v_file IS NULL THEN
    RAISE EXCEPTION 'PO belum memiliki berkas. Unggah berkas PO terlebih dahulu.'
      USING ERRCODE = 'P0012';
  END IF;

  -- Work needs the client's PO number.
  IF p_new_status IN ('ON_PROGRESS', 'DELIVERED') AND v_po_number IS NULL THEN
    RAISE EXCEPTION 'No. PO klien belum diisi. Isi No. PO terlebih dahulu.'
      USING ERRCODE = 'P0012';
  END IF;

  -- Work needs a priced product.
  IF p_new_status IN ('ON_PROGRESS', 'DELIVERED') AND (
    NOT EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
    )
    OR EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
        AND (selling_price IS NULL OR selling_price <= 0)
    )
  ) THEN
    RAISE EXCEPTION 'PO harus memiliki minimal satu baris produk dan setiap baris produk harus memiliki harga jual. Lengkapi melalui Ubah PO.'
      USING ERRCODE = 'P0012';
  END IF;

  -- Every product line needs its supplier and cost.
  IF p_new_status IN ('ON_PROGRESS', 'DELIVERED') AND EXISTS (
    SELECT 1 FROM purchase_order_items
    WHERE po_id = p_po_id AND item_type = 'product'
      AND (vendor_product_id IS NULL OR cost_price IS NULL OR cost_price <= 0)
  ) THEN
    RAISE EXCEPTION 'Setiap baris produk harus memiliki vendor dan harga beli. Lengkapi melalui Ubah PO.'
      USING ERRCODE = 'P0012';
  END IF;

  -- One qty 0 line is allowed; an all-zero PO would bill Rp 0.
  IF p_new_status IN ('ON_PROGRESS', 'DELIVERED') AND NOT EXISTS (
    SELECT 1 FROM purchase_order_items
    WHERE po_id = p_po_id AND item_type = 'product' AND total_selling > 0
  ) THEN
    RAISE EXCEPTION 'Jumlah semua baris produk masih 0. Isi jumlah minimal satu baris produk melalui Ubah PO.'
      USING ERRCODE = 'P0012';
  END IF;

  -- A note never downloaded is issued on delivery, since the invoice
  -- carries its number.
  IF p_new_status = 'DELIVERED' AND v_dn_current IS NULL THEN
    v_dn := fn_next_doc_no('DN');
  END IF;

  UPDATE purchase_orders
  SET status               = p_new_status,
      delivery_note_number = COALESCE(v_dn, delivery_note_number),
      -- The note is dated the WIB day its number is issued.
      delivery_note_date   = CASE WHEN v_dn IS NOT NULL THEN CURRENT_DATE
                                  ELSE delivery_note_date END,
      updated_by           = p_user_id
  WHERE id = p_po_id;

  INSERT INTO po_status_history (po_id, from_status, to_status, note, changed_by)
  VALUES (p_po_id, v_old, p_new_status, v_note, p_user_id);

  IF p_new_status = 'DELIVERED' THEN
    PERFORM fn_create_invoice(p_po_id, p_user_id);
  END IF;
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
    );

    -- A changed harga beli is the catalog's current price for that vendor.
    v_cost := NULLIF(it->>'costPrice','')::NUMERIC;
    IF v_link IS NOT NULL AND v_cost > 0
       AND (v_old_costs->>(v_link::TEXT))::NUMERIC IS DISTINCT FROM v_cost THEN
      UPDATE vendor_products
         SET cost_price = v_cost, last_quoted_at = NOW(), updated_by = p_user_id
       WHERE id = v_link AND cost_price IS DISTINCT FROM v_cost;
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
        AND (vendor_product_id IS NULL OR cost_price IS NULL OR cost_price <= 0)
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

DROP FUNCTION fn_stock_return(bigint, numeric, bigint);
DROP FUNCTION fn_stock_take(bigint, numeric, bigint);
DROP FUNCTION fn_stock_adjust(bigint, smallint, numeric, numeric, text, numeric, bigint);
DROP FUNCTION fn_stock_opening(bigint, smallint, numeric, numeric, date, bigint);
DROP FUNCTION fn_po_has_costs(bigint);
DROP FUNCTION fn_po_line_cost_state(bigint);
