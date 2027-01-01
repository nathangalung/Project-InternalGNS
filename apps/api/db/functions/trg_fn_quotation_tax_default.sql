-- Canonical current body of trg_fn_quotation_tax_default (deployed by migration 00130).
CREATE OR REPLACE FUNCTION public.trg_fn_quotation_tax_default()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_base NUMERIC(15,2);
BEGIN
  IF NEW.other_tax_base IS NULL OR NEW.ppn_amount IS NULL OR NEW.grand_total IS NULL THEN
    -- Untaxed shipping is total minus product_total.
    v_base := CASE
      WHEN NOT NEW.ppn_enabled THEN 0
      WHEN NEW.shipping_ppn THEN NEW.total - NEW.total_discount
      ELSE COALESCE(NEW.product_total, NEW.total) - NEW.total_discount
    END;
    NEW.other_tax_base := fn_line_dpp(v_base);
    NEW.ppn_amount     := fn_line_ppn(v_base);
    NEW.grand_total    := NEW.total - NEW.total_discount + NEW.ppn_amount;
  END IF;
  RETURN NEW;
END;
$function$
