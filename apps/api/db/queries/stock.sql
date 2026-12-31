-- name: stock.list_base
SELECT b.item_id, i.name AS item_name, i.impa_code AS item_code, b.unit_id, u.code AS unit_code,
       b.qty::text AS qty, b.avg_cost::text AS avg_cost, b.value::text AS value, b.last_moved_at
FROM v_stock_balances b
JOIN items i ON i.id = b.item_id
JOIN units u ON u.id = b.unit_id
WHERE 1=1;

-- name: stock.list_count_base
SELECT COUNT(*)
FROM v_stock_balances b
JOIN items i ON i.id = b.item_id
WHERE 1=1;

-- name: stock.summary_base
-- Totals of the filtered balances.
SELECT COALESCE(SUM(b.value), 0)::text AS total_value, COUNT(*) AS product_count
FROM v_stock_balances b
JOIN items i ON i.id = b.item_id
WHERE 1=1;

-- name: stock.get
SELECT b.item_id, i.name AS item_name, i.impa_code AS item_code, b.unit_id, u.code AS unit_code,
       b.qty::text AS qty, b.avg_cost::text AS avg_cost, b.value::text AS value, b.last_moved_at
FROM v_stock_balances b
JOIN items i ON i.id = b.item_id
JOIN units u ON u.id = b.unit_id
WHERE b.item_id = $1 AND b.unit_id = $2;

-- name: stock.movements
-- Running balance, newest first.
SELECT m.* FROM (
  SELECT sm.id, sm.kind,
         CASE sm.kind WHEN 'opening' THEN 'Stok Awal' WHEN 'purchase' THEN 'Pembelian'
           WHEN 'purchase_cancel' THEN 'Pembelian Dibatalkan'
           WHEN 'purchase_return' THEN 'Retur ke Vendor' WHEN 'take' THEN 'Ambil untuk PO'
           WHEN 'return' THEN 'Kembali dari PO' ELSE 'Penyesuaian' END AS kind_label,
         sm.movement_date::text AS movement_date, sm.qty::text AS qty, sm.amount::text AS amount,
         (SUM(sm.qty) OVER w)::text AS balance_qty, (SUM(sm.amount) OVER w)::text AS balance_value,
         sm.reason, pl.purchase_id, p.purchase_no, sm.po_id, po.quotation_id, po.po_number,
         u.name AS created_by_name
  FROM stock_movements sm
  LEFT JOIN purchase_lines pl ON pl.id = sm.purchase_line_id
  LEFT JOIN purchases p ON p.id = pl.purchase_id
  LEFT JOIN purchase_orders po ON po.id = sm.po_id
  JOIN users u ON u.id = sm.created_by
  WHERE sm.item_id = $1 AND sm.unit_id = $2
  WINDOW w AS (ORDER BY sm.id)
) m
WHERE $3::bigint IS NULL OR m.id = $3
ORDER BY m.id DESC
LIMIT $4 OFFSET $5;

-- name: stock.movements_count
SELECT COUNT(*) FROM stock_movements WHERE item_id = $1 AND unit_id = $2;

-- name: stock.movement_key
SELECT item_id, unit_id FROM stock_movements WHERE id = $1;

-- name: stock.opening
SELECT fn_stock_opening($1::bigint, $2::smallint, $3::numeric, $4::numeric, $5::date, $6::bigint);

-- name: stock.adjust
SELECT fn_stock_adjust($1::bigint, $2::smallint, $3::numeric, $4::numeric, $5::text, $6::numeric, $7::bigint);

-- name: stock.take
SELECT fn_stock_take($1::bigint, $2::numeric, $3::bigint);

-- name: stock.return
SELECT fn_stock_return($1::bigint, $2::numeric, $3::bigint);
