-- name: items.list_base
SELECT id, name, impa_code, default_unit_id, description,
       is_active, created_at, updated_at, image_object_key, kind
FROM items
WHERE 1=1;

-- name: items.list_count_base
SELECT COUNT(*)
FROM items
WHERE 1=1;

-- name: items.get_by_id
SELECT id, name, impa_code, default_unit_id, description,
       is_active, created_at, updated_at, image_object_key, kind
FROM items
WHERE id = $1;

-- name: items.create
-- Retired unit refused as default (00122).
WITH unit_ok AS (SELECT fn_refuse_retired_unit($3::SMALLINT, NULL, 'defaultUnitId'))
INSERT INTO items (name, impa_code, default_unit_id, description, is_active, created_by, updated_by, kind)
SELECT $1, NULLIF(UPPER(BTRIM($2)), ''), $3::SMALLINT, $4, COALESCE($5::BOOLEAN, TRUE), $6::BIGINT, $6::BIGINT,
       COALESCE($7::TEXT, 'goods')
FROM unit_ok
RETURNING id, name, impa_code, default_unit_id, description,
          is_active, created_at, updated_at, image_object_key, kind;

-- name: items.update
-- Keeps a retired default, picks no other.
UPDATE items
   SET name             = $2,
       impa_code        = NULLIF(UPPER(BTRIM($3)), ''),
       default_unit_id  = $4,
       description      = $5,
       is_active        = $6,
       updated_by       = $7,
       kind             = COALESCE($8::TEXT, kind),
       updated_at       = NOW()
  FROM (SELECT fn_refuse_retired_unit(
          $4::SMALLINT, (SELECT default_unit_id FROM items WHERE id = $1), 'defaultUnitId')) unit_ok
 WHERE id = $1
RETURNING id, name, impa_code, default_unit_id, description,
          is_active, created_at, updated_at, image_object_key, kind;

-- name: items.impa_holder
-- Active code holder other than $2.
SELECT i.id, i.name, i.impa_code, i.default_unit_id
FROM items i
WHERE UPPER(i.impa_code) = UPPER(BTRIM($1::text)) AND i.is_active AND i.id <> $2::bigint
ORDER BY i.id
LIMIT 1;

-- name: items.name_twin
-- Same name and unit, no differing code.
SELECT EXISTS (
  SELECT 1
  FROM items i
  LEFT JOIN items me ON me.id = $4::bigint
  WHERE i.is_active AND i.id <> $4::bigint
    -- The name as stored.
    AND regexp_replace(LOWER(i.name), '\s', '', 'g')
      = regexp_replace(LOWER((fn_impa_split($1::text, $2::text, FALSE)).name), '\s', '', 'g')
    AND (i.default_unit_id = $3::smallint OR i.default_unit_id IS NULL OR $3::smallint IS NULL)
    AND (i.impa_code = BTRIM($2::text) OR i.impa_code IS NULL OR $2::text IS NULL)
    -- An unchanged twin still saves.
    AND NOT COALESCE(me.is_active
      AND regexp_replace(LOWER(me.name), '\s', '', 'g')
        = regexp_replace(LOWER((fn_impa_split($1::text, $2::text, FALSE)).name), '\s', '', 'g')
      AND me.default_unit_id IS NOT DISTINCT FROM $3::smallint, FALSE)
);

-- name: items.name_lock
-- Shared with fn_item_for_unit.
SELECT pg_advisory_xact_lock(hashtext('fn_item_for_unit'));

-- name: items.rename
-- Name only, documents past draft keep theirs.
UPDATE items i
   SET name = $2, updated_by = $3, updated_at = NOW()
 WHERE i.id = $1
RETURNING id, name, impa_code, default_unit_id, description,
          is_active, created_at, updated_at, image_object_key, kind;

-- name: items.images
-- The cover first, then upload order.
SELECT i.id, i.object_key, COALESCE(i.object_key = it.image_object_key, FALSE) AS is_cover
FROM item_images i
JOIN items it ON it.id = i.item_id
WHERE i.item_id = $1
ORDER BY is_cover DESC, i.id;

-- name: items.image_add
SELECT fn_item_image_add($1, $2, $3);

-- name: items.image_delete
SELECT fn_item_image_delete($1, $2, $3);

-- name: items.image_set_cover
SELECT fn_item_image_set_cover($1, $2, $3);

-- name: items.add_vendor
-- Active vendors only, unsent fields keep values.
WITH ins AS (
    INSERT INTO vendor_products
        (vendor_id, item_id, vendor_sku, cost_price, product_url, last_quoted_at, created_by, updated_by)
    SELECT $1::bigint, $2::bigint, NULLIF(BTRIM($3::varchar), ''), $4::numeric,
           NULLIF(BTRIM($5::text), ''), NOW(), $6::bigint, $6::bigint
    WHERE EXISTS (SELECT 1 FROM vendors WHERE id = $1::bigint AND is_active)
    ON CONFLICT (vendor_id, item_id) DO UPDATE
       SET vendor_sku     = CASE WHEN $7::boolean THEN EXCLUDED.vendor_sku
                                 ELSE vendor_products.vendor_sku END,
           cost_price     = CASE WHEN $9::boolean THEN EXCLUDED.cost_price
                                 ELSE vendor_products.cost_price END,
           product_url    = CASE WHEN $8::boolean THEN EXCLUDED.product_url
                                 ELSE vendor_products.product_url END,
           -- A sent price always renews.
           last_quoted_at = CASE WHEN $9::boolean
                                 THEN EXCLUDED.last_quoted_at
                                 ELSE vendor_products.last_quoted_at END,
           is_active      = TRUE,
           updated_by     = EXCLUDED.updated_by,
           updated_at     = NOW()
    RETURNING id, vendor_id, vendor_sku, cost_price, product_url, last_quoted_at
)
SELECT ins.id              AS vendor_product_id,
       ins.vendor_id,
       v.name              AS vendor_name,
       ins.vendor_sku,
       ins.cost_price::text,
       ins.product_url,
       ins.last_quoted_at::text,
       v.store_url         AS vendor_store_url,
       ins.cost_price > 0 AND NOT fn_price_is_fresh(ins.last_quoted_at::date) AS price_expired
FROM ins
JOIN vendors v ON v.id = ins.vendor_id;

-- name: items.search_catalog
-- Name layer, NULL $4 keeps all items.
SELECT * FROM fn_search_items($1, $2, $3, $4::boolean);

-- name: items.catalog_entries_by_ids
-- Backfills identity and image for merged hits.
SELECT id, is_active, name, impa_code, default_unit_id, image_object_key
FROM items
WHERE id = ANY($1);

-- name: items.match_history
-- Past offer for the same request text.
WITH req AS (
    SELECT b.ord, b.code,
           UPPER(BTRIM(REGEXP_REPLACE(b.req_text, '\s+', ' ', 'g'), ' .,:')) AS k
    FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS b(req_text, code, ord)
    WHERE BTRIM(b.req_text) <> ''
),
hist AS (
    SELECT UPPER(BTRIM(REGEXP_REPLACE(qi.requested_name, '\s+', ' ', 'g'), ' .,:')) AS k,
           qi.requested_impa, qi.offered_item_id AS item_id, i.impa_code AS item_impa, qi.vendor_product_id,
           qi.id, q.company_client_id, q.status, q.updated_at
    FROM quotation_items qi
    JOIN quotations q ON q.id = qi.quotation_id
    JOIN items i ON i.id = qi.offered_item_id AND i.is_active = TRUE
    WHERE qi.item_type = 'product'
      AND qi.is_available = TRUE
      AND qi.requested_name IS NOT NULL
      AND (q.status <> 'draft' OR qi.vendor_product_id IS NOT NULL)
)
SELECT DISTINCT ON (r.ord) r.ord AS idx, h.item_id
FROM req r
JOIN hist h ON h.k = r.k
 AND (r.code = '' OR h.requested_impa IS NULL OR h.requested_impa = r.code)
 -- Exact code holder beats a past offer.
 AND (r.code = '' OR h.item_impa = r.code
      OR (h.item_impa IS NULL AND NOT EXISTS (
          SELECT 1 FROM items x WHERE x.impa_code = r.code AND x.is_active = TRUE)))
ORDER BY r.ord,
         (h.company_client_id IS NOT DISTINCT FROM $3::bigint) DESC,
         (h.status = 'accepted') DESC,
         (h.status <> 'draft') DESC,
         (h.vendor_product_id IS NOT NULL) DESC,
         h.updated_at DESC, h.id DESC;

-- name: items.match_history_near
-- Near request text, this client only.
WITH req AS (
    SELECT b.ord, b.code, b.nums,
           UPPER(BTRIM(REGEXP_REPLACE(b.req_text, '\s+', ' ', 'g'), ' .,:')) AS k
    FROM unnest($1::text[], $2::text[], $4::text[]) WITH ORDINALITY AS b(req_text, code, nums, ord)
    WHERE BTRIM(b.req_text) <> ''
      -- The named product wins.
      AND (b.code <> '' OR UPPER(BTRIM(REGEXP_REPLACE(b.req_text, '\s+', ' ', 'g'))) NOT IN (
          SELECT UPPER(BTRIM(REGEXP_REPLACE(x.name, '\s+', ' ', 'g'))) FROM items x WHERE x.is_active = TRUE))
),
hist AS MATERIALIZED (
    SELECT UPPER(BTRIM(REGEXP_REPLACE(qi.requested_name, '\s+', ' ', 'g'), ' .,:')) AS k,
           COALESCE((SELECT string_agg(DISTINCT m[1], ' ' ORDER BY m[1])
                     FROM regexp_matches(qi.requested_name, '([0-9]{2,})', 'g') AS m), '') AS nums,
           qi.requested_impa, qi.offered_item_id AS item_id, i.impa_code AS item_impa, qi.vendor_product_id,
           qi.id, q.status, q.updated_at
    FROM quotation_items qi
    JOIN quotations q ON q.id = qi.quotation_id
    JOIN items i ON i.id = qi.offered_item_id AND i.is_active = TRUE
    WHERE q.company_client_id = $3::bigint
      AND qi.item_type = 'product'
      AND qi.is_available = TRUE
      AND qi.requested_name IS NOT NULL
      AND (q.status <> 'draft' OR qi.vendor_product_id IS NOT NULL)
)
SELECT r.ord AS idx, h.item_id, h.k AS text
FROM req r
JOIN hist h ON h.nums = r.nums
 AND (starts_with(h.k, r.k || ' ') OR starts_with(r.k, h.k || ' ') OR similarity(h.k, r.k) >= 0.85)
 AND (r.code = '' OR h.requested_impa IS NULL OR h.requested_impa = r.code)
 -- Exact code holder beats a past offer.
 AND (r.code = '' OR h.item_impa = r.code
      OR (h.item_impa IS NULL AND NOT EXISTS (
          SELECT 1 FROM items x WHERE x.impa_code = r.code AND x.is_active = TRUE)))
ORDER BY r.ord,
         (h.status = 'accepted') DESC,
         similarity(h.k, r.k) DESC,
         (h.status <> 'draft') DESC,
         (h.vendor_product_id IS NOT NULL) DESC,
         h.updated_at DESC, h.id DESC;

-- name: items.match_candidates
-- Name candidates for the Go number check.
SELECT b.ord AS idx, c.item_id, c.item_name, c.confidence, c.source,
       EXISTS (
           SELECT 1 FROM vendor_products vp
           JOIN vendors v ON v.id = vp.vendor_id AND v.is_active = TRUE
           WHERE vp.item_id = c.item_id AND vp.is_active = TRUE
       ) AS has_vendor
FROM unnest($1::text[], $2::text[], $3::text[]) WITH ORDINALITY AS b(req_text, nums, lead, ord)
CROSS JOIN LATERAL (
    SELECT m.item_id, m.item_name::text AS item_name, m.confidence, m.source
    FROM fn_match_request(b.req_text, 10) m
    UNION ALL
    (SELECT i.id, i.name::text,
            GREATEST(word_similarity(b.req_text, i.name), word_similarity(i.name, b.req_text))::real,
            'CATALOG_NUMBER'
     FROM items i
     WHERE b.lead <> ''
       AND i.is_active = TRUE
       AND i.name ILIKE '%' || b.lead || '%'
       AND NOT EXISTS (
           SELECT 1 FROM unnest(string_to_array(b.nums, ' ')) n
           WHERE i.name !~ ('(^|[^0-9])' || n || '([^0-9]|$)'))
     ORDER BY 3 DESC, 1
     LIMIT 10)
) c;

-- name: items.match_catalog
-- Active products for the token matcher.
SELECT i.id, i.name::text, EXISTS (
           SELECT 1 FROM vendor_products vp
           JOIN vendors v ON v.id = vp.vendor_id AND v.is_active = TRUE
           WHERE vp.item_id = i.id AND vp.is_active = TRUE
       ) AS has_vendor
FROM items i
WHERE i.is_active = TRUE;

-- name: items.split_rows
-- Splits each row as fn_impa_split stores it.
SELECT r.ord AS idx, COALESCE(s.name, '') AS name, COALESCE(s.code, '') AS code
FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS r(name, code, ord)
CROSS JOIN LATERAL fn_impa_split(r.name, r.code) s
ORDER BY r.ord;

-- name: items.list_vendors_for_item
SELECT
    vp.id              AS vendor_product_id,
    v.id               AS vendor_id,
    v.name             AS vendor_name,
    vp.vendor_sku,
    vp.cost_price::text,
    vp.product_url,
    vp.last_quoted_at::text,
    v.store_url        AS vendor_store_url,
    vp.cost_price > 0 AND NOT fn_price_is_fresh(vp.last_quoted_at::date) AS price_expired
FROM vendor_products vp
JOIN vendors v ON v.id = vp.vendor_id
WHERE vp.item_id = $1 AND v.is_active = TRUE
ORDER BY vp.cost_price ASC NULLS LAST;

-- name: items.find_by_impa_bulk
-- Exact active IMPA hit per import row.
SELECT b.ord AS idx, m.id AS item_id
FROM unnest($1::text[]) WITH ORDINALITY AS b(code, ord)
CROSS JOIN LATERAL (
    SELECT id FROM items
    WHERE UPPER(impa_code) = UPPER(BTRIM(b.code)) AND is_active = TRUE
    ORDER BY id
    LIMIT 1
) m;

-- name: items.vendor_active
SELECT is_active FROM vendors WHERE id = $1;

-- name: items.match_with_vendor_by_ids
-- Active items priced by cheapest active vendor.
SELECT
    i.id              AS item_id,
    i.name            AS item_name,
    i.impa_code,
    i.default_unit_id,
    u.code            AS default_unit_code,
    vp.id             AS vendor_product_id,
    v.id              AS vendor_id,
    v.name            AS vendor_name,
    vp.cost_price::text AS cost_price
FROM items i
LEFT JOIN units u ON u.id = i.default_unit_id
-- Filter vendors before LIMIT, not after.
LEFT JOIN LATERAL (
    SELECT vp_inner.id, vp_inner.vendor_id, vp_inner.cost_price
    FROM vendor_products vp_inner
    JOIN vendors v_inner ON v_inner.id = vp_inner.vendor_id AND v_inner.is_active = TRUE
    WHERE vp_inner.item_id = i.id AND vp_inner.is_active = TRUE
    ORDER BY vp_inner.cost_price ASC NULLS LAST, vp_inner.id ASC
    LIMIT 1
) vp ON TRUE
LEFT JOIN vendors v ON v.id = vp.vendor_id
WHERE i.id = ANY($1::bigint[]) AND i.is_active = TRUE;

-- name: items.price_history
SELECT
    quotation_no,
    quotation_date::text,
    client_name,
    qty::text,
    cost_price::text,
    selling_price::text,
    profit_pct::text
FROM fn_suggest_selling_prices($1, $2);

-- name: items.search_vendor_offers
-- VENDOR_OFFER layer: vendor SKU and name.
WITH q AS (
    SELECT
        lower(trim($1::text)) AS nq,
        '%' || replace(replace(replace(
            lower(trim($1::text)),
            '\', '\\'), '%', '\%'), '_', '\_') || '%' AS pat
), hits AS (
    SELECT
        vp.item_id,
        v.id   AS vendor_id,
        v.name AS vendor_name,
        vp.vendor_sku,
        GREATEST(
            CASE WHEN lower(vp.vendor_sku) = q.nq      THEN 1.00 ELSE 0 END,
            CASE WHEN lower(vp.vendor_sku) LIKE q.pat   THEN 0.92 ELSE 0 END,
            CASE WHEN lower(v.name) LIKE q.pat          THEN 0.70 ELSE 0 END,
            similarity(COALESCE(vp.vendor_sku,''), q.nq) * 0.85,
            word_similarity(q.nq, lower(v.name)) * 0.65
        ) AS score
    FROM vendor_products vp
    JOIN vendors v ON v.id = vp.vendor_id AND v.is_active = TRUE
    JOIN items i ON i.id = vp.item_id AND ($3::boolean IS NULL OR i.is_active = $3)
    CROSS JOIN q
    WHERE vp.is_active = TRUE
      AND (
        -- Bare column keeps the trigram index usable.
        lower(vp.vendor_sku) LIKE q.pat
        OR lower(v.name) LIKE q.pat
        OR similarity(COALESCE(vp.vendor_sku,''), q.nq) > 0.30
        OR word_similarity(q.nq, lower(v.name))         > 0.40
      )
)
SELECT DISTINCT ON (item_id)
    item_id,
    vendor_id,
    vendor_name,
    vendor_sku,
    score::real AS score
FROM hits
WHERE score >= 0.30
ORDER BY item_id, score DESC
LIMIT $2;

-- name: items.search_request_history
-- REQUEST_HISTORY layer: confirmed past request matches.
WITH q AS (
    SELECT
        lower(trim($1::text)) AS nq,
        '%' || replace(replace(replace(
            lower(trim($1::text)),
            '\', '\\'), '%', '\%'), '_', '\_') || '%' AS pat
)
SELECT
    irm.matched_item_id AS item_id,
    irm.request_text,
    irm.match_count,
    GREATEST(
        CASE WHEN lower(irm.request_text) = q.nq  THEN 1.00 ELSE 0 END,
        CASE WHEN irm.request_text ILIKE q.pat    THEN 0.88 ELSE 0 END,
        word_similarity(q.nq, irm.request_text)
    )::real AS score
FROM item_request_matches irm
JOIN items i ON i.id = irm.matched_item_id AND ($3::boolean IS NULL OR i.is_active = $3)
CROSS JOIN q
WHERE irm.matched_item_id IS NOT NULL
  AND (
    -- Bare column keeps the trigram index usable.
    irm.request_text ILIKE q.pat
    OR word_similarity(q.nq, irm.request_text) > 0.30
  )
ORDER BY score DESC, irm.match_count DESC
LIMIT $2;

-- name: items.recommend
-- Line defaults, rules in fn_recommend_lines.
-- Other units get no price.
WITH offers AS (
    SELECT DISTINCT a.item_id, a.unit_id,
           COALESCE(fn_item_unit_sibling(a.item_id, a.unit_id), a.item_id) AS offer_id
    FROM unnest($2::bigint[], $3::smallint[]) AS a(item_id, unit_id)
)
SELECT o.item_id, o.unit_id, o.offer_id AS offer_item_id,
       CASE WHEN f.fits OR i.impa_code IS NOT NULL THEN r.vendor_product_id END AS vendor_product_id,
       r.vendor_id, r.vendor_name,
       CASE WHEN f.fits THEN r.cost_price::text END AS cost_price,
       CASE WHEN f.fits THEN r.selling_price::text END AS selling_price,
       CASE WHEN f.fits THEN r.purchased_on::text END AS purchased_on,
       CASE WHEN f.fits THEN r.cost_expired_on::text END AS cost_expired_on,
       CASE WHEN f.fits THEN r.selling_expired_on::text END AS selling_expired_on,
       CASE WHEN NOT fn_item_sold_in_unit(o.item_id, o.unit_id) THEN u.code END AS product_unit_code,
       CASE WHEN f.fits THEN (
           SELECT ROUND((percentile_cont(0.5) WITHIN GROUP (ORDER BY vp.cost_price))::numeric, 2)::text
           FROM vendor_products vp
           WHERE vp.item_id = o.offer_id AND vp.is_active AND vp.cost_price > 0
             AND vp.id IS DISTINCT FROM r.vendor_product_id) END AS usual_cost,
       i.kind, s.stock
FROM offers o
JOIN fn_recommend_lines($1, ARRAY(SELECT DISTINCT offer_id FROM offers)) r ON r.item_id = o.offer_id
JOIN items i ON i.id = o.offer_id
JOIN items a ON a.id = o.item_id
LEFT JOIN units u ON u.id = a.default_unit_id
CROSS JOIN LATERAL (SELECT fn_item_sold_in_unit(o.offer_id, o.unit_id) AS fits) f
LEFT JOIN LATERAL (
    -- Held balances, each unit.
    SELECT jsonb_agg(jsonb_build_object(
               'unitId', b.unit_id, 'unitCode', su.code,
               'qty', b.qty::text, 'avgCost', b.avg_cost::text)
             ORDER BY b.unit_id) AS stock
    FROM v_stock_balances b
    JOIN units su ON su.id = b.unit_id
    WHERE b.item_id = o.offer_id AND b.qty > 0
) s ON TRUE
ORDER BY o.item_id, o.unit_id;

-- name: items.stock_by_ids
-- Held qty per item, unit.
SELECT b.item_id, b.unit_id, u.code AS unit_code, b.qty::text AS qty
FROM v_stock_balances b
JOIN units u ON u.id = b.unit_id
WHERE b.item_id = ANY($1) AND b.qty > 0
ORDER BY b.item_id, b.unit_id;

-- name: items.recent_quotations
-- Newest offered lines past draft, not cancelled.
SELECT qi.id AS line_id, q.id AS quotation_id, q.quotation_no, q.created_at AS quotation_date, q.status,
       q.company_client_id AS client_id, q.company_client_name AS client_name, q.contact_name,
       v.id AS vendor_id, v.name AS vendor_name,
       qi.qty::text AS qty, qi.cost_price::text AS cost_price, qi.selling_price::text AS selling_price
FROM quotation_items qi
JOIN quotations q ON q.id = qi.quotation_id
LEFT JOIN vendor_products vp ON vp.id = qi.vendor_product_id
LEFT JOIN vendors v ON v.id = vp.vendor_id
WHERE qi.offered_item_id = $1
  AND qi.item_type = 'product'
  AND qi.is_available
  AND q.status NOT IN ('draft', 'cancelled')
ORDER BY q.created_at DESC, q.id DESC, qi.line_number
LIMIT $2;
