-- Canonical current body of fn_quotation_spread_discount (deployed by migration 00134).
CREATE OR REPLACE FUNCTION public.fn_quotation_spread_discount(p_quotation_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_total NUMERIC(15,2);
  v_ids   BIGINT[];
  v_gross NUMERIC[];
BEGIN
  SELECT (SELECT SUM((s->>'amount')::numeric) FROM jsonb_array_elements(fn_quotation_discount_steps(p_quotation_id)) AS s)
  INTO v_total;
  IF v_total IS NULL THEN
    UPDATE quotation_items SET discount_share = NULL
    WHERE quotation_id = p_quotation_id AND discount_share IS NOT NULL;
    RETURN;
  END IF;
  -- Unoffered lines take none.
  SELECT COALESCE(array_agg(id ORDER BY line_number, id), '{}'),
         COALESCE(array_agg(CASE WHEN is_available THEN ROUND(qty * selling_price, 2) ELSE 0 END
                            ORDER BY line_number, id), '{}')
  INTO v_ids, v_gross
  FROM quotation_items
  WHERE quotation_id = p_quotation_id AND item_type = 'product';
  UPDATE quotation_items qi SET discount_share = s.share
  FROM unnest(v_ids, fn_discount_shares(v_total, v_gross)) AS s(id, share)
  WHERE qi.id = s.id AND qi.discount_share IS DISTINCT FROM s.share;
END;
$function$
