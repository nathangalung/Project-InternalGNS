-- Canonical current body of fn_cash_account (deployed by migration 00151).
CREATE OR REPLACE FUNCTION public.fn_cash_account(p_id bigint, p_kept bigint DEFAULT NULL::bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id BIGINT;
BEGIN
  -- None named, the oldest active one.
  SELECT id INTO v_id FROM bank_accounts
  WHERE CASE WHEN p_id IS NULL THEN is_active ELSE id = p_id AND (is_active OR id = p_kept) END
  ORDER BY id LIMIT 1
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rekening tidak ditemukan atau sudah nonaktif. Pilih rekening lain.'
      USING ERRCODE = 'P0014', COLUMN = 'accountId';
  END IF;
  RETURN v_id;
END;
$function$
