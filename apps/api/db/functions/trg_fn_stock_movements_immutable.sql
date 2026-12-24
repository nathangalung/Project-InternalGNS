-- Canonical current body of trg_fn_stock_movements_immutable (deployed by migration 00143).
CREATE OR REPLACE FUNCTION public.trg_fn_stock_movements_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  -- Only Ubah PO relinks.
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - 'po_item_id') IS DISTINCT FROM (to_jsonb(OLD) - 'po_item_id') THEN
    RAISE EXCEPTION 'Riwayat stok tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;
  RETURN NEW;
END;
$function$
