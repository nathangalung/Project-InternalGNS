-- Canonical current body of fn_purchase_ppn_check (deployed by migration 00152).
CREATE OR REPLACE FUNCTION public.fn_purchase_ppn_check(p_purchase_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_ppn NUMERIC;
  v_max NUMERIC;
BEGIN
  -- A whole rupiah above 12% is a typo.
  SELECT p.ppn_amount, CEIL((p.shipping_cost + COALESCE((SELECT SUM(line_total) FROM purchase_lines
                             WHERE purchase_id = p.id), 0)) * 0.12)
    INTO v_ppn, v_max
  FROM purchases p WHERE p.id = p_purchase_id;
  IF v_ppn > v_max THEN
    RAISE EXCEPTION 'PPN paling banyak 12%% dari nilai pembelian, yaitu %. Cek lagi angkanya.', fn_rupiah_text(v_max)
      USING ERRCODE = 'P0014', COLUMN = 'ppnAmount';
  END IF;
END;
$function$
