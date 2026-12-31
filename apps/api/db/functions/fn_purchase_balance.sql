-- Canonical current body of fn_purchase_balance (deployed by migration 00154).
CREATE OR REPLACE FUNCTION public.fn_purchase_balance(p_purchase_id bigint, OUT total numeric, OUT paid numeric, OUT due numeric)
 RETURNS record
 LANGUAGE sql
 STABLE
AS $function$
  -- Negative due, the vendor owes us.
  SELECT t.total, c.paid, CASE WHEN t.status = 'cancelled' THEN 0 ELSE t.total END - c.paid
  FROM (SELECT p.status, p.shipping_cost + p.ppn_amount
               + COALESCE((SELECT SUM(line_total) FROM purchase_lines WHERE purchase_id = p.id), 0)
               - COALESCE((SELECT SUM(r.refund_amount) FROM purchase_returns r
                           JOIN purchase_lines rl ON rl.id = r.purchase_line_id
                           WHERE rl.purchase_id = p.id), 0) AS total
        FROM purchases p WHERE p.id = p_purchase_id) t,
       (SELECT COALESCE(SUM(CASE direction WHEN 'out' THEN amount ELSE -amount END), 0) AS paid
        FROM cash_entries WHERE purchase_id = p_purchase_id) c;
$function$
