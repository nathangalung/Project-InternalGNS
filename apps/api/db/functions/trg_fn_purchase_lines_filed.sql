-- Canonical current body of trg_fn_purchase_lines_filed (deployed by migration 00149).
CREATE OR REPLACE FUNCTION public.trg_fn_purchase_lines_filed()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_status TEXT;
BEGIN
  SELECT status INTO v_status FROM purchases WHERE id = OLD.purchase_id;
  -- Deleted nota takes lines.
  IF v_status IS NOT NULL AND v_status NOT IN ('ordered', 'shipped') AND (TG_OP = 'DELETE'
       OR (to_jsonb(NEW) - 'po_item_id' - 'po_qty' - 'line_total')
          IS DISTINCT FROM (to_jsonb(OLD) - 'po_item_id' - 'po_qty' - 'line_total')) THEN
    RAISE EXCEPTION 'Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$
