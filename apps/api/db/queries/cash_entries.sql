-- name: cash_entries.list_base
SELECT c.id, c.entry_date::text AS entry_date, c.direction, c.category,
       c.amount::text AS amount, c.description, c.row_version,
       c.created_at, c.updated_at, u.name AS created_by_name
FROM cash_entries c
JOIN users u ON u.id = c.created_by
WHERE 1=1;

-- name: cash_entries.list_count_base
SELECT COUNT(*) FROM cash_entries c
WHERE 1=1;

-- name: cash_entries.summary_base
-- Totals of the filtered entries, before paging.
SELECT COALESCE(SUM(c.amount) FILTER (WHERE c.direction = 'in'), 0)::text  AS total_in,
       COALESCE(SUM(c.amount) FILTER (WHERE c.direction = 'out'), 0)::text AS total_out,
       (COALESCE(SUM(c.amount) FILTER (WHERE c.direction = 'in'), 0)
        - COALESCE(SUM(c.amount) FILTER (WHERE c.direction = 'out'), 0))::text AS net
FROM cash_entries c
WHERE 1=1;

-- name: cash_entries.get
SELECT c.id, c.entry_date::text AS entry_date, c.direction, c.category,
       c.amount::text AS amount, c.description, c.row_version,
       c.created_at, c.updated_at, u.name AS created_by_name
FROM cash_entries c
JOIN users u ON u.id = c.created_by
WHERE c.id = $1;

-- name: cash_entries.create
-- Writes the entry and its history row.
WITH ins AS (
  INSERT INTO cash_entries (entry_date, direction, category, amount, description, created_by, updated_by)
  VALUES ($1::date, $2, $3, $4::numeric, $5, $6, $6)
  RETURNING *
), log AS (
  INSERT INTO cash_entry_history (entry_id, action, after, changed_by)
  SELECT ins.id, 'create',
         jsonb_build_object('entryDate', ins.entry_date::text, 'direction', ins.direction,
         'category', ins.category, 'amount', ins.amount::text, 'description', ins.description),
         $6::bigint
  FROM ins
)
SELECT id FROM ins;

-- name: cash_entries.update
-- No row: missing or stale. Logs before and after.
WITH old AS (
  SELECT * FROM cash_entries WHERE id = $1 AND row_version = $8
), upd AS (
  UPDATE cash_entries
     SET entry_date = $2::date, direction = $3, category = $4,
         amount = $5::numeric, description = $6, updated_by = $7
   WHERE id = $1 AND row_version = $8
  RETURNING *
), log AS (
  INSERT INTO cash_entry_history (entry_id, action, before, after, changed_by)
  SELECT upd.id, 'update',
         jsonb_build_object('entryDate', old.entry_date::text, 'direction', old.direction,
         'category', old.category, 'amount', old.amount::text, 'description', old.description),
         jsonb_build_object('entryDate', upd.entry_date::text, 'direction', upd.direction,
         'category', upd.category, 'amount', upd.amount::text, 'description', upd.description),
         $7::bigint
  FROM upd JOIN old ON old.id = upd.id
)
SELECT id FROM upd;

-- name: cash_entries.exists
SELECT EXISTS (SELECT 1 FROM cash_entries WHERE id = $1);

-- name: cash_entries.delete
-- No row: missing. The history outlives the entry.
WITH del AS (
  DELETE FROM cash_entries WHERE id = $1 RETURNING *
), log AS (
  INSERT INTO cash_entry_history (entry_id, action, before, changed_by)
  SELECT del.id, 'delete',
         jsonb_build_object('entryDate', del.entry_date::text, 'direction', del.direction,
         'category', del.category, 'amount', del.amount::text, 'description', del.description),
         $2::bigint
  FROM del
)
SELECT id FROM del;

-- name: cash_entries.history
-- One entry's changes, oldest first, deleted too.
SELECT h.id, h.entry_id, h.action, h.before, h.after, h.changed_at, u.name AS changed_by_name
FROM cash_entry_history h
JOIN users u ON u.id = h.changed_by
WHERE h.entry_id = $1
ORDER BY h.changed_at, h.id;

-- name: cash_entries.deleted
-- Deleted entries, newest delete first.
SELECT h.id, h.entry_id, h.action, h.before, h.after, h.changed_at, u.name AS changed_by_name
FROM cash_entry_history h
JOIN users u ON u.id = h.changed_by
WHERE h.action = 'delete'
ORDER BY h.changed_at DESC, h.id DESC
LIMIT $1 OFFSET $2;

-- name: cash_entries.deleted_count
SELECT COUNT(*) FROM cash_entry_history WHERE action = 'delete';

-- name: cash_entries.categories
-- Categories in use, most used first.
SELECT category FROM cash_entries
GROUP BY category
ORDER BY COUNT(*) DESC, category
LIMIT 50;
