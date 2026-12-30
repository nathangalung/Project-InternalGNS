-- Canonical current body of fn_quotation_place_lines (deployed by migration 00150).
CREATE OR REPLACE FUNCTION public.fn_quotation_place_lines(p_quotation_id bigint, p_ids bigint[], p_position integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_rest BIGINT[];
BEGIN
  -- Product lines number 1 to n.
  SELECT COALESCE(array_agg(id ORDER BY line_number), '{}') INTO v_rest
  FROM quotation_items
  WHERE quotation_id = p_quotation_id AND item_type = 'product' AND id <> ALL (p_ids);
  UPDATE quotation_items qi SET line_number = o.n
  FROM (
    SELECT t.id, t.n
    FROM unnest(v_rest[1:p_position - 1] || p_ids || v_rest[p_position:]
                -- The shipping line stays last.
                || ARRAY(SELECT id FROM quotation_items
                         WHERE quotation_id = p_quotation_id AND item_type = 'shipping'))
         WITH ORDINALITY AS t(id, n)
  ) o
  WHERE qi.id = o.id AND qi.line_number <> o.n;
END;
$function$
