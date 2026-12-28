-- +goose Up
-- Purchases share the yearly counter.
ALTER TABLE doc_counters DROP CONSTRAINT doc_counters_doc_type_check;
ALTER TABLE doc_counters ADD CONSTRAINT doc_counters_doc_type_check
  CHECK (doc_type IN ('Q', 'INV', 'DN', 'PB'));

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_next_doc_no(p_doc_type character varying)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_year INTEGER := EXTRACT(YEAR FROM CURRENT_DATE)::INTEGER;
  v_seq  INTEGER;
BEGIN
  IF p_doc_type IS NULL OR p_doc_type NOT IN ('Q', 'DN', 'PB') THEN
    RAISE EXCEPTION 'unknown document type %', p_doc_type
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- The row lock serialises callers; a rollback returns the number.
  -- The year's first caller creates the row, and a concurrent second
  -- waits on that insert, then takes the next number or, after a
  -- rollback, the first.
  INSERT INTO doc_counters AS c (doc_type, year, last_seq)
  VALUES (p_doc_type, v_year, 1)
  ON CONFLICT (doc_type, year) DO UPDATE
    SET last_seq   = c.last_seq + 1,
        updated_at = NOW()
  RETURNING c.last_seq INTO v_seq;

  -- Pad to five digits; lpad alone would cut a sixth.
  RETURN p_doc_type || '-'
      || lpad(v_seq::TEXT, GREATEST(5, length(v_seq::TEXT)), '0')
      || '/GNS/' || fn_month_to_roman(EXTRACT(MONTH FROM CURRENT_DATE)::INTEGER)
      || '/' || v_year;
END;
$function$;
-- +goose StatementEnd

-- Only new POs need purchases.
ALTER TABLE purchase_orders ADD COLUMN purchase_tracked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE purchase_orders ALTER COLUMN purchase_tracked SET DEFAULT TRUE;
COMMENT ON COLUMN purchase_orders.purchase_tracked IS
  'TRUE when the PO is costed from purchases and stock. POs before 00143 are FALSE.';

CREATE TABLE purchases (
  id            BIGSERIAL PRIMARY KEY,
  purchase_no   VARCHAR(40)   NOT NULL UNIQUE,
  vendor_id     BIGINT        NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
  purchase_date DATE          NOT NULL,
  receipt_no    VARCHAR(100)  CHECK (receipt_no IS NULL OR BTRIM(receipt_no) <> ''),
  shipping_cost NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (shipping_cost >= 0 AND shipping_cost <> 'NaN'),
  notes         VARCHAR(1000),
  status        VARCHAR(10)   NOT NULL DEFAULT 'ordered'
                CHECK (status IN ('ordered', 'received', 'cancelled')),
  received_at   TIMESTAMPTZ,
  received_by   BIGINT REFERENCES users(id) ON DELETE RESTRICT,
  cancel_reason VARCHAR(500),
  row_version   INT NOT NULL DEFAULT 0,
  created_by    BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  updated_by    BIGINT REFERENCES users(id) ON DELETE RESTRICT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT purchases_received_shape CHECK (
    (status = 'ordered' AND received_at IS NULL) OR
    (status = 'received' AND received_at IS NOT NULL) OR
    (status = 'cancelled' AND NULLIF(BTRIM(cancel_reason), '') IS NOT NULL))
);
CREATE INDEX idx_purchases_date   ON purchases (purchase_date DESC, id DESC);
CREATE INDEX idx_purchases_vendor ON purchases (vendor_id);
-- One live nota per vendor.
CREATE UNIQUE INDEX uq_purchases_vendor_receipt ON purchases (vendor_id, lower(receipt_no))
  WHERE receipt_no IS NOT NULL AND status <> 'cancelled';
CREATE TRIGGER trg_purchases_updated_at BEFORE UPDATE ON purchases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE purchase_lines (
  id             BIGSERIAL PRIMARY KEY,
  purchase_id    BIGINT        NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  item_id        BIGINT        NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
  unit_id        SMALLINT      NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
  qty            NUMERIC(12,2) NOT NULL CHECK (qty > 0 AND qty <> 'NaN'),
  unit_price     NUMERIC(15,2) NOT NULL CHECK (unit_price >= 0 AND unit_price <> 'NaN'),
  line_total     NUMERIC(15,2) GENERATED ALWAYS AS (ROUND(qty * unit_price, 2)) STORED,
  shipping_share NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (shipping_share >= 0),
  po_item_id     BIGINT REFERENCES purchase_order_items(id) DEFERRABLE INITIALLY DEFERRED,
  po_qty         NUMERIC(12,2),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT purchase_lines_target CHECK ((po_item_id IS NULL) = (po_qty IS NULL)),
  CONSTRAINT purchase_lines_po_qty CHECK (po_qty IS NULL OR (po_qty >= 0 AND po_qty <= qty))
);
CREATE INDEX idx_purchase_lines_purchase ON purchase_lines (purchase_id, id);
CREATE INDEX idx_purchase_lines_item     ON purchase_lines (item_id, id);
CREATE INDEX idx_purchase_lines_po_item  ON purchase_lines (po_item_id) WHERE po_item_id IS NOT NULL;

CREATE TABLE purchase_status_history (
  id          BIGSERIAL PRIMARY KEY,
  purchase_id BIGINT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  from_status VARCHAR(10),
  to_status   VARCHAR(10) NOT NULL,
  note        TEXT,
  changed_by  BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_purchase_status_history ON purchase_status_history (purchase_id, changed_at, id);

CREATE TABLE stock_movements (
  id               BIGSERIAL PRIMARY KEY,
  item_id          BIGINT        NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
  unit_id          SMALLINT      NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
  kind             VARCHAR(16)   NOT NULL CHECK (kind IN
                   ('opening', 'purchase', 'purchase_cancel', 'take', 'return', 'adjust')),
  qty              NUMERIC(12,2) NOT NULL CHECK (qty <> 0 AND qty <> 'NaN'),
  amount           NUMERIC(15,2) NOT NULL CHECK (amount <> 'NaN'),
  movement_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  purchase_line_id BIGINT REFERENCES purchase_lines(id) ON DELETE RESTRICT,
  po_id            BIGINT REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  po_item_id       BIGINT REFERENCES purchase_order_items(id) DEFERRABLE INITIALLY DEFERRED,
  reason           VARCHAR(500),
  created_by       BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT stock_movements_sign CHECK (CASE kind
    WHEN 'take'            THEN qty < 0 AND amount <= 0
    WHEN 'purchase_cancel' THEN qty < 0 AND amount <= 0
    WHEN 'adjust'          THEN (qty > 0 AND amount >= 0) OR (qty < 0 AND amount <= 0)
    ELSE qty > 0 AND amount >= 0 END),
  CONSTRAINT stock_movements_source CHECK (
    (kind IN ('purchase', 'purchase_cancel')) = (purchase_line_id IS NOT NULL)
    AND (kind IN ('take', 'return')) = (po_id IS NOT NULL)
    AND (po_item_id IS NULL OR kind IN ('take', 'return'))
    AND (kind <> 'adjust' OR NULLIF(BTRIM(reason), '') IS NOT NULL))
);
CREATE UNIQUE INDEX uq_stock_opening ON stock_movements (item_id, unit_id) WHERE kind = 'opening';
CREATE INDEX idx_stock_movements_key     ON stock_movements (item_id, unit_id, id);
CREATE INDEX idx_stock_movements_po_item ON stock_movements (po_item_id) WHERE po_item_id IS NOT NULL;
CREATE INDEX idx_stock_movements_line    ON stock_movements (purchase_line_id) WHERE purchase_line_id IS NOT NULL;

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.trg_fn_stock_movements_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  -- Only Ubah PO relinks.
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - 'po_item_id') IS DISTINCT FROM (to_jsonb(OLD) - 'po_item_id') THEN
    RAISE EXCEPTION 'Riwayat stok tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;
  RETURN NEW;
END;
$function$;
-- +goose StatementEnd

CREATE TRIGGER trg_stock_movements_immutable BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION trg_fn_stock_movements_immutable();

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.trg_fn_purchase_lines_filed()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_status TEXT;
BEGIN
  SELECT status INTO v_status FROM purchases WHERE id = OLD.purchase_id;
  -- Deleted nota takes lines.
  IF v_status IS NOT NULL AND v_status <> 'ordered' AND (TG_OP = 'DELETE'
       OR (to_jsonb(NEW) - 'po_item_id' - 'po_qty' - 'line_total')
          IS DISTINCT FROM (to_jsonb(OLD) - 'po_item_id' - 'po_qty' - 'line_total')) THEN
    RAISE EXCEPTION 'Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;
-- +goose StatementEnd

CREATE TRIGGER trg_purchase_lines_filed BEFORE UPDATE OR DELETE ON purchase_lines
  FOR EACH ROW EXECUTE FUNCTION trg_fn_purchase_lines_filed();

CREATE VIEW v_stock_balances AS
SELECT item_id, unit_id,
       SUM(qty)    AS qty,
       SUM(amount) AS value,
       CASE WHEN SUM(qty) > 0 THEN ROUND(SUM(amount) / SUM(qty), 2) END AS avg_cost,
       MAX(created_at) AS last_moved_at
FROM stock_movements
GROUP BY item_id, unit_id;

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_spread_cost(p_total numeric, p_weights numeric[])
 RETURNS numeric[]
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_n      NUMERIC := ROUND(p_total * 100);
  v_sum    NUMERIC;
  v_shares NUMERIC[];
BEGIN
  SELECT COALESCE(SUM(ROUND(w * 100)), 0) INTO v_sum FROM unnest(p_weights) AS u(w);
  IF v_sum = 0 THEN
    RETURN array_fill(0::numeric, ARRAY[COALESCE(array_length(p_weights, 1), 0)]);
  END IF;
  -- Largest remainder in sen.
  WITH l AS (
    SELECT i, ROUND(w * 100) AS g,
           div(v_n * ROUND(w * 100), v_sum) AS f,
           mod(v_n * ROUND(w * 100), v_sum) AS r
    FROM unnest(p_weights) WITH ORDINALITY AS u(w, i)
  ), k AS (
    SELECT i, f, row_number() OVER (ORDER BY r DESC, g DESC, i) AS rk FROM l
  )
  SELECT array_agg(ROUND((f + CASE WHEN rk <= v_n - (SELECT SUM(f) FROM l) THEN 1 ELSE 0 END) / 100, 2) ORDER BY i)
    INTO v_shares FROM k;
  RETURN v_shares;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_discount_shares(p_nominal numeric, p_gross numeric[])
 RETURNS numeric[]
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_total NUMERIC;
BEGIN
  IF p_nominal < 0 THEN
    RAISE EXCEPTION 'Diskon tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  SELECT COALESCE(SUM(ROUND(g * 100)), 0) INTO v_total FROM unnest(p_gross) AS u(g);
  IF ROUND(p_nominal * 100) > v_total THEN
    RAISE EXCEPTION 'Total diskon melebihi total harga produk. Kurangi diskon atau ubah baris produk.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  -- Never above gross, checked above.
  RETURN fn_spread_cost(p_nominal, p_gross);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_purchase_line_po_cost(p_line_total numeric, p_share numeric, p_qty numeric, p_po_qty numeric)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
AS $function$
  -- Stock part is the rest.
  SELECT ROUND((p_line_total + p_share) * COALESCE(p_po_qty, 0) / p_qty, 2);
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_stock_lock(p_item_ids bigint[])
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM 1 FROM items WHERE id = ANY(p_item_ids) ORDER BY id FOR NO KEY UPDATE;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_qty_text(p_qty numeric)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  -- Indonesian, as the web shows.
  SELECT rtrim(translate(to_char(p_qty, 'FM9,999,999,999,990.99'), ',.', '.,'), ',');
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_stock_out_amount(p_item bigint, p_unit smallint, p_qty numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
  v_qty   NUMERIC;
  v_value NUMERIC;
BEGIN
  SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(amount), 0) INTO v_qty, v_value
  FROM stock_movements WHERE item_id = p_item AND unit_id = p_unit;
  IF p_qty > v_qty THEN
    RAISE EXCEPTION 'Stok % tidak cukup. Tersedia % %.',
      (SELECT name FROM items WHERE id = p_item), fn_qty_text(v_qty), (SELECT code FROM units WHERE id = p_unit)
      USING ERRCODE = 'P0014', COLUMN = 'qty';
  END IF;
  -- Last unit takes all value.
  RETURN ROUND(v_value * p_qty / v_qty, 2);
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_stock_post(p_item_id bigint, p_unit_id smallint, p_kind text, p_qty numeric, p_amount numeric, p_date date, p_purchase_line_id bigint, p_po_id bigint, p_po_item_id bigint, p_reason text, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_kind   TEXT;
  v_amount NUMERIC := p_amount;
  v_qty    NUMERIC;
  v_value  NUMERIC;
  v_id     BIGINT;
BEGIN
  PERFORM fn_stock_lock(ARRAY[p_item_id]);
  SELECT kind INTO v_kind FROM items WHERE id = p_item_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk tidak ditemukan.'
      USING ERRCODE = 'P0014', COLUMN = 'itemId';
  END IF;
  -- Kind changes never trap stock.
  IF p_qty > 0 AND v_kind <> 'goods' THEN
    RAISE EXCEPTION 'Stok hanya untuk produk jenis Barang.'
      USING ERRCODE = 'P0014', COLUMN = 'itemId';
  END IF;
  IF p_qty < 0 THEN
    -- Refuses short stock first.
    v_value := fn_stock_out_amount(p_item_id, p_unit_id, -p_qty);
    v_amount := COALESCE(p_amount, -v_value);
  ELSIF v_amount IS NULL THEN
    SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(amount), 0) INTO v_qty, v_value
    FROM stock_movements WHERE item_id = p_item_id AND unit_id = p_unit_id;
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Isi harga per satuan karena stok sedang kosong.'
        USING ERRCODE = 'P0014', COLUMN = 'unitCost';
    END IF;
    v_amount := ROUND(p_qty * ROUND(v_value / v_qty, 2), 2);
  END IF;
  INSERT INTO stock_movements (item_id, unit_id, kind, qty, amount, movement_date,
                               purchase_line_id, po_id, po_item_id, reason, created_by)
  VALUES (p_item_id, p_unit_id, p_kind, p_qty, v_amount, COALESCE(p_date, CURRENT_DATE),
          p_purchase_line_id, p_po_id, p_po_item_id, NULLIF(BTRIM(p_reason), ''), p_user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_po_line_coverage(p_po_id bigint)
 RETURNS TABLE(line_id bigint, item_id bigint, unit_id smallint, qty numeric, cost_price numeric, billed boolean, received_qty numeric, received_cost numeric, taken_qty numeric, taken_cost numeric, ordered_qty numeric, open_qty numeric)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT pi.id, pi.offered_item_id, pi.unit_id, pi.qty, pi.cost_price,
         b.line_id IS NOT NULL,
         COALESCE(r.qty, 0), COALESCE(r.cost, 0),
         COALESCE(m.qty, 0), COALESCE(m.cost, 0),
         COALESCE(o.qty, 0),
         GREATEST(pi.qty - COALESCE(r.qty, 0) - COALESCE(m.qty, 0), 0)
  FROM purchase_order_items pi
  LEFT JOIN fn_po_billed_lines(p_po_id) b ON b.line_id = pi.id
  LEFT JOIN LATERAL (
    SELECT SUM(pl.po_qty) AS qty,
           SUM(fn_purchase_line_po_cost(pl.line_total, pl.shipping_share, pl.qty, pl.po_qty)) AS cost
    FROM purchase_lines pl
    JOIN purchases p ON p.id = pl.purchase_id AND p.status = 'received'
    WHERE pl.po_item_id = pi.id
  ) r ON TRUE
  LEFT JOIN LATERAL (
    -- Takes are negative, returns positive.
    SELECT -SUM(sm.qty) AS qty, -SUM(sm.amount) AS cost
    FROM stock_movements sm
    WHERE sm.po_item_id = pi.id AND sm.kind IN ('take', 'return')
  ) m ON TRUE
  LEFT JOIN LATERAL (
    SELECT SUM(pl.po_qty) AS qty
    FROM purchase_lines pl
    JOIN purchases p ON p.id = pl.purchase_id AND p.status = 'ordered'
    WHERE pl.po_item_id = pi.id
  ) o ON TRUE
  WHERE pi.po_id = p_po_id AND pi.item_type = 'product'
  ORDER BY pi.line_number;
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_po_profit(p_po_id bigint)
 RETURNS TABLE(sales_value numeric, shipping_value numeric, estimated_cost numeric, actual_cost numeric, cost numeric, estimated_profit numeric, profit numeric, margin_pct numeric, lines_total integer, lines_covered integer, is_actual boolean)
 LANGUAGE sql
 STABLE
AS $function$
  WITH s AS (
    SELECT COALESCE(SUM(pi.subtotal), 0) AS sales,
           COALESCE(SUM(pi.subtotal) FILTER (WHERE pi.item_type = 'shipping'), 0) AS ship
    FROM purchase_order_items pi
    JOIN fn_po_billed_lines(p_po_id) b ON b.line_id = pi.id
  ), t AS (
    SELECT COALESCE((SELECT purchase_tracked FROM purchase_orders WHERE id = p_po_id), FALSE) AS tracked
  ), l AS (
    -- No offered item is goods.
    SELECT c.*, COALESCE(it.kind, 'goods') = 'goods' AS goods
    FROM fn_po_line_coverage(p_po_id) c
    LEFT JOIN items it ON it.id = c.item_id
    WHERE c.billed AND c.qty > 0
  ), c AS (
    -- Tracked in-house Jasa costs nothing.
    SELECT COALESCE(SUM(ROUND(l.qty * COALESCE(l.cost_price, 0), 2)), 0) AS est,
           COALESCE(SUM(l.received_cost + l.taken_cost), 0) AS act,
           COALESCE(SUM(l.received_cost + l.taken_cost
             + CASE WHEN l.goods OR NOT t.tracked
                    THEN ROUND(l.open_qty * COALESCE(l.cost_price, 0), 2) ELSE 0 END), 0) AS cost,
           (COUNT(*) FILTER (WHERE l.goods))::int AS total,
           (COUNT(*) FILTER (WHERE l.goods AND l.open_qty = 0))::int AS covered
    FROM l CROSS JOIN t
  )
  SELECT s.sales, s.ship, c.est, c.act, c.cost,
         s.sales - c.est, s.sales - c.cost,
         CASE WHEN s.sales > 0 THEN ROUND((s.sales - c.cost) * 100 / s.sales, 2) END,
         c.total, c.covered,
         c.covered = c.total AND (t.tracked OR c.total > 0)
  FROM s, c, t;
$function$;
-- +goose StatementEnd

CREATE VIEW v_po_profit AS
SELECT po.id AS po_id, p.*
FROM purchase_orders po
CROSS JOIN LATERAL fn_po_profit(po.id) p
WHERE po.status <> 'CANCELLED';

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_price_is_fresh(p_on date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  -- The edge day still counts.
  SELECT p_on IS NOT NULL AND p_on >= CURRENT_DATE - INTERVAL '6 months';
$function$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_cost_missing(p_item_id bigint, p_cost numeric)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  -- Only Pengiriman may cost nothing.
  SELECT CASE WHEN p_cost > 0 THEN FALSE
              WHEN p_cost = 0 THEN NOT EXISTS (
                SELECT 1 FROM items WHERE id = p_item_id AND kind = 'delivery')
              ELSE TRUE END;
$function$;
-- +goose StatementEnd

-- +goose Down
DROP VIEW v_po_profit;
DROP VIEW v_stock_balances;
DROP FUNCTION fn_po_profit(bigint);
DROP FUNCTION fn_po_line_coverage(bigint);
DROP FUNCTION fn_price_is_fresh(date);
DROP FUNCTION fn_cost_missing(bigint, numeric);
DROP FUNCTION fn_stock_post(bigint, smallint, text, numeric, numeric, date, bigint, bigint, bigint, text, bigint);
DROP FUNCTION fn_stock_out_amount(bigint, smallint, numeric);
DROP FUNCTION fn_qty_text(numeric);
DROP FUNCTION fn_stock_lock(bigint[]);
DROP FUNCTION fn_purchase_line_po_cost(numeric, numeric, numeric, numeric);
DROP TABLE stock_movements;
DROP TABLE purchase_status_history;
DROP TABLE purchase_lines;
DROP TABLE purchases;
DROP FUNCTION trg_fn_stock_movements_immutable();
DROP FUNCTION trg_fn_purchase_lines_filed();
ALTER TABLE purchase_orders DROP COLUMN purchase_tracked;

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_discount_shares(p_nominal numeric, p_gross numeric[])
 RETURNS numeric[]
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_n      NUMERIC;
  v_total  NUMERIC;
  v_shares NUMERIC[];
BEGIN
  IF p_nominal < 0 THEN
    RAISE EXCEPTION 'Diskon tidak boleh negatif.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  v_n := ROUND(p_nominal * 100);
  SELECT COALESCE(SUM(ROUND(g * 100)), 0) INTO v_total FROM unnest(p_gross) AS u(g);
  IF v_n > v_total THEN
    RAISE EXCEPTION 'Total diskon melebihi total harga produk. Kurangi diskon atau ubah baris produk.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  IF v_total = 0 THEN
    RETURN array_fill(0::numeric, ARRAY[COALESCE(array_length(p_gross, 1), 0)]);
  END IF;
  -- Largest remainder, never above gross.
  WITH l AS (
    SELECT i, ROUND(g * 100) AS g,
           div(v_n * ROUND(g * 100), v_total) AS f,
           mod(v_n * ROUND(g * 100), v_total) AS r
    FROM unnest(p_gross) WITH ORDINALITY AS u(g, i)
  ), k AS (
    SELECT i, f, row_number() OVER (ORDER BY r DESC, g DESC, i) AS rk FROM l
  )
  SELECT array_agg(ROUND((f + CASE WHEN rk <= v_n - (SELECT SUM(f) FROM l) THEN 1 ELSE 0 END) / 100, 2) ORDER BY i)
    INTO v_shares FROM k;
  RETURN v_shares;
END;
$function$;
-- +goose StatementEnd

DROP FUNCTION fn_spread_cost(numeric, numeric[]);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_next_doc_no(p_doc_type character varying)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_year INTEGER := EXTRACT(YEAR FROM CURRENT_DATE)::INTEGER;
  v_seq  INTEGER;
BEGIN
  IF p_doc_type IS NULL OR p_doc_type NOT IN ('Q', 'DN') THEN
    RAISE EXCEPTION 'unknown document type %', p_doc_type
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- The row lock serialises callers; a rollback returns the number.
  -- The year's first caller creates the row, and a concurrent second
  -- waits on that insert, then takes the next number or, after a
  -- rollback, the first.
  INSERT INTO doc_counters AS c (doc_type, year, last_seq)
  VALUES (p_doc_type, v_year, 1)
  ON CONFLICT (doc_type, year) DO UPDATE
    SET last_seq   = c.last_seq + 1,
        updated_at = NOW()
  RETURNING c.last_seq INTO v_seq;

  -- Pad to five digits; lpad alone would cut a sixth.
  RETURN p_doc_type || '-'
      || lpad(v_seq::TEXT, GREATEST(5, length(v_seq::TEXT)), '0')
      || '/GNS/' || fn_month_to_roman(EXTRACT(MONTH FROM CURRENT_DATE)::INTEGER)
      || '/' || v_year;
END;
$function$;
-- +goose StatementEnd

DELETE FROM doc_counters WHERE doc_type = 'PB';
ALTER TABLE doc_counters DROP CONSTRAINT doc_counters_doc_type_check;
ALTER TABLE doc_counters ADD CONSTRAINT doc_counters_doc_type_check
  CHECK (doc_type IN ('Q', 'INV', 'DN'));
