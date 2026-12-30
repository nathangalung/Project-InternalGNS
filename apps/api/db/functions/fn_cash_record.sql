-- Canonical current body of fn_cash_record (deployed by migration 00151).
CREATE OR REPLACE FUNCTION public.fn_cash_record(p_account_id bigint, p_date date, p_direction text, p_category text, p_amount numeric, p_description text, p_invoice_id bigint, p_purchase_id bigint, p_pph numeric, p_pph_doc text, p_proof_key text, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_row cash_entries;
BEGIN
  INSERT INTO cash_entries (account_id, entry_date, direction, category, amount, description,
                            invoice_id, purchase_id, pph_amount, pph_doc_no, proof_key, created_by, updated_by)
  VALUES (fn_cash_account(p_account_id), p_date, p_direction, p_category, p_amount, p_description,
          p_invoice_id, p_purchase_id, COALESCE(p_pph, 0), NULLIF(BTRIM(p_pph_doc), ''), p_proof_key, p_user_id, p_user_id)
  RETURNING * INTO v_row;
  INSERT INTO cash_entry_history (entry_id, action, after, changed_by)
  VALUES (v_row.id, 'create', fn_cash_values(v_row), p_user_id);
  RETURN v_row.id;
END;
$function$
