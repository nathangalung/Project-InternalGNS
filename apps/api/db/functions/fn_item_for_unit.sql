-- Canonical current body of fn_item_for_unit (deployed by migration 00158).
CREATE OR REPLACE FUNCTION public.fn_item_for_unit(p_item_id bigint, p_unit_id smallint, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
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

  -- A single maker at a time.
  PERFORM pg_advisory_xact_lock(hashtext('fn_item_for_unit'));
  SELECT * INTO v_item FROM items WHERE id = p_item_id;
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
$function$
