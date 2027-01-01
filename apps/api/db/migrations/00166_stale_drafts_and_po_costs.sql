-- +goose Up
-- A lapsed claim ends here.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_require_part_free(p_quotation_id bigint, p_part text, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_holder TEXT;
BEGIN
  SELECT u.name INTO v_holder
  FROM quotation_edit_locks l
  JOIN users u ON u.id = l.user_id
  WHERE l.quotation_id = p_quotation_id AND l.part = p_part
    AND l.user_id <> p_user_id AND l.expires_at > NOW();
  IF FOUND THEN
    RAISE EXCEPTION 'Sedang diubah oleh %.', v_holder USING ERRCODE = 'P0015';
  END IF;
  -- This write outdates lapsed claims.
  DELETE FROM quotation_edit_locks
  WHERE quotation_id = p_quotation_id AND part = p_part AND user_id <> p_user_id;
END;
$function$;
-- +goose StatementEnd

-- Drafts read the catalog live.
-- +goose StatementBegin
CREATE FUNCTION public.trg_fn_items_bump_drafts()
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
$function$;
-- +goose StatementEnd
CREATE TRIGGER trg_items_bump_drafts AFTER UPDATE ON items FOR EACH ROW
  WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.impa_code IS DISTINCT FROM NEW.impa_code)
  EXECUTE FUNCTION trg_fn_items_bump_drafts();

-- Old costs per link and price.
-- Shipping charge is no sale.
-- +goose StatementBegin
DO $$
DECLARE
  v_edits TEXT[] := ARRAY[
    ['fn_update_po_items',
     'jsonb_object_agg(vendor_product_id::TEXT, cost_price)',
     'jsonb_object_agg(vendor_product_id || '':'' || cost_price, TRUE)'],
    ['fn_update_po_items',
     'AND (v_old_costs->>(v_link::TEXT))::NUMERIC IS DISTINCT FROM v_cost',
     'AND NOT v_old_costs ? (v_link || '':'' || v_cost::NUMERIC(15,2))'],
    ['fn_po_profit',
     'COALESCE(SUM(pi.subtotal), 0) AS sales',
     'COALESCE(SUM(pi.subtotal) FILTER (WHERE pi.item_type = ''product''), 0) AS sales']];
  v_edit TEXT[];
  v_def  TEXT;
BEGIN
  FOREACH v_edit SLICE 1 IN ARRAY v_edits LOOP
    v_def := pg_get_functiondef(v_edit[1]::regproc);
    IF position(v_edit[2] IN v_def) = 0 THEN
      RAISE EXCEPTION '% lacks: %', v_edit[1], v_edit[2];
    END IF;
    EXECUTE replace(v_def, v_edit[2], v_edit[3]);
  END LOOP;
END;
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $$
DECLARE
  v_edits TEXT[] := ARRAY[
    ['fn_update_po_items',
     'jsonb_object_agg(vendor_product_id || '':'' || cost_price, TRUE)',
     'jsonb_object_agg(vendor_product_id::TEXT, cost_price)'],
    ['fn_update_po_items',
     'AND NOT v_old_costs ? (v_link || '':'' || v_cost::NUMERIC(15,2))',
     'AND (v_old_costs->>(v_link::TEXT))::NUMERIC IS DISTINCT FROM v_cost'],
    ['fn_po_profit',
     'COALESCE(SUM(pi.subtotal) FILTER (WHERE pi.item_type = ''product''), 0) AS sales',
     'COALESCE(SUM(pi.subtotal), 0) AS sales']];
  v_edit TEXT[];
  v_def  TEXT;
BEGIN
  FOREACH v_edit SLICE 1 IN ARRAY v_edits LOOP
    v_def := pg_get_functiondef(v_edit[1]::regproc);
    IF position(v_edit[2] IN v_def) = 0 THEN
      RAISE EXCEPTION '% lacks: %', v_edit[1], v_edit[2];
    END IF;
    EXECUTE replace(v_def, v_edit[2], v_edit[3]);
  END LOOP;
END;
$$;
-- +goose StatementEnd

DROP TRIGGER trg_items_bump_drafts ON items;
DROP FUNCTION trg_fn_items_bump_drafts();

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_require_part_free(p_quotation_id bigint, p_part text, p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_holder TEXT;
BEGIN
  SELECT u.name INTO v_holder
  FROM quotation_edit_locks l
  JOIN users u ON u.id = l.user_id
  WHERE l.quotation_id = p_quotation_id AND l.part = p_part
    AND l.user_id <> p_user_id AND l.expires_at > NOW();
  IF FOUND THEN
    RAISE EXCEPTION 'Sedang diubah oleh %.', v_holder USING ERRCODE = 'P0015';
  END IF;
END;
$function$;
-- +goose StatementEnd
