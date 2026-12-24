-- +goose Up
-- 00146 Purchase recommendation, profit series.

-- +goose StatementBegin
DROP FUNCTION public.fn_recommend_lines(bigint, bigint[]);
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION public.fn_recommend_lines(p_client_id bigint, p_item_ids bigint[])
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

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_suggest_selling_prices(p_item_id bigint, p_limit integer DEFAULT 5)
 RETURNS TABLE(quotation_no character varying, quotation_date timestamp with time zone, client_name character varying, qty numeric, cost_price numeric, selling_price numeric, profit_pct numeric)
 LANGUAGE sql
 STABLE
AS $function$
  -- Fresh deals only.
  SELECT
    q.quotation_no,
    q.created_at,
    q.company_client_name,
    qi.qty,
    qi.cost_price,
    qi.selling_price,
    qi.profit_pct
  FROM quotation_items qi
  JOIN quotations q ON q.id = qi.quotation_id
  WHERE qi.offered_item_id    = p_item_id
    AND qi.is_available       = TRUE
    AND qi.selling_price      > 0
    AND q.status              IN ('sent','accepted')
    AND fn_price_is_fresh(q.created_at::date)
  ORDER BY q.created_at DESC, q.id DESC, qi.line_number
  LIMIT p_limit;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_link_vendor_item(p_vendor_id bigint, p_item_id bigint, p_cost numeric, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_link BIGINT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND is_active) THEN
    RAISE EXCEPTION 'Vendor tidak ditemukan atau sudah nonaktif. Pilih vendor lain.'
      USING ERRCODE = 'P0014';
  END IF;
  INSERT INTO vendor_products (vendor_id, item_id, cost_price, last_quoted_at, created_by, updated_by)
  VALUES (p_vendor_id, p_item_id, COALESCE(p_cost, 0), NOW(), p_user_id, p_user_id)
  ON CONFLICT (vendor_id, item_id) DO UPDATE
     SET is_active  = TRUE,
         -- A link still at 0 takes its first real price.
         cost_price = CASE WHEN vendor_products.cost_price = 0
                           THEN EXCLUDED.cost_price
                           ELSE vendor_products.cost_price END,
         -- First price dated today.
         last_quoted_at = CASE WHEN vendor_products.cost_price = 0 AND EXCLUDED.cost_price > 0
                               THEN NOW()
                               ELSE vendor_products.last_quoted_at END,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()
  RETURNING id INTO v_link;
  RETURN v_link;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION public.fn_renew_entered_prices(p_quotation_id bigint, p_items jsonb)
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
DO $do$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT v.fn, v.prep, E'\n  PERFORM fn_renew_entered_prices(' || v.args || ');' AS renew
    FROM (VALUES
      ('fn_create_quotation', 'p_items := fn_prepare_quotation_lines(p_items, p_created_by);', 'NULL, p_items'),
      ('fn_update_quotation', 'p_items := fn_prepare_quotation_lines(p_items, p_user_id);', 'p_id, p_items'),
      ('fn_quotation_add_lines', 'v_items := fn_prepare_quotation_lines(p_items, p_user_id);', 'p_quotation_id, v_items'),
      ('fn_quotation_update_line',
       'v_item := fn_prepare_quotation_lines(jsonb_build_array(p_item), p_user_id) -> 0;',
       'p_quotation_id, jsonb_build_array(v_item)')) v(fn, prep, args)
  LOOP
    EXECUTE replace(pg_get_functiondef(r.fn::regproc), r.prep, r.prep || r.renew);
  END LOOP;
END;
$do$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION public.fn_quotation_cost(p_quotation_id bigint)
 RETURNS TABLE(cost numeric)
 LANGUAGE sql
 STABLE
AS $function$
  -- PO cost, else the plan.
  SELECT COALESCE(
    (SELECT SUM(pp.cost)
       FROM purchase_orders po
       CROSS JOIN LATERAL fn_po_profit(po.id) pp
      WHERE po.quotation_id = p_quotation_id),
    (SELECT COALESCE(SUM(qi.qty * qi.cost_price) FILTER (WHERE qi.cost_price IS NOT NULL), 0)
       FROM quotation_items qi
      WHERE qi.quotation_id = p_quotation_id));
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_profit_by_period(p_from date, p_to date, p_interval text, p_with_delivered boolean)
 RETURNS TABLE(month text, value numeric)
 LANGUAGE sql
 STABLE
AS $function$
  -- Paid, or delivered PO invoices.
  WITH inv AS (
    SELECT i.id, i.quotation_id, i.invoice_date, i.dpp
    FROM invoices i
    WHERE i.status = 'paid'
       OR (p_with_delivered
           AND i.status IN ('draft', 'sent', 'overdue')
           AND EXISTS (SELECT 1 FROM purchase_orders dp
                        WHERE dp.id = i.po_id AND dp.status = 'DELIVERED'))
  ),
  fmt AS (
    SELECT CASE p_interval WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END AS f
  ),
  -- Cost books at first invoice.
  first_inv AS (
    SELECT inv.quotation_id, MIN(inv.invoice_date) AS first_date
    FROM inv
    GROUP BY inv.quotation_id
  ),
  -- Product DPP, like PO page.
  rev AS (
    SELECT to_char(date_trunc(p_interval, i.invoice_date), fmt.f) AS month,
           SUM(i.dpp - COALESCE(sh.dpp, 0)) AS revenue
    FROM inv i
    CROSS JOIN fmt
    LEFT JOIN LATERAL (
      SELECT SUM(ii.dpp) AS dpp FROM invoice_items ii
       WHERE ii.invoice_id = i.id AND ii.line_type = 'shipping'
    ) sh ON TRUE
    WHERE i.invoice_date >= p_from AND i.invoice_date < p_to
    GROUP BY 1
  ),
  expm AS (
    SELECT to_char(date_trunc(p_interval, fi.first_date), fmt.f) AS month,
           SUM(c.cost) AS expenses
    FROM first_inv fi
    CROSS JOIN fmt
    CROSS JOIN LATERAL fn_quotation_cost(fi.quotation_id) c
    WHERE fi.first_date >= p_from AND fi.first_date < p_to
    GROUP BY 1
  )
  SELECT m.month, COALESCE(rev.revenue, 0) - COALESCE(expm.expenses, 0)
  FROM (SELECT rev.month FROM rev UNION SELECT expm.month FROM expm) m
  LEFT JOIN rev  ON rev.month  = m.month
  LEFT JOIN expm ON expm.month = m.month
  ORDER BY m.month;
$function$;
-- +goose StatementEnd

-- +goose Down
DROP FUNCTION public.fn_profit_by_period(date, date, text, boolean);
DROP FUNCTION public.fn_quotation_cost(bigint);

-- +goose StatementBegin
DO $do$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT v.fn, v.prep, E'\n  PERFORM fn_renew_entered_prices(' || v.args || ');' AS renew
    FROM (VALUES
      ('fn_create_quotation', 'p_items := fn_prepare_quotation_lines(p_items, p_created_by);', 'NULL, p_items'),
      ('fn_update_quotation', 'p_items := fn_prepare_quotation_lines(p_items, p_user_id);', 'p_id, p_items'),
      ('fn_quotation_add_lines', 'v_items := fn_prepare_quotation_lines(p_items, p_user_id);', 'p_quotation_id, v_items'),
      ('fn_quotation_update_line',
       'v_item := fn_prepare_quotation_lines(jsonb_build_array(p_item), p_user_id) -> 0;',
       'p_quotation_id, jsonb_build_array(v_item)')) v(fn, prep, args)
  LOOP
    EXECUTE replace(pg_get_functiondef(r.fn::regproc), r.renew, '');
  END LOOP;
END;
$do$;
-- +goose StatementEnd

DROP FUNCTION public.fn_renew_entered_prices(bigint, jsonb);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_link_vendor_item(p_vendor_id bigint, p_item_id bigint, p_cost numeric, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_link BIGINT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor_id AND is_active) THEN
    RAISE EXCEPTION 'Vendor tidak ditemukan atau sudah nonaktif. Pilih vendor lain.'
      USING ERRCODE = 'P0014';
  END IF;
  INSERT INTO vendor_products (vendor_id, item_id, cost_price, last_quoted_at, created_by, updated_by)
  VALUES (p_vendor_id, p_item_id, COALESCE(p_cost, 0), NOW(), p_user_id, p_user_id)
  ON CONFLICT (vendor_id, item_id) DO UPDATE
     SET is_active  = TRUE,
         -- A link still at 0 takes its first real price.
         cost_price = CASE WHEN vendor_products.cost_price = 0
                           THEN EXCLUDED.cost_price
                           ELSE vendor_products.cost_price END,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()
  RETURNING id INTO v_link;
  RETURN v_link;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_suggest_selling_prices(p_item_id bigint, p_limit integer DEFAULT 5)
 RETURNS TABLE(quotation_no character varying, quotation_date timestamp with time zone, client_name character varying, qty numeric, cost_price numeric, selling_price numeric, profit_pct numeric)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT
    q.quotation_no,
    q.created_at,
    q.company_client_name,
    qi.qty,
    qi.cost_price,
    qi.selling_price,
    qi.profit_pct
  FROM quotation_items qi
  JOIN quotations q ON q.id = qi.quotation_id
  WHERE qi.offered_item_id    = p_item_id
    AND qi.is_available       = TRUE
    AND qi.selling_price      > 0
    AND q.status              IN ('sent','accepted')
  ORDER BY q.created_at DESC, q.id DESC, qi.line_number
  LIMIT p_limit;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
DROP FUNCTION public.fn_recommend_lines(bigint, bigint[]);
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION public.fn_recommend_lines(p_client_id bigint, p_item_ids bigint[])
 RETURNS TABLE(item_id bigint, vendor_product_id bigint, vendor_id bigint, vendor_name character varying, cost_price numeric, selling_price numeric)
 LANGUAGE sql
 STABLE
AS $function$
  -- Each pick is one row per item, so the cost stays linear in the deals.
  WITH deals AS (
    SELECT qi.id AS line_id, qi.offered_item_id AS item_id, q.company_client_id,
           qi.vendor_product_id, qi.selling_price, q.created_at
    FROM quotation_items qi
    JOIN quotations q ON q.id = qi.quotation_id
    WHERE qi.item_type = 'product'
      AND qi.offered_item_id = ANY(p_item_ids)
      AND q.status IN ('sent', 'accepted')
  ),
  own_price AS (
    SELECT DISTINCT ON (d.item_id) d.item_id, d.selling_price
    FROM deals d
    WHERE d.company_client_id = p_client_id AND d.selling_price > 0
    ORDER BY d.item_id, d.created_at DESC, d.line_id DESC
  ),
  any_price AS (
    SELECT DISTINCT ON (d.item_id) d.item_id, d.selling_price
    FROM deals d
    WHERE d.selling_price > 0
    ORDER BY d.item_id, d.created_at DESC, d.line_id DESC
  ),
  -- The client's vendor counts only while it still has a price.
  own_vendor AS (
    SELECT DISTINCT ON (d.item_id) d.item_id, ov.id
    FROM deals d
    JOIN vendor_products ov ON ov.id = d.vendor_product_id AND ov.is_active AND ov.cost_price > 0
    JOIN vendors ovv ON ovv.id = ov.vendor_id AND ovv.is_active
    WHERE d.company_client_id = p_client_id
    ORDER BY d.item_id, d.created_at DESC, d.line_id DESC
  ),
  -- A link saved before its price was known sits at 0; priced links win.
  cheapest AS (
    SELECT DISTINCT ON (cv.item_id) cv.item_id, cv.id
    FROM vendor_products cv
    JOIN vendors cvv ON cvv.id = cv.vendor_id AND cvv.is_active
    WHERE cv.item_id = ANY(p_item_ids) AND cv.is_active
    ORDER BY cv.item_id, (cv.cost_price > 0) DESC, cv.cost_price ASC, cv.id ASC
  )
  SELECT i.id, vp.id, v.id, v.name, vp.cost_price,
         COALESCE(op.selling_price, ap.selling_price)
  FROM items i
  LEFT JOIN own_price op ON op.item_id = i.id
  LEFT JOIN any_price ap ON ap.item_id = i.id
  LEFT JOIN own_vendor ow ON ow.item_id = i.id
  LEFT JOIN cheapest ch ON ch.item_id = i.id
  LEFT JOIN vendor_products vp ON vp.id = COALESCE(ow.id, ch.id)
  LEFT JOIN vendors v ON v.id = vp.vendor_id
  WHERE i.id = ANY(p_item_ids) AND i.is_active
  ORDER BY i.id;
$function$;
-- +goose StatementEnd
