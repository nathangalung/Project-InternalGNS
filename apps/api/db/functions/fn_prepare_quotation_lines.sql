-- Canonical current body of fn_prepare_quotation_lines (deployed by migration 00155).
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
        CASE WHEN fn_item_sold_in_unit(v_offered, NULLIF(v_item->>'unit_id', '')::SMALLINT)
             THEN NULLIF(v_item->>'cost_price', '')::NUMERIC END, p_user_id);
      v_item := jsonb_set(v_item, '{vendor_product_id}', to_jsonb(v_link));
    ELSIF NULLIF(v_item->>'vendor_product_id', '') IS NOT NULL
      AND NULLIF(v_item->>'offered_item_id', '') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM vendor_products
        WHERE id = (v_item->>'vendor_product_id')::BIGINT
          AND item_id = (v_item->>'offered_item_id')::BIGINT) THEN
      -- A vendor link names a single product.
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
$function$
