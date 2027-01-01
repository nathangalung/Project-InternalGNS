-- +goose Up
-- Nothing sends updateVendorPrice.
DROP TRIGGER trg_sync_vendor_cost ON quotation_items;
DROP TRIGGER trg_sync_vendor_cost_on_update ON quotation_items;
DROP FUNCTION trg_fn_sync_vendor_cost();

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.trg_fn_sync_vendor_cost()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.update_vendor_price = TRUE
     AND NEW.vendor_product_id IS NOT NULL
     AND NEW.cost_price IS NOT NULL THEN

    UPDATE vendor_products
    SET cost_price     = NEW.cost_price,
        last_quoted_at = NOW()
    WHERE id = NEW.vendor_product_id;

  END IF;
  RETURN NEW;
END;
$function$
;
-- +goose StatementEnd

CREATE TRIGGER trg_sync_vendor_cost
AFTER INSERT ON quotation_items
FOR EACH ROW EXECUTE FUNCTION trg_fn_sync_vendor_cost();

CREATE TRIGGER trg_sync_vendor_cost_on_update
AFTER UPDATE OF cost_price, vendor_product_id, update_vendor_price ON quotation_items
FOR EACH ROW
WHEN (NEW.update_vendor_price AND (OLD.cost_price IS DISTINCT FROM NEW.cost_price
  OR OLD.vendor_product_id IS DISTINCT FROM NEW.vendor_product_id OR NOT OLD.update_vendor_price))
EXECUTE FUNCTION trg_fn_sync_vendor_cost();
