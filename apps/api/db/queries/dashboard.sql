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
-- PO cost first, else the quotation.
po_cost AS (
  SELECT po.quotation_id,
         COALESCE(SUM(poi.qty * poi.cost_price) FILTER (WHERE poi.cost_price IS NOT NULL), 0) AS cost
    FROM purchase_orders po
    JOIN purchase_order_items poi ON poi.po_id = po.id AND poi.item_type = 'product'
   GROUP BY po.quotation_id
),
q_cost AS (
  SELECT quotation_id,
         COALESCE(SUM(qty * cost_price) FILTER (WHERE cost_price IS NOT NULL), 0) AS cost
    FROM quotation_items
   GROUP BY quotation_id
),
-- Cost booked at first paid invoice.
first_paid AS (
  SELECT quotation_id, MIN(invoice_date) AS first_date
    FROM invoices
   WHERE status = 'paid'
   GROUP BY quotation_id
),
exp AS (
  SELECT COALESCE(SUM(COALESCE(pc.cost, qc.cost, 0)), 0) AS expenses
    FROM first_paid fp
    LEFT JOIN po_cost pc ON pc.quotation_id = fp.quotation_id
    LEFT JOIN q_cost  qc ON qc.quotation_id = fp.quotation_id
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
 GROUP BY status
UNION ALL
SELECT 'purchase_order', status, COUNT(*)::bigint
  FROM purchase_orders
 GROUP BY status
UNION ALL
SELECT 'invoice', fn_invoice_effective_status(status, due_date), COUNT(*)::bigint
  FROM invoices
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
-- Cost in first paid month, PO first.
WITH po_cost AS (
  SELECT po.quotation_id,
         COALESCE(SUM(poi.qty * poi.cost_price) FILTER (WHERE poi.cost_price IS NOT NULL), 0) AS cost
    FROM purchase_orders po
    JOIN purchase_order_items poi ON poi.po_id = po.id AND poi.item_type = 'product'
   GROUP BY po.quotation_id
),
q_cost AS (
  SELECT quotation_id,
         COALESCE(SUM(qty * cost_price) FILTER (WHERE cost_price IS NOT NULL), 0) AS cost
    FROM quotation_items
   GROUP BY quotation_id
),
first_paid AS (
  SELECT quotation_id, MIN(invoice_date) AS first_date
    FROM invoices
   WHERE status = 'paid'
   GROUP BY quotation_id
),
-- Product DPP, as the PO and invoice pages.
rev AS (
  SELECT to_char(date_trunc($3::text, i.invoice_date), CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
         SUM(i.dpp - COALESCE(sh.dpp, 0))                      AS revenue
    FROM invoices i
    LEFT JOIN LATERAL (
      SELECT SUM(ii.dpp) AS dpp FROM invoice_items ii
       WHERE ii.invoice_id = i.id AND ii.line_type = 'shipping'
    ) sh ON TRUE
   WHERE i.status = 'paid'
     AND i.invoice_date >= $1::date AND i.invoice_date < $2::date
   GROUP BY 1
),
expm AS (
  SELECT to_char(date_trunc($3::text, fp.first_date),
                 CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
         SUM(COALESCE(pc.cost, qc.cost, 0))                     AS expenses
    FROM first_paid fp
    LEFT JOIN po_cost pc ON pc.quotation_id = fp.quotation_id
    LEFT JOIN q_cost  qc ON qc.quotation_id = fp.quotation_id
   WHERE fp.first_date >= $1::date AND fp.first_date < $2::date
   GROUP BY 1
)
SELECT m.month,
       (COALESCE(rev.revenue, 0) - COALESCE(expm.expenses, 0))::text AS value
  FROM (SELECT month FROM rev UNION SELECT month FROM expm) m
  LEFT JOIN rev  ON rev.month  = m.month
  LEFT JOIN expm ON expm.month = m.month
 ORDER BY m.month;

-- name: dashboard.ts_expenses
-- Product cost in its first paid month.
WITH po_cost AS (
  SELECT po.quotation_id,
         COALESCE(SUM(poi.qty * poi.cost_price) FILTER (WHERE poi.cost_price IS NOT NULL), 0) AS cost
    FROM purchase_orders po
    JOIN purchase_order_items poi ON poi.po_id = po.id AND poi.item_type = 'product'
   GROUP BY po.quotation_id
),
q_cost AS (
  SELECT quotation_id,
         COALESCE(SUM(qty * cost_price) FILTER (WHERE cost_price IS NOT NULL), 0) AS cost
    FROM quotation_items
   GROUP BY quotation_id
),
first_paid AS (
  SELECT quotation_id, MIN(invoice_date) AS first_date
    FROM invoices
   WHERE status = 'paid'
   GROUP BY quotation_id
),
expm AS (
  SELECT to_char(date_trunc($3::text, fp.first_date),
                 CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
         SUM(COALESCE(pc.cost, qc.cost, 0))                     AS expenses
    FROM first_paid fp
    LEFT JOIN po_cost pc ON pc.quotation_id = fp.quotation_id
    LEFT JOIN q_cost  qc ON qc.quotation_id = fp.quotation_id
   WHERE fp.first_date >= $1::date AND fp.first_date < $2::date
   GROUP BY 1
)
SELECT month, expenses::text AS value
  FROM expm
 ORDER BY month;
