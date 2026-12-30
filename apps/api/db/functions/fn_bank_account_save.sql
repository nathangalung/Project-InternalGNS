-- Canonical current body of fn_bank_account_save (deployed by migration 00151).
CREATE OR REPLACE FUNCTION public.fn_bank_account_save(p_id bigint, p_if_match integer, p_name text, p_account_no text, p_opening_balance numeric, p_opening_date date, p_is_active boolean, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id      BIGINT;
  v_version INT;
BEGIN
  -- Name and last-active checks race otherwise.
  LOCK TABLE bank_accounts IN SHARE ROW EXCLUSIVE MODE;
  IF p_id IS NOT NULL THEN
    SELECT row_version INTO v_version FROM bank_accounts WHERE id = p_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Rekening tidak ditemukan. Muat ulang halaman.'
        USING ERRCODE = 'P0011';
    END IF;
    IF v_version <> p_if_match THEN
      RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
        USING ERRCODE = 'P0010';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM bank_accounts WHERE lower(name) = lower(BTRIM(p_name)) AND id IS DISTINCT FROM p_id) THEN
    RAISE EXCEPTION 'Nama rekening ini sudah dipakai.'
      USING ERRCODE = 'P0014', COLUMN = 'name';
  END IF;
  IF NOT p_is_active AND NOT EXISTS (SELECT 1 FROM bank_accounts WHERE is_active AND id IS DISTINCT FROM p_id) THEN
    RAISE EXCEPTION 'Minimal satu rekening harus tetap aktif.'
      USING ERRCODE = 'P0014', COLUMN = 'isActive';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO bank_accounts (name, account_no, opening_balance, opening_date, is_active, created_by, updated_by)
    VALUES (BTRIM(p_name), NULLIF(BTRIM(p_account_no), ''), p_opening_balance, p_opening_date, p_is_active, p_user_id, p_user_id)
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;
  UPDATE bank_accounts
  SET name = BTRIM(p_name), account_no = NULLIF(BTRIM(p_account_no), ''), opening_balance = p_opening_balance,
      opening_date = p_opening_date, is_active = p_is_active, updated_by = p_user_id
  WHERE id = p_id;
  RETURN p_id;
END;
$function$
