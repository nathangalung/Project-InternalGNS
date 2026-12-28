-- name: dashboard.summary
-- Revenue is DPP, profit leaves shipping out.
WITH paid_inv AS (
  SELECT COALESCE(SUM(i.dpp), 0)                         AS revenue,
         COALESCE(SUM(i.dpp - COALESCE(sh.dpp, 0)), 0)   AS product_revenue,
         COALESCE(SUM(i.ppn_amount), 0)                  AS ppn,
         COUNT(*)                                        AS paid_count
    FROM invoices i
    LEFT JOIN LATERAL (
      SELECT SUM(ii.dpp) AS dpp FROM invoice_items ii
       WHERE ii.invoice_id = i.id AND ii.line_type = 'shipping'
    ) sh ON TRUE
   WHERE i.status = 'paid'
     AND ($1::date IS NULL OR i.invoice_date >= $1::date)
     AND ($2::date IS NULL OR i.invoice_date <  $2::date)
),
-- Shares fn_invoice_effective_status with the invoice page.
inv AS (
  SELECT COUNT(*)                                                         AS total_count,
         COUNT(*) FILTER (WHERE eff IN ('draft', 'sent')
                            AND due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 7) AS due_soon,
         COUNT(*) FILTER (WHERE eff = 'overdue')                          AS overdue
    FROM (SELECT fn_invoice_effective_status(status, due_date) AS eff, due_date
            FROM invoices
           WHERE status <> 'cancelled'
             AND ($1::date IS NULL OR invoice_date >= $1::date)
             AND ($2::date IS NULL OR invoice_date <  $2::date)) i
),
qstat AS (
  SELECT COUNT(*)                                                          AS total_count,
         COUNT(*) FILTER (WHERE status = 'rejected')                       AS rejected_count
    FROM quotations
   WHERE ($1::date IS NULL OR created_at >= $1::date)
     AND ($2::date IS NULL OR created_at <  $2::date)
),
-- Cancelled POs are inactive.
po AS (
  SELECT COUNT(*) FILTER (WHERE status <> 'CANCELLED') AS total_count
    FROM purchase_orders
   WHERE ($1::date IS NULL OR po_date >= $1::date)
     AND ($2::date IS NULL OR po_date <  $2::date)
),
-- Cost booked at first paid invoice.
first_paid AS (
  SELECT quotation_id, MIN(invoice_date) AS first_date
    FROM invoices
   WHERE status = 'paid'
   GROUP BY quotation_id
),
exp AS (
  -- PO cost, else the plan.
  SELECT COALESCE(SUM(c.cost), 0) AS expenses
    FROM first_paid fp
    CROSS JOIN LATERAL fn_quotation_cost(fp.quotation_id) c
   WHERE ($1::date IS NULL OR fp.first_date >= $1::date)
     AND ($2::date IS NULL OR fp.first_date <  $2::date)
),
-- Queue state, never cut by period.
awaiting AS (
  SELECT COUNT(*) AS n
    FROM invoices
   WHERE status = 'cancelled' AND fn_invoice_awaits_replacement(id)
)
SELECT paid_inv.revenue                  AS total_revenue,
       exp.expenses                      AS total_expenses,
       (paid_inv.product_revenue - exp.expenses) AS total_profit,
       paid_inv.ppn                      AS total_ppn,
       qstat.total_count                 AS total_quotations,
       qstat.rejected_count              AS total_quotations_rejected,
       po.total_count                    AS total_po,
       inv.total_count                   AS total_invoices,
       paid_inv.paid_count               AS total_invoices_paid,
       inv.due_soon                      AS invoices_due_soon,
       inv.overdue                       AS invoices_overdue,
       awaiting.n                        AS invoices_awaiting_replacement
  FROM paid_inv, inv, qstat, po, exp, awaiting;

-- name: dashboard.status_counts
-- Invoices count by effective status.
SELECT 'quotation' AS entity, status, COUNT(*)::bigint AS count
  FROM quotations
 WHERE ($1::date IS NULL OR created_at >= $1::date)
   AND ($2::date IS NULL OR created_at <  $2::date)
 GROUP BY status
UNION ALL
SELECT 'purchase_order', status, COUNT(*)::bigint
  FROM purchase_orders
 WHERE ($1::date IS NULL OR po_date >= $1::date)
   AND ($2::date IS NULL OR po_date <  $2::date)
 GROUP BY status
UNION ALL
SELECT 'invoice', fn_invoice_effective_status(status, due_date), COUNT(*)::bigint
  FROM invoices
 WHERE ($1::date IS NULL OR invoice_date >= $1::date)
   AND ($2::date IS NULL OR invoice_date <  $2::date)
 GROUP BY 2;

-- name: dashboard.ts_quotation
SELECT to_char(date_trunc($3::text, created_at),
               CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
       COUNT(*)::text                                       AS value
  FROM quotations
 WHERE created_at >= $1::date AND created_at < $2::date
 GROUP BY 1
 ORDER BY 1;

-- name: dashboard.ts_invoice
-- Cancelled invoices are void, Pengganti counts.
SELECT to_char(date_trunc($3::text, invoice_date), CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
       COUNT(*)::text                                         AS value
  FROM invoices
 WHERE status <> 'cancelled'
   AND invoice_date >= $1::date AND invoice_date < $2::date
 GROUP BY 1
 ORDER BY 1;

-- name: dashboard.ts_revenue
-- DPP base: PPN is not revenue.
SELECT to_char(date_trunc($3::text, invoice_date), CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
       COALESCE(SUM(dpp), 0)::text                            AS value
  FROM invoices
 WHERE status = 'paid'
   AND invoice_date >= $1::date AND invoice_date < $2::date
 GROUP BY 1
 ORDER BY 1;

-- name: dashboard.ts_ppn
SELECT to_char(date_trunc($3::text, invoice_date), CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
       COALESCE(SUM(ppn_amount), 0)::text                     AS value
  FROM invoices
 WHERE status = 'paid'
   AND invoice_date >= $1::date AND invoice_date < $2::date
 GROUP BY 1
 ORDER BY 1;

-- name: dashboard.ts_profit
-- Paid basis, rules in fn_profit_by_period.
SELECT month, value::text AS value
  FROM fn_profit_by_period($1::date, $2::date, $3::text, FALSE);

-- name: dashboard.ts_profit_delivered
-- Paid plus delivered PO invoices.
SELECT month, value::text AS value
  FROM fn_profit_by_period($1::date, $2::date, $3::text, TRUE);

-- name: dashboard.ts_expenses
-- Product cost in its first paid month.
WITH first_paid AS (
  SELECT quotation_id, MIN(invoice_date) AS first_date
    FROM invoices
   WHERE status = 'paid'
   GROUP BY quotation_id
),
expm AS (
  SELECT to_char(date_trunc($3::text, fp.first_date),
                 CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
         SUM(c.cost)                                           AS expenses
    FROM first_paid fp
    CROSS JOIN LATERAL fn_quotation_cost(fp.quotation_id) c
   WHERE fp.first_date >= $1::date AND fp.first_date < $2::date
   GROUP BY 1
)
SELECT month, expenses::text AS value
  FROM expm
 ORDER BY month;
