-- Canonical current body of trg_fn_items_bump_drafts (deployed by migration 00166).
CREATE OR REPLACE FUNCTION public.trg_fn_items_bump_drafts()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id BIGINT;
BEGIN
  -- Id order prevents rename deadlocks.
  FOR v_id IN
    SELECT q.id FROM quotations q
    WHERE q.status = 'draft'
      AND EXISTS (SELECT 1 FROM quotation_items qi
                  WHERE qi.quotation_id = q.id AND qi.offered_item_id = NEW.id)
    ORDER BY q.id
    FOR NO KEY UPDATE
  LOOP
    UPDATE quotations SET updated_by = COALESCE(NEW.updated_by, updated_by) WHERE id = v_id;
    PERFORM fn_quotation_notify(v_id, 'lines', NULL, NEW.updated_by);
  END LOOP;
  RETURN NULL;
END;
$function$
