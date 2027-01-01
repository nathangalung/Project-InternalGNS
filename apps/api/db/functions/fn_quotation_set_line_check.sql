-- Canonical current body of fn_quotation_set_line_check (deployed by migration 00137).
CREATE OR REPLACE FUNCTION public.fn_quotation_set_line_check(p_quotation_id bigint, p_line_id bigint, p_checked boolean, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  PERFORM fn_quotation_require_line(p_quotation_id, p_line_id);
  PERFORM fn_quotation_require_part_free(p_quotation_id, 'line:' || p_line_id, p_user_id);

  UPDATE quotation_items SET is_checked = p_checked, updated_by = p_user_id WHERE id = p_line_id;
  -- Bumps row_version for the owner.
  UPDATE quotations SET updated_by = p_user_id WHERE id = p_quotation_id;
  PERFORM fn_quotation_notify(p_quotation_id, 'line', 'line:' || p_line_id, p_user_id);
END;
$function$
