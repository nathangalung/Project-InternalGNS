-- Canonical current body of fn_recommend_lines (deployed by migration 00155).
CREATE OR REPLACE FUNCTION public.fn_recommend_lines(p_client_id bigint, p_item_ids bigint[])
 RETURNS TABLE(item_id bigint, vendor_product_id bigint, vendor_id bigint, vendor_name character varying, cost_price numeric, selling_price numeric, purchased_on date, cost_expired_on date, selling_expired_on date)
 LANGUAGE sql
 STABLE
AS $function$
  -- A single row per item.
  WITH deals AS (
    SELECT qi.id AS line_id, qi.offered_item_id AS item_id, q.company_client_id,
           qi.vendor_product_id, qi.selling_price, q.created_at,
           fn_price_is_fresh(q.created_at::date) AS fresh
    FROM quotation_items qi
    JOIN quotations q ON q.id = qi.quotation_id
    WHERE qi.item_type = 'product'
      AND fn_item_sold_in_unit(qi.offered_item_id, qi.unit_id)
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
$function$
