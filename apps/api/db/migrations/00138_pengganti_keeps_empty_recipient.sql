-- +goose Up
-- A Pengganti keeps an emptied recipient.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_default_recipient()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_contact BIGINT;
  v_company BOOLEAN;
BEGIN
  IF NEW.contact_id IS NOT NULL OR NEW.bill_to_company THEN
    RETURN NEW;
  END IF;

  -- A Pengganti keeps the replaced invoice's choice.
  IF NEW.replaces_invoice_id IS NOT NULL THEN
    SELECT r.contact_id, r.bill_to_company INTO v_contact, v_company
    FROM invoices r
    WHERE r.id = NEW.replaces_invoice_id
      AND r.company_client_id = NEW.company_client_id;
    -- An emptied choice stays empty.
    IF FOUND THEN
      NEW.contact_id := v_contact;
      NEW.bill_to_company := v_company;
      RETURN NEW;
    END IF;
  END IF;

  SELECT co.id INTO NEW.contact_id
  FROM quotations q
  LEFT JOIN purchase_orders po ON po.id = NEW.po_id
  JOIN company_contacts co
    ON co.id = CASE WHEN NEW.po_id IS NULL THEN q.contact_id ELSE po.contact_id END
   AND co.company_id = NEW.company_client_id
  WHERE q.id = NEW.quotation_id;

  IF NEW.contact_id IS NULL THEN
    NEW.bill_to_company := EXISTS (
      SELECT 1 FROM company_client
      WHERE id = NEW.company_client_id AND NULLIF(btrim(email), '') IS NOT NULL
    );
  END IF;
  RETURN NEW;
END;
$function$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_invoice_default_recipient()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_contact BIGINT;
  v_company BOOLEAN;
BEGIN
  IF NEW.contact_id IS NOT NULL OR NEW.bill_to_company THEN
    RETURN NEW;
  END IF;

  -- A Pengganti keeps the replaced invoice's choice.
  IF NEW.replaces_invoice_id IS NOT NULL THEN
    SELECT r.contact_id, r.bill_to_company INTO v_contact, v_company
    FROM invoices r
    WHERE r.id = NEW.replaces_invoice_id
      AND r.company_client_id = NEW.company_client_id;
    IF v_contact IS NOT NULL OR v_company THEN
      NEW.contact_id := v_contact;
      NEW.bill_to_company := v_company;
      RETURN NEW;
    END IF;
  END IF;

  SELECT co.id INTO NEW.contact_id
  FROM quotations q
  LEFT JOIN purchase_orders po ON po.id = NEW.po_id
  JOIN company_contacts co
    ON co.id = CASE WHEN NEW.po_id IS NULL THEN q.contact_id ELSE po.contact_id END
   AND co.company_id = NEW.company_client_id
  WHERE q.id = NEW.quotation_id;

  IF NEW.contact_id IS NULL THEN
    NEW.bill_to_company := EXISTS (
      SELECT 1 FROM company_client
      WHERE id = NEW.company_client_id AND NULLIF(btrim(email), '') IS NOT NULL
    );
  END IF;
  RETURN NEW;
END;
$function$;
-- +goose StatementEnd
