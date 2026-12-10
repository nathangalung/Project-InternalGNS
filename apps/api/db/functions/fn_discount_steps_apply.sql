-- Canonical current body of fn_discount_steps_apply (deployed by migration 00134).
CREATE OR REPLACE FUNCTION public.fn_discount_steps_apply(p_steps jsonb, p_gross numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_step  JSONB;
  v_base  NUMERIC := p_gross;
  v_value NUMERIC;
  v_amt   NUMERIC;
  v_out   JSONB := '[]'::jsonb;
BEGIN
  IF p_steps IS NULL OR jsonb_typeof(p_steps) = 'null' THEN
    RETURN NULL;
  END IF;
  -- Each step cuts the rest.
  FOR v_step IN SELECT e FROM jsonb_array_elements(fn_discount_steps_norm(p_steps)) AS e LOOP
    v_value := (v_step->>'value')::numeric;
    v_amt := CASE WHEN v_step->>'kind' = 'pct' THEN ROUND(v_base * v_value / 100, 2) ELSE v_value END;
    v_base := v_base - v_amt;
    v_out := v_out || jsonb_build_object('kind', v_step->>'kind',
      'value', v_value::numeric(15,2)::text, 'amount', v_amt::numeric(15,2)::text);
  END LOOP;
  IF v_base < 0 THEN
    RAISE EXCEPTION 'Total diskon melebihi total harga produk. Kurangi diskon atau ubah baris produk.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  RETURN v_out;
END;
$function$
