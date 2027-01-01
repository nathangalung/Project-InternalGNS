-- Canonical current body of trg_fn_item_request_impa.
CREATE OR REPLACE FUNCTION public.trg_fn_item_request_impa()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  s record;
BEGIN
  s := fn_impa_split(NEW.request_text, NEW.request_impa);
  NEW.request_text := s.name;
  NEW.request_impa := s.code;
  RETURN NEW;
END;
$function$
