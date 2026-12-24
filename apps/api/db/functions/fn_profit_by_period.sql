-- Canonical current body of fn_profit_by_period (deployed by migration 00146).
CREATE OR REPLACE FUNCTION public.fn_profit_by_period(p_from date, p_to date, p_interval text, p_with_delivered boolean)
 RETURNS TABLE(month text, value numeric)
 LANGUAGE sql
 STABLE
AS $function$
  -- Paid, or delivered PO invoices.
  WITH inv AS (
    SELECT i.id, i.quotation_id, i.invoice_date, i.dpp
    FROM invoices i
    WHERE i.status = 'paid'
       OR (p_with_delivered
           AND i.status IN ('draft', 'sent', 'overdue')
           AND EXISTS (SELECT 1 FROM purchase_orders dp
                        WHERE dp.id = i.po_id AND dp.status = 'DELIVERED'))
  ),
  fmt AS (
    SELECT CASE p_interval WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END AS f
  ),
  -- Cost books at first invoice.
  first_inv AS (
    SELECT inv.quotation_id, MIN(inv.invoice_date) AS first_date
    FROM inv
    GROUP BY inv.quotation_id
  ),
  -- Product DPP, like PO page.
  rev AS (
    SELECT to_char(date_trunc(p_interval, i.invoice_date), fmt.f) AS month,
           SUM(i.dpp - COALESCE(sh.dpp, 0)) AS revenue
    FROM inv i
    CROSS JOIN fmt
    LEFT JOIN LATERAL (
      SELECT SUM(ii.dpp) AS dpp FROM invoice_items ii
       WHERE ii.invoice_id = i.id AND ii.line_type = 'shipping'
    ) sh ON TRUE
    WHERE i.invoice_date >= p_from AND i.invoice_date < p_to
    GROUP BY 1
  ),
  expm AS (
    SELECT to_char(date_trunc(p_interval, fi.first_date), fmt.f) AS month,
           SUM(c.cost) AS expenses
    FROM first_inv fi
    CROSS JOIN fmt
    CROSS JOIN LATERAL fn_quotation_cost(fi.quotation_id) c
    WHERE fi.first_date >= p_from AND fi.first_date < p_to
    GROUP BY 1
  )
  SELECT m.month, COALESCE(rev.revenue, 0) - COALESCE(expm.expenses, 0)
  FROM (SELECT rev.month FROM rev UNION SELECT expm.month FROM expm) m
  LEFT JOIN rev  ON rev.month  = m.month
  LEFT JOIN expm ON expm.month = m.month
  ORDER BY m.month;
$function$
