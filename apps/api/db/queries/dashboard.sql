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
sales AS (
  SELECT COALESCE(SUM(v.sales_value), 0) AS sales, COALESCE(SUM(v.estimated_profit), 0) AS profit
    FROM v_po_profit v
    JOIN purchase_orders po ON po.id = v.po_id
   WHERE ($1::date IS NULL OR po.po_date >= $1::date)
     AND ($2::date IS NULL OR po.po_date <  $2::date)
),
exp AS (
  -- PO cost, else the plan.
  SELECT COALESCE(SUM(c.cost), 0) AS expenses
    FROM first_paid fp
    CROSS JOIN LATERAL fn_quotation_cost(fp.quotation_id) c
   WHERE ($1::date IS NULL OR fp.first_date >= $1::date)
     AND ($2::date IS NULL OR fp.first_date <  $2::date)
)
SELECT paid_inv.revenue                  AS total_revenue,
       exp.expenses                      AS total_expenses,
       (paid_inv.product_revenue - exp.expenses) AS total_profit,
       paid_inv.ppn                      AS total_ppn,
       qstat.total_count                 AS total_quotations,
       qstat.rejected_count              AS total_quotations_rejected,
       po.total_count                    AS total_po,
       sales.sales                       AS total_sales,
       sales.profit                      AS total_sales_profit,
       inv.total_count                   AS total_invoices,
       paid_inv.paid_count               AS total_invoices_paid,
       inv.due_soon                      AS invoices_due_soon,
       inv.overdue                       AS invoices_overdue
  FROM paid_inv, inv, qstat, po, sales, exp;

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

-- name: dashboard.timeseries_quotation
SELECT to_char(date_trunc($3::text, created_at),
               CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
       COUNT(*)::text                                       AS value
  FROM quotations
 WHERE created_at >= $1::date AND created_at < $2::date
 GROUP BY 1
 ORDER BY 1;

-- name: dashboard.timeseries_invoice
-- Cancelled invoices are void, Pengganti counts.
SELECT to_char(date_trunc($3::text, invoice_date), CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
       COUNT(*)::text                                         AS value
  FROM invoices
 WHERE status <> 'cancelled'
   AND invoice_date >= $1::date AND invoice_date < $2::date
 GROUP BY 1
 ORDER BY 1;

-- name: dashboard.timeseries_revenue
-- DPP base: PPN is not revenue.
SELECT to_char(date_trunc($3::text, invoice_date), CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
       COALESCE(SUM(dpp), 0)::text                            AS value
  FROM invoices
 WHERE status = 'paid'
   AND invoice_date >= $1::date AND invoice_date < $2::date
 GROUP BY 1
 ORDER BY 1;

-- name: dashboard.timeseries_ppn
SELECT to_char(date_trunc($3::text, invoice_date), CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
       COALESCE(SUM(ppn_amount), 0)::text                     AS value
  FROM invoices
 WHERE status = 'paid'
   AND invoice_date >= $1::date AND invoice_date < $2::date
 GROUP BY 1
 ORDER BY 1;

-- name: dashboard.timeseries_profit
-- Paid basis, rules in fn_profit_by_period.
SELECT month, value::text AS value
  FROM fn_profit_by_period($1::date, $2::date, $3::text, FALSE);

-- name: dashboard.timeseries_profit_delivered
-- Paid plus delivered PO invoices.
SELECT month, value::text AS value
  FROM fn_profit_by_period($1::date, $2::date, $3::text, TRUE);

-- name: dashboard.timeseries_expenses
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

-- Each task equals its list.
-- name: dashboard.task_receivables_late
SELECT COUNT(*), COALESCE(SUM(due), 0)::text FROM v_receivables WHERE days_late > 0;

-- name: dashboard.task_payables_late
SELECT COUNT(*), COALESCE(SUM(due), 0)::text FROM v_payables WHERE days_late > 0;

-- name: dashboard.task_quotations_unanswered
-- Most clients answer within a week.
SELECT COUNT(*), COALESCE(SUM(subtotal), 0)::text
  FROM quotations
 WHERE status = 'sent'
   AND created_at >= CURRENT_DATE - 90 AND created_at < CURRENT_DATE - 6;

-- name: dashboard.task_invoices_due_soon
SELECT COUNT(*), NULL::text
  FROM invoices
 WHERE fn_invoice_effective_status(status, due_date) IN ('draft', 'sent')
   AND due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 7;

-- name: dashboard.task_invoices_awaiting_replacement
SELECT COUNT(*), NULL::text
  FROM invoices
 WHERE status = 'cancelled' AND fn_invoice_awaits_replacement(id);

-- name: dashboard.task_purchases_late
SELECT COUNT(*), NULL::text
  FROM purchases
 WHERE fn_purchase_effective_status(status, expected_date) = 'late';

-- name: dashboard.task_lines_to_order
SELECT COUNT(*), NULL::text
  FROM purchase_orders po
 CROSS JOIN LATERAL fn_po_line_coverage(po.id) c
 WHERE po.status IN ('PENDING', 'UPLOADED', 'ON_PROGRESS') AND po.purchase_tracked
   AND c.billed AND c.open_qty > c.ordered_qty;

-- name: dashboard.task_purchases_without_receipt
SELECT COUNT(*), NULL::text
  FROM purchases
 WHERE status <> 'cancelled' AND receipt_object_key IS NULL;

-- name: dashboard.timeseries_sales
-- PO sales as Laporan Laba counts.
SELECT to_char(date_trunc($3::text, po.po_date), CASE $3::text WHEN 'day' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END) AS month,
       SUM(v.sales_value)::text                               AS value
  FROM v_po_profit v
  JOIN purchase_orders po ON po.id = v.po_id
 WHERE po.po_date >= $1::date AND po.po_date < $2::date
 GROUP BY 1
 ORDER BY 1;

-- name: dashboard.rankings
-- Billed PO lines, as Laporan Laba.
WITH sold AS (
  SELECT po.id AS po_id, pi.subtotal, COALESCE(pi.total_cost, 0) AS cost,
         ($1::date IS NULL OR po.po_date >= $1::date) AND ($2::date IS NULL OR po.po_date < $2::date) AS is_current,
         CASE $3::text WHEN 'client' THEN po.company_client_id
                       WHEN 'vendor' THEN vp.vendor_id
                       ELSE pi.offered_item_id END AS key
    FROM purchase_orders po
   CROSS JOIN LATERAL fn_po_billed_lines(po.id) b
    JOIN purchase_order_items pi ON pi.id = b.line_id AND pi.item_type = 'product'
    LEFT JOIN vendor_products vp ON vp.id = pi.vendor_product_id
   WHERE po.status <> 'CANCELLED'
     AND (($1::date IS NULL OR po.po_date >= $1::date) AND ($2::date IS NULL OR po.po_date < $2::date)
          OR (po.po_date >= $5::date AND po.po_date < $6::date))
     AND ($3::text IN ('client', 'vendor')
          OR b.goods_or_service = CASE $3::text WHEN 'goods' THEN 'B' ELSE 'J' END)
),
-- Quotations the client received.
offered AS (
  SELECT q.id AS quotation_id,
         ($1::date IS NULL OR q.created_at >= $1::date) AND ($2::date IS NULL OR q.created_at < $2::date) AS is_current,
         CASE $3::text WHEN 'client' THEN q.company_client_id
                       WHEN 'vendor' THEN vp.vendor_id
                       ELSE qi.offered_item_id END AS key
    FROM quotations q
    JOIN quotation_items qi ON qi.quotation_id = q.id AND qi.item_type = 'product' AND qi.is_available
    LEFT JOIN items it ON it.id = qi.offered_item_id
    LEFT JOIN vendor_products vp ON vp.id = qi.vendor_product_id
   WHERE q.status IN ('sent', 'accepted', 'rejected')
     AND (($1::date IS NULL OR q.created_at >= $1::date) AND ($2::date IS NULL OR q.created_at < $2::date)
          OR (q.created_at >= $5::date AND q.created_at < $6::date))
     AND ($3::text IN ('client', 'vendor')
          OR (COALESCE(it.kind, 'goods') = 'goods') = ($3::text = 'goods'))
),
figures AS (
  SELECT COALESCE(s.key, o.key) AS id, COALESCE(s.is_current, o.is_current) AS is_current,
         COALESCE(s.value, 0) AS value, COALESCE(s.profit, 0) AS profit,
         COALESCE(s.po_count, 0) AS po_count, COALESCE(o.quotation_count, 0) AS quotation_count
    FROM (SELECT key, is_current, COUNT(DISTINCT po_id) AS po_count, SUM(subtotal - cost) AS profit,
                 SUM(CASE $3::text WHEN 'vendor' THEN cost ELSE subtotal END) AS value
            FROM sold GROUP BY 1, 2) s
    FULL JOIN (SELECT key, is_current, COUNT(DISTINCT quotation_id) AS quotation_count
                 FROM offered GROUP BY 1, 2) o ON o.key = s.key AND o.is_current = s.is_current
),
ranked AS (
  SELECT f.*, CASE $4::text WHEN 'value' THEN f.value WHEN 'profit' THEN f.profit
                            WHEN 'po' THEN f.po_count ELSE f.quotation_count END AS measure
    FROM figures f
)
SELECT r.id, COALESCE(c.name, v.name, it.name) AS name, u.code AS unit,
       r.value::text AS value, r.profit::text AS profit, r.po_count, r.quotation_count,
       COALESCE(ROUND(r.value * 100 / NULLIF(r.total, 0), 1), 0)::float8 AS share_pct,
       CASE WHEN $5::date IS NOT NULL THEN COALESCE(p.measure, 0)::text END AS previous
  FROM (SELECT x.*, SUM(x.value) OVER () AS total FROM ranked x WHERE x.is_current) r
  LEFT JOIN ranked p         ON NOT p.is_current AND p.id = r.id
  LEFT JOIN company_client c ON $3::text = 'client' AND c.id = r.id
  LEFT JOIN vendors v        ON $3::text = 'vendor' AND v.id = r.id
  LEFT JOIN items it         ON $3::text NOT IN ('client', 'vendor') AND it.id = r.id
  LEFT JOIN units u          ON u.id = it.default_unit_id
 WHERE r.id IS NOT NULL AND r.measure > 0
 -- Ties never reveal a hidden value.
 ORDER BY r.measure DESC, r.po_count DESC, r.quotation_count DESC, name, r.id
 LIMIT 5;

-- name: dashboard.clients_stopped
-- Ordered twice this year, now silent.
SELECT x.id, c.name, x.po_count AS count, COUNT(*) OVER () AS total
  FROM (SELECT company_client_id AS id, COUNT(*) AS po_count, MAX(po_date) AS last_date
          FROM purchase_orders
         WHERE status <> 'CANCELLED' AND po_date >= CURRENT_DATE - 365
         GROUP BY 1) x
  JOIN company_client c ON c.id = x.id AND c.is_active
 WHERE x.po_count >= 2 AND x.last_date < CURRENT_DATE - 60
 ORDER BY x.po_count DESC, c.name, x.id
 LIMIT 3;

-- name: dashboard.products_never_ordered
-- Offered again and again, never bought.
SELECT it.id, it.name, x.quotation_count AS count, COUNT(*) OVER () AS total
  FROM (SELECT qi.offered_item_id AS id, COUNT(DISTINCT q.id) AS quotation_count
          FROM quotations q
          JOIN quotation_items qi ON qi.quotation_id = q.id AND qi.item_type = 'product' AND qi.is_available
         WHERE q.status IN ('sent', 'accepted', 'rejected') AND q.created_at >= CURRENT_DATE - 365
         GROUP BY 1) x
  JOIN items it ON it.id = x.id AND it.is_active
 WHERE x.quotation_count >= 3
   AND NOT EXISTS (SELECT 1 FROM purchase_order_items pi
                     JOIN purchase_orders po ON po.id = pi.po_id AND po.status <> 'CANCELLED'
                    WHERE pi.offered_item_id = x.id)
 ORDER BY x.quotation_count DESC, it.name, it.id
 LIMIT 3;

-- name: dashboard.top_receivables
SELECT company_client_id AS id, MAX(client_name) AS name, COUNT(*) AS count, SUM(due)::text AS amount,
       COALESCE(SUM(due) FILTER (WHERE days_late > 0), 0)::text AS late_amount, MAX(days_late) AS days_late,
       ROUND(SUM(due) * 100 / SUM(SUM(due)) OVER (), 1)::float8 AS share_pct
  FROM v_receivables
 WHERE due > 0
 GROUP BY 1
 ORDER BY SUM(due) DESC, name, id
 LIMIT 5;

-- name: dashboard.top_payables
SELECT vendor_id AS id, MAX(vendor_name) AS name, COUNT(*) AS count, SUM(due)::text AS amount,
       COALESCE(SUM(due) FILTER (WHERE days_late > 0), 0)::text AS late_amount, MAX(days_late) AS days_late,
       ROUND(SUM(due) * 100 / SUM(SUM(due)) OVER (), 1)::float8 AS share_pct
  FROM v_payables
 WHERE due > 0
 GROUP BY 1
 ORDER BY SUM(due) DESC, name, id
 LIMIT 5;

-- name: dashboard.cash_outlook
-- Balance, then 30 days of bills.
SELECT (SELECT COALESCE(SUM(a.opening_balance + COALESCE((
                 SELECT SUM(CASE c.direction WHEN 'in' THEN c.amount ELSE -c.amount END)
                   FROM cash_entries c WHERE c.account_id = a.id AND c.entry_date >= a.opening_date), 0)), 0)
          FROM bank_accounts a)::text AS balance,
       (SELECT COALESCE(SUM(due), 0) FROM v_receivables WHERE due > 0 AND due_date <= CURRENT_DATE + 30)::text AS receivable,
       (SELECT COALESCE(SUM(due), 0) FROM v_payables WHERE due > 0 AND due_date <= CURRENT_DATE + 30)::text AS payable;
