-- Canonical current body of fn_purchase_tax_returns (deployed by migration 00169).
CREATE OR REPLACE FUNCTION public.fn_purchase_tax_returns(p_purchase_id bigint DEFAULT NULL::bigint)
 RETURNS TABLE(purchase_id bigint, po_id bigint, returned_on date, refund numeric, suggested_ppn numeric, note_no text, note_date date, note_ppn numeric, note_base numeric)
 LANGUAGE sql
 STABLE
AS $function$
  -- A nota retur per cancelled PO.
  SELECT r.purchase_id, r.po_id, r.returned_on, r.refund,
         LEAST(ROUND(p.ppn_amount * r.goods / NULLIF(b.base, 0)),
               p.ppn_amount - COALESCE((SELECT SUM(o.ppn_amount) FROM purchase_return_notes o
                                        WHERE o.purchase_id = r.purchase_id AND o.po_id <> r.po_id), 0)),
         n.note_no, n.note_date, n.ppn_amount, ROUND(b.base * n.ppn_amount / NULLIF(p.ppn_amount, 0), 2)
  FROM (SELECT pl.purchase_id, pr.po_id, MIN(pr.created_at)::date AS returned_on, SUM(pr.refund_amount) AS refund,
               SUM(pl.line_total * pr.qty / pl.qty) AS goods
        FROM purchase_returns pr
        JOIN purchase_lines pl ON pl.id = pr.purchase_line_id
        WHERE p_purchase_id IS NULL OR pl.purchase_id = p_purchase_id
        GROUP BY pl.purchase_id, pr.po_id) r
  JOIN purchases p ON p.id = r.purchase_id AND p.status <> 'cancelled'
  CROSS JOIN LATERAL (SELECT p.shipping_cost + COALESCE(SUM(line_total), 0) AS base
                      FROM purchase_lines WHERE purchase_lines.purchase_id = p.id) b
  LEFT JOIN purchase_return_notes n ON n.purchase_id = r.purchase_id AND n.po_id = r.po_id;
$function$
