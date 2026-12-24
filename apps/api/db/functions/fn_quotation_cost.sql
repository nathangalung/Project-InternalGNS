-- Canonical current body of fn_quotation_cost (deployed by migration 00146).
CREATE OR REPLACE FUNCTION public.fn_quotation_cost(p_quotation_id bigint)
 RETURNS TABLE(cost numeric)
 LANGUAGE sql
 STABLE
AS $function$
  -- PO cost, else the plan.
  SELECT COALESCE(
    (SELECT SUM(pp.cost)
       FROM purchase_orders po
       CROSS JOIN LATERAL fn_po_profit(po.id) pp
      WHERE po.quotation_id = p_quotation_id),
    (SELECT COALESCE(SUM(qi.qty * qi.cost_price) FILTER (WHERE qi.cost_price IS NOT NULL), 0)
       FROM quotation_items qi
      WHERE qi.quotation_id = p_quotation_id));
$function$
