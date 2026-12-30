-- Canonical current body of fn_cash_values (deployed by migration 00151).
CREATE OR REPLACE FUNCTION public.fn_cash_values(p_entry cash_entries)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'entryDate', p_entry.entry_date::text, 'direction', p_entry.direction, 'category', p_entry.category,
    'amount', p_entry.amount::text, 'description', p_entry.description,
    'accountName', (SELECT name FROM bank_accounts WHERE id = p_entry.account_id),
    'pphAmount', NULLIF(p_entry.pph_amount, 0)::text, 'pphDocNo', p_entry.pph_doc_no));
$function$
