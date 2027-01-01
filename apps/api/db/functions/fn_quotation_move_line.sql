-- Canonical current body of fn_quotation_move_line (deployed by migration 00150).
CREATE OR REPLACE FUNCTION public.fn_quotation_move_line(p_quotation_id bigint, p_line_id bigint, p_position integer, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_n INT;
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  PERFORM fn_quotation_require_line(p_quotation_id, p_line_id);
  SELECT COUNT(*) INTO v_n
  FROM quotation_items WHERE quotation_id = p_quotation_id AND item_type = 'product';
  IF p_position IS NULL OR p_position < 1 OR p_position > v_n THEN
    RAISE EXCEPTION 'Nomor harus antara 1 dan %.', v_n
      USING ERRCODE = 'P0014', COLUMN = 'position';
  END IF;
  PERFORM fn_quotation_place_lines(p_quotation_id, ARRAY[p_line_id], p_position);
  -- Leftover sen follow line order.
  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'lines', 'line:' || p_line_id, p_user_id);
END;
$function$
