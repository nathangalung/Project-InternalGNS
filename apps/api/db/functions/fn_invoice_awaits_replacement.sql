-- Canonical current body of fn_invoice_awaits_replacement (deployed by migration 00128).
CREATE OR REPLACE FUNCTION public.fn_invoice_awaits_replacement(p_invoice_id bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  -- Newest cancelled invoice of a delivered PO without a live invoice.
  SELECT EXISTS (
    SELECT 1
    FROM invoices i
    JOIN purchase_orders po ON po.id = i.po_id
    WHERE i.id = p_invoice_id
      AND i.status = 'cancelled'
      AND po.status = 'DELIVERED'
      AND NOT EXISTS (SELECT 1 FROM invoices rb WHERE rb.replaces_invoice_id = i.id)
      AND NOT EXISTS (
        SELECT 1 FROM invoices live
        WHERE live.po_id = i.po_id AND live.status <> 'cancelled'
      )
  )
$function$
