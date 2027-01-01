-- Canonical current body of fn_discount_steps_norm (deployed by migration 00134).
CREATE OR REPLACE FUNCTION public.fn_discount_steps_norm(p_steps jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_step  JSONB;
  v_i     INTEGER := 0;
  v_kind  TEXT;
  v_text  TEXT;
  v_value NUMERIC;
  v_out   JSONB := '[]'::jsonb;
BEGIN
  IF p_steps IS NULL OR jsonb_typeof(p_steps) = 'null' THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(p_steps) <> 'array' OR jsonb_array_length(p_steps) NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'Diskon berisi 1 sampai 10 langkah.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  FOR v_step IN SELECT e FROM jsonb_array_elements(p_steps) AS e LOOP
    v_kind := v_step->>'kind';
    v_text := btrim(v_step->>'value');
    -- At most 2 decimals, never negative.
    v_value := CASE WHEN v_text ~ '^[0-9]{1,13}(\.[0-9]{1,2})?$' THEN v_text::numeric END;
    IF v_kind = 'pct' AND NOT COALESCE(v_value > 0 AND v_value <= 100, FALSE) THEN
      RAISE EXCEPTION 'Diskon persen harus lebih dari 0 sampai 100 dengan paling banyak 2 desimal.'
        USING ERRCODE = 'P0014', COLUMN = format('discountSteps[%s].value', v_i);
    ELSIF v_kind = 'nominal' AND NOT COALESCE(v_value > 0, FALSE) THEN
      RAISE EXCEPTION 'Diskon nominal harus lebih dari 0 dengan paling banyak 2 desimal.'
        USING ERRCODE = 'P0014', COLUMN = format('discountSteps[%s].value', v_i);
    ELSIF v_kind IS DISTINCT FROM 'pct' AND v_kind IS DISTINCT FROM 'nominal' THEN
      RAISE EXCEPTION 'Jenis diskon harus persen atau nominal.'
        USING ERRCODE = 'P0014', COLUMN = format('discountSteps[%s].kind', v_i);
    END IF;
    v_out := v_out || jsonb_build_object('kind', v_kind, 'value', v_value);
    v_i := v_i + 1;
  END LOOP;
  RETURN v_out;
END;
$function$
