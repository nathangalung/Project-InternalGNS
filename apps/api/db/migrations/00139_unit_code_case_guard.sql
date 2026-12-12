-- +goose Up
-- A unit code differs beyond letter case.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.trg_fn_unit_code_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM unit_aliases WHERE alias = fn_unit_text(NEW.code)) THEN
    RAISE EXCEPTION 'Kode satuan % sudah dipakai sebagai alias satuan.', NEW.code
      USING ERRCODE = 'unique_violation';
  END IF;
  -- Same code is the key's job.
  IF EXISTS (
    SELECT 1 FROM units u
    WHERE fn_unit_text(u.code) = fn_unit_text(NEW.code)
      AND u.code <> NEW.code AND u.id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'Kode satuan % sudah dipakai satuan lain.', NEW.code
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$function$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.trg_fn_unit_code_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM unit_aliases WHERE alias = fn_unit_text(NEW.code)) THEN
    RAISE EXCEPTION 'Kode satuan % sudah dipakai sebagai alias satuan.', NEW.code
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$function$;
-- +goose StatementEnd
