-- +goose Up
-- 00125 DROP UNUSED SEARCH FUNCTIONS
-- No query, function or code calls them.
DROP FUNCTION IF EXISTS public.fn_search_vendors(text, real, integer);
DROP FUNCTION IF EXISTS public.fn_search_items_by_vendor(bigint, integer);

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_search_vendors(p_q text, p_min_score real DEFAULT 0.3, p_limit integer DEFAULT 10)
 RETURNS TABLE(vendor_id bigint, vendor_name character varying, location character varying, contact_info jsonb, score real, match_tier text)
 LANGUAGE sql
 STABLE
AS $function$
  WITH normalized AS (
    SELECT
      UPPER(REGEXP_REPLACE(TRIM(p_q), '\s+', ' ', 'g')) AS nq,
      '%' || REPLACE(REPLACE(REPLACE(
        UPPER(REGEXP_REPLACE(TRIM(p_q), '\s+', ' ', 'g')),
        '\', '\\'), '%', '\%'), '_', '\_') || '%' AS pat
  ),
  candidates AS (
    SELECT
      v.id           AS vendor_id,
      v.name         AS vendor_name,
      v.location,
      v.contact_info,
      GREATEST(
        -- Name signals (highest)
        CASE WHEN v.name ILIKE n.pat THEN 0.95::REAL ELSE 0::REAL END,
        word_similarity(n.nq, v.name),
        -- Location signals (lower weight)
        CASE WHEN v.location ILIKE n.pat THEN 0.70::REAL ELSE 0::REAL END,
        (word_similarity(n.nq, COALESCE(v.location,'')) * 0.70)::REAL
      ) AS combined_score
    FROM vendors v, normalized n
    WHERE v.is_active = TRUE
      AND (
        v.name ILIKE n.pat
        OR n.nq <% v.name
        OR v.location ILIKE n.pat
      )
  )
  SELECT
    c.vendor_id, c.vendor_name, c.location, c.contact_info,
    c.combined_score AS score,
    CASE
      WHEN c.combined_score >= 0.90 THEN 'AUTO_MATCH'
      WHEN c.combined_score >= 0.60 THEN 'SUGGESTED'
      ELSE 'FUZZY'
    END::TEXT AS match_tier
  FROM candidates c
  WHERE c.combined_score >= p_min_score
  ORDER BY c.combined_score DESC, c.vendor_name ASC
  LIMIT p_limit;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_search_items_by_vendor(p_vendor_id bigint, p_limit integer DEFAULT 50)
 RETURNS TABLE(item_id bigint, item_name character varying, impa_code character varying, vendor_sku character varying, cost_price numeric, last_quoted_at timestamp with time zone)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT
    i.id, i.name, i.impa_code,
    vp.vendor_sku, vp.cost_price, vp.last_quoted_at
  FROM vendor_products vp
  JOIN items i ON i.id = vp.item_id AND i.is_active = TRUE
  WHERE vp.vendor_id = p_vendor_id
    AND vp.is_active = TRUE
  ORDER BY vp.last_quoted_at DESC NULLS LAST, i.name ASC
  LIMIT p_limit;
$function$;
-- +goose StatementEnd
