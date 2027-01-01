-- Canonical current body of fn_item_unit_sibling (deployed by migration 00155).
CREATE OR REPLACE FUNCTION public.fn_item_unit_sibling(p_item_id bigint, p_unit_id smallint)
 RETURNS bigint
 LANGUAGE sql
 STABLE
AS $function$
  -- Coded products never split.
  SELECT CASE
    WHEN NOT i.is_active OR i.impa_code IS NOT NULL OR fn_item_sold_in_unit(i.id, p_unit_id) THEN i.id
    ELSE (SELECT s.id FROM items s
          WHERE s.is_active AND s.default_unit_id = p_unit_id
            AND regexp_replace(LOWER(s.name), '\s', '', 'g') = regexp_replace(LOWER(i.name), '\s', '', 'g')
          ORDER BY s.id LIMIT 1)
  END
  FROM items i WHERE i.id = p_item_id;
$function$
