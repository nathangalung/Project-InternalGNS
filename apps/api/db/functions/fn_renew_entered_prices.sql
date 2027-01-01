-- Canonical current body of fn_renew_entered_prices (deployed by migration 00155).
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
       AND fn_item_sold_in_unit(vp.item_id, NULLIF(it->>'unit_id', '')::SMALLINT)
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
$function$
