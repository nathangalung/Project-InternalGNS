-- Canonical current body of trg_fn_po_items_impa (deployed by migration 00140).
CREATE OR REPLACE FUNCTION public.trg_fn_po_items_impa()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  s record;
BEGIN
  -- A PO line copies its quotation's offer.
  s := fn_impa_split(NEW.item_name, NEW.item_code, false);
  NEW.item_name := s.name;
  NEW.item_code := s.code;
  -- The client's request gives up its code.
  IF NEW.requested_name IS NOT NULL THEN
    s := fn_impa_split(NEW.requested_name, NEW.requested_impa);
    NEW.requested_name := s.name;
    NEW.requested_impa := s.code;
  END IF;
  RETURN NEW;
END;
$function$
