-- +goose Up
-- An invoice fixes each kind.
ALTER TABLE purchase_order_items ADD COLUMN billed_kind TEXT
  CONSTRAINT purchase_order_items_billed_kind_check CHECK (billed_kind IN ('goods', 'service', 'delivery'));

-- Backfill from live invoices
-- +goose StatementBegin
DO $$
DECLARE
  v_all     INT;
  v_changed INT;
BEGIN
  WITH l AS (
    SELECT pi.id, v.id AS invoice_id, po.purchase_tracked AS tracked,
           COALESCE(it.kind, 'goods') AS now_kind, b.goods_or_service AS now_code,
           CASE WHEN ii.id IS NOT NULL THEN COALESCE(ii.goods_or_service, 'B') END AS filed_code
    FROM invoices v
    JOIN purchase_orders po ON po.id = v.po_id
    JOIN purchase_order_items pi ON pi.po_id = po.id AND pi.item_type = 'product'
    LEFT JOIN items it ON it.id = pi.offered_item_id
    LEFT JOIN LATERAL fn_po_billed_lines(po.id) b ON b.line_id = pi.id
    LEFT JOIN invoice_items ii ON ii.invoice_id = v.id AND ii.line_type = 'product'
      AND ii.line_number = pi.line_number AND ii.offered_item_id IS NOT DISTINCT FROM pi.offered_item_id
    WHERE v.status <> 'cancelled'
  ), i AS (
    SELECT l.invoice_id,
           -- Today's kinds bill the same.
           bool_and((l.now_code IS NULL) = (l.filed_code IS NULL)
                    AND (NOT l.tracked OR l.now_code IS NOT DISTINCT FROM l.filed_code))
           -- Lines that cannot be matched.
           OR COUNT(l.filed_code) = 0
           OR COUNT(l.filed_code) < (SELECT COUNT(*) FROM invoice_items x
                                     WHERE x.invoice_id = l.invoice_id AND x.line_type = 'product') AS keep,
           EXISTS (SELECT 1 FROM invoice_items x
                   WHERE x.invoice_id = l.invoice_id AND x.line_type = 'shipping') AS ships
    FROM l GROUP BY l.invoice_id
  ), u AS (
    UPDATE purchase_order_items pi
    SET billed_kind = CASE
      WHEN i.keep THEN l.now_kind
      WHEN l.filed_code IS NULL THEN 'delivery'
      -- Shipping bills beside delivery only.
      WHEN l.filed_code = 'J' THEN CASE WHEN i.ships THEN 'delivery' ELSE 'service' END
      -- Jasa filed before kinds existed.
      WHEN l.now_kind = 'service' AND NOT l.tracked THEN 'service'
      ELSE 'goods' END
    FROM l JOIN i ON i.invoice_id = l.invoice_id
    WHERE pi.id = l.id
    RETURNING pi.billed_kind <> l.now_kind AS changed
  )
  SELECT COUNT(*), COUNT(*) FILTER (WHERE changed) INTO v_all, v_changed FROM u;
  RAISE NOTICE '% billed PO lines keep their kind, % of them differ from the product today.', v_all, v_changed;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_po_billed_lines(p_po_id bigint)
 RETURNS TABLE(line_id bigint, goods_or_service text)
 LANGUAGE sql
 STABLE
AS $function$
  WITH l AS (
    SELECT pi.id, pi.subtotal,
           CASE WHEN pi.item_type = 'shipping' THEN 'delivery'
                ELSE COALESCE(pi.billed_kind, it.kind, 'goods') END AS kind
    FROM purchase_order_items pi
    LEFT JOIN items it ON it.id = pi.offered_item_id
    WHERE pi.po_id = p_po_id
  )
  -- Delivery bills only on its own.
  SELECT l.id, CASE l.kind WHEN 'goods' THEN 'B' ELSE 'J' END
  FROM l
  WHERE l.kind <> 'delivery'
     OR NOT EXISTS (SELECT 1 FROM l o WHERE o.kind <> 'delivery' AND o.subtotal > 0);
$function$
;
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
    SELECT c.*, COALESCE(pi.billed_kind, it.kind, 'goods') = 'goods' AS goods
    FROM fn_po_line_coverage(p_po_id) c
    JOIN purchase_order_items pi ON pi.id = c.line_id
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
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_create_invoice(p_po_id bigint, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_inv_id        BIGINT;
  v_inv_no        TEXT;
  v_quotation_id  BIGINT;
  v_company_id    BIGINT;
  v_dpp           NUMERIC(15,2);
  v_disc          NUMERIC(15,2);
  v_replaces_id   BIGINT;
  v_ppn_on        BOOLEAN;
  v_ship_ppn      BOOLEAN;
  v_terms         TEXT;
  v_ref           TEXT;
  v_dn            TEXT;
  v_base          TEXT;
  v_prior         INTEGER;
  v_steps         JSONB;
BEGIN
  -- A cancelled invoice is void, so only a live one makes this a no-op.
  SELECT id INTO v_inv_id FROM invoices
  WHERE po_id = p_po_id AND status <> 'cancelled';
  IF v_inv_id IS NOT NULL THEN
    RETURN v_inv_id;
  END IF;

  SELECT quotation_id, company_client_id, ppn_enabled, shipping_ppn,
         NULLIF(btrim(payment_terms), ''), NULLIF(btrim(client_ref_no), ''), fn_po_discount_steps(id)
  INTO v_quotation_id, v_company_id, v_ppn_on, v_ship_ppn, v_terms, v_ref, v_steps
  FROM purchase_orders WHERE id = p_po_id;

  IF v_quotation_id IS NULL THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  -- The newest cancelled invoice nothing replaces yet is the one corrected.
  SELECT c.id INTO v_replaces_id
  FROM invoices c
  WHERE c.po_id = p_po_id
    AND c.status = 'cancelled'
    AND NOT EXISTS (SELECT 1 FROM invoices r WHERE r.replaces_invoice_id = c.id)
  ORDER BY c.id DESC
  LIMIT 1;

  -- Later catalog edits change nothing.
  UPDATE purchase_order_items pi
  SET billed_kind = COALESCE((SELECT i.kind FROM items i WHERE i.id = pi.offered_item_id), 'goods')
  WHERE pi.po_id = p_po_id AND pi.item_type = 'product';

  -- Billed lines only, gross rounded per line.
  SELECT COALESCE(SUM(pi.subtotal), 0),
         COALESCE(SUM(ROUND(pi.qty * pi.selling_price, 2)) - SUM(pi.subtotal), 0)
  INTO v_dpp, v_disc
  FROM purchase_order_items pi
  JOIN fn_po_billed_lines(p_po_id) b ON b.line_id = pi.id;

  -- Shares left out: one nominal step.
  IF v_steps IS NOT NULL AND EXISTS (
    SELECT 1 FROM purchase_order_items pi
    WHERE pi.po_id = p_po_id AND pi.discount_share > 0
      AND pi.id NOT IN (SELECT line_id FROM fn_po_billed_lines(p_po_id))
  ) THEN
    v_steps := CASE WHEN v_disc > 0 THEN jsonb_build_array(jsonb_build_object(
      'kind', 'nominal', 'value', v_disc::text, 'amount', v_disc::text)) END;
  END IF;

  -- An invoice carries its delivery note's number, month and year, so
  -- DN-00071/GNS/X/2026 bills as INV-00071/GNS/X/2026. A Pengganti keeps
  -- the number it replaces plus Rev.n, n counting the invoices before it.
  IF v_replaces_id IS NOT NULL THEN
    SELECT regexp_replace(invoice_no, ' Rev\.[0-9]+$', '') INTO v_base
    FROM invoices WHERE id = v_replaces_id;
    SELECT count(*) INTO v_prior FROM invoices WHERE po_id = p_po_id;
    v_inv_no := v_base || ' Rev.' || v_prior;
  ELSE
    SELECT delivery_note_number INTO v_dn FROM purchase_orders WHERE id = p_po_id;
    -- Both callers stamp the note before billing.
    IF v_dn IS NULL THEN
      RAISE EXCEPTION 'PO ini belum memiliki nomor surat jalan, sehingga invoice tidak dapat diterbitkan.'
        USING ERRCODE = 'P0012';
    END IF;
    -- A note in an older format draws from the DN counter, so no
    -- later note can bill under the same number.
    IF v_dn !~ '^DN-[0-9]{5,}/GNS/[IVX]+/[0-9]{4}$' THEN
      v_dn := fn_next_doc_no('DN');
    END IF;
    v_inv_no := 'INV' || substr(v_dn, 3);
  END IF;

  -- Buyer as now, terms and reference from the PO.
  INSERT INTO invoices (
    invoice_no, quotation_id, po_id, company_client_id,
    buyer_name, buyer_npwp, buyer_address, payment_terms, client_ref_no,
    invoice_date, due_date, subtotal, dpp, total_discount,
    status, faktur_type, replaces_invoice_id, created_by, updated_by, ppn_enabled, shipping_ppn,
    discount_steps
  )
  SELECT
    v_inv_no, v_quotation_id, p_po_id, v_company_id,
    cc.name, cc.npwp, cc.address, v_terms, v_ref,
    CURRENT_DATE, CURRENT_DATE + COALESCE(fn_terms_days(v_terms), 30),
    v_dpp, v_dpp, v_disc,
    'draft',
    CASE WHEN v_replaces_id IS NULL THEN 'Normal' ELSE 'Pengganti' END,
    v_replaces_id,
    p_user_id, p_user_id, v_ppn_on, v_ship_ppn, v_steps
  FROM company_client cc
  WHERE cc.id = v_company_id
  RETURNING id INTO v_inv_id;

  INSERT INTO invoice_items (
    invoice_id, quotation_item_id, line_type, line_number,
    item_name, item_code, offered_item_id, unit_id, unit_code,
    qty, unit_price, gross_unit_price, cost_price, ship_destination, goods_or_service,
    dpp, dpp_nilai_lain, ppn_rate, ppn_amount,
    created_by, updated_by
  )
  SELECT
    v_inv_id, pi.quotation_item_id, pi.item_type, pi.line_number,
    COALESCE(pi.item_name, ''), pi.item_code, pi.offered_item_id, pi.unit_id, u.code,
    pi.qty,
    CASE
      -- Spread share nets per unit.
      WHEN pi.item_type = 'product' AND pi.discount_share IS NOT NULL
        THEN COALESCE(ROUND(pi.subtotal / NULLIF(pi.qty, 0), 2), pi.selling_price)
      WHEN pi.item_type = 'product' THEN pi.selling_price * (1 - pi.discount_pct / 100)
      ELSE pi.selling_price
    END,
    pi.selling_price,
    pi.cost_price,
    pi.ship_destination,
    b.goods_or_service,
    pi.subtotal,
    -- Without PPN the line carries no tax base, rate or PPN.
    CASE WHEN tx.taxed THEN ROUND(pi.subtotal * 11.0 / 12.0, 2) ELSE 0.00 END,
    CASE WHEN tx.taxed THEN 12.00 ELSE 0.00 END,
    CASE WHEN tx.taxed THEN ROUND(ROUND(pi.subtotal * 11.0 / 12.0, 2) * 0.12, 2) ELSE 0.00 END,
    p_user_id, p_user_id
  FROM purchase_order_items pi
  JOIN fn_po_billed_lines(p_po_id) b ON b.line_id = pi.id
  LEFT JOIN units u ON u.id = pi.unit_id
  -- Shipping may be billed without PPN.
  CROSS JOIN LATERAL (
    SELECT v_ppn_on AND (pi.item_type = 'product' OR v_ship_ppn) AS taxed
  ) tx
  ORDER BY pi.line_number;

  -- Header totals are the sum of the per-line rounded values.
  UPDATE invoices inv SET
    dpp_nilai_lain = li.sum_dnl,
    ppn_amount     = li.sum_ppn,
    total          = inv.dpp + li.sum_ppn
  FROM (
    SELECT COALESCE(SUM(dpp_nilai_lain), 0) AS sum_dnl,
           COALESCE(SUM(ppn_amount), 0)     AS sum_ppn
    FROM invoice_items WHERE invoice_id = v_inv_id
  ) li
  WHERE inv.id = v_inv_id;

  RETURN v_inv_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_create_invoice(p_po_id bigint, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_inv_id        BIGINT;
  v_inv_no        TEXT;
  v_quotation_id  BIGINT;
  v_company_id    BIGINT;
  v_dpp           NUMERIC(15,2);
  v_disc          NUMERIC(15,2);
  v_replaces_id   BIGINT;
  v_ppn_on        BOOLEAN;
  v_ship_ppn      BOOLEAN;
  v_terms         TEXT;
  v_ref           TEXT;
  v_dn            TEXT;
  v_base          TEXT;
  v_prior         INTEGER;
  v_steps         JSONB;
BEGIN
  -- A cancelled invoice is void, so only a live one makes this a no-op.
  SELECT id INTO v_inv_id FROM invoices
  WHERE po_id = p_po_id AND status <> 'cancelled';
  IF v_inv_id IS NOT NULL THEN
    RETURN v_inv_id;
  END IF;

  SELECT quotation_id, company_client_id, ppn_enabled, shipping_ppn,
         NULLIF(btrim(payment_terms), ''), NULLIF(btrim(client_ref_no), ''), fn_po_discount_steps(id)
  INTO v_quotation_id, v_company_id, v_ppn_on, v_ship_ppn, v_terms, v_ref, v_steps
  FROM purchase_orders WHERE id = p_po_id;

  IF v_quotation_id IS NULL THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  -- The newest cancelled invoice nothing replaces yet is the one corrected.
  SELECT c.id INTO v_replaces_id
  FROM invoices c
  WHERE c.po_id = p_po_id
    AND c.status = 'cancelled'
    AND NOT EXISTS (SELECT 1 FROM invoices r WHERE r.replaces_invoice_id = c.id)
  ORDER BY c.id DESC
  LIMIT 1;

  -- Billed lines only, gross rounded per line.
  SELECT COALESCE(SUM(pi.subtotal), 0),
         COALESCE(SUM(ROUND(pi.qty * pi.selling_price, 2)) - SUM(pi.subtotal), 0)
  INTO v_dpp, v_disc
  FROM purchase_order_items pi
  JOIN fn_po_billed_lines(p_po_id) b ON b.line_id = pi.id;

  -- Shares left out: one nominal step.
  IF v_steps IS NOT NULL AND EXISTS (
    SELECT 1 FROM purchase_order_items pi
    WHERE pi.po_id = p_po_id AND pi.discount_share > 0
      AND pi.id NOT IN (SELECT line_id FROM fn_po_billed_lines(p_po_id))
  ) THEN
    v_steps := CASE WHEN v_disc > 0 THEN jsonb_build_array(jsonb_build_object(
      'kind', 'nominal', 'value', v_disc::text, 'amount', v_disc::text)) END;
  END IF;

  -- An invoice carries its delivery note's number, month and year, so
  -- DN-00071/GNS/X/2026 bills as INV-00071/GNS/X/2026. A Pengganti keeps
  -- the number it replaces plus Rev.n, n counting the invoices before it.
  IF v_replaces_id IS NOT NULL THEN
    SELECT regexp_replace(invoice_no, ' Rev\.[0-9]+$', '') INTO v_base
    FROM invoices WHERE id = v_replaces_id;
    SELECT count(*) INTO v_prior FROM invoices WHERE po_id = p_po_id;
    v_inv_no := v_base || ' Rev.' || v_prior;
  ELSE
    SELECT delivery_note_number INTO v_dn FROM purchase_orders WHERE id = p_po_id;
    -- Both callers stamp the note before billing.
    IF v_dn IS NULL THEN
      RAISE EXCEPTION 'PO ini belum memiliki nomor surat jalan, sehingga invoice tidak dapat diterbitkan.'
        USING ERRCODE = 'P0012';
    END IF;
    -- A note in an older format draws from the DN counter, so no
    -- later note can bill under the same number.
    IF v_dn !~ '^DN-[0-9]{5,}/GNS/[IVX]+/[0-9]{4}$' THEN
      v_dn := fn_next_doc_no('DN');
    END IF;
    v_inv_no := 'INV' || substr(v_dn, 3);
  END IF;

  -- Buyer as now, terms and reference from the PO.
  INSERT INTO invoices (
    invoice_no, quotation_id, po_id, company_client_id,
    buyer_name, buyer_npwp, buyer_address, payment_terms, client_ref_no,
    invoice_date, due_date, subtotal, dpp, total_discount,
    status, faktur_type, replaces_invoice_id, created_by, updated_by, ppn_enabled, shipping_ppn,
    discount_steps
  )
  SELECT
    v_inv_no, v_quotation_id, p_po_id, v_company_id,
    cc.name, cc.npwp, cc.address, v_terms, v_ref,
    CURRENT_DATE, CURRENT_DATE + COALESCE(fn_terms_days(v_terms), 30),
    v_dpp, v_dpp, v_disc,
    'draft',
    CASE WHEN v_replaces_id IS NULL THEN 'Normal' ELSE 'Pengganti' END,
    v_replaces_id,
    p_user_id, p_user_id, v_ppn_on, v_ship_ppn, v_steps
  FROM company_client cc
  WHERE cc.id = v_company_id
  RETURNING id INTO v_inv_id;

  INSERT INTO invoice_items (
    invoice_id, quotation_item_id, line_type, line_number,
    item_name, item_code, offered_item_id, unit_id, unit_code,
    qty, unit_price, gross_unit_price, cost_price, ship_destination, goods_or_service,
    dpp, dpp_nilai_lain, ppn_rate, ppn_amount,
    created_by, updated_by
  )
  SELECT
    v_inv_id, pi.quotation_item_id, pi.item_type, pi.line_number,
    COALESCE(pi.item_name, ''), pi.item_code, pi.offered_item_id, pi.unit_id, u.code,
    pi.qty,
    CASE
      -- Spread share nets per unit.
      WHEN pi.item_type = 'product' AND pi.discount_share IS NOT NULL
        THEN COALESCE(ROUND(pi.subtotal / NULLIF(pi.qty, 0), 2), pi.selling_price)
      WHEN pi.item_type = 'product' THEN pi.selling_price * (1 - pi.discount_pct / 100)
      ELSE pi.selling_price
    END,
    pi.selling_price,
    pi.cost_price,
    pi.ship_destination,
    b.goods_or_service,
    pi.subtotal,
    -- Without PPN the line carries no tax base, rate or PPN.
    CASE WHEN tx.taxed THEN ROUND(pi.subtotal * 11.0 / 12.0, 2) ELSE 0.00 END,
    CASE WHEN tx.taxed THEN 12.00 ELSE 0.00 END,
    CASE WHEN tx.taxed THEN ROUND(ROUND(pi.subtotal * 11.0 / 12.0, 2) * 0.12, 2) ELSE 0.00 END,
    p_user_id, p_user_id
  FROM purchase_order_items pi
  JOIN fn_po_billed_lines(p_po_id) b ON b.line_id = pi.id
  LEFT JOIN units u ON u.id = pi.unit_id
  -- Shipping may be billed without PPN.
  CROSS JOIN LATERAL (
    SELECT v_ppn_on AND (pi.item_type = 'product' OR v_ship_ppn) AS taxed
  ) tx
  ORDER BY pi.line_number;

  -- Header totals are the sum of the per-line rounded values.
  UPDATE invoices inv SET
    dpp_nilai_lain = li.sum_dnl,
    ppn_amount     = li.sum_ppn,
    total          = inv.dpp + li.sum_ppn
  FROM (
    SELECT COALESCE(SUM(dpp_nilai_lain), 0) AS sum_dnl,
           COALESCE(SUM(ppn_amount), 0)     AS sum_ppn
    FROM invoice_items WHERE invoice_id = v_inv_id
  ) li
  WHERE inv.id = v_inv_id;

  RETURN v_inv_id;
END;
$function$
;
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
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_po_billed_lines(p_po_id bigint)
 RETURNS TABLE(line_id bigint, goods_or_service text)
 LANGUAGE sql
 STABLE
AS $function$
  WITH l AS (
    SELECT pi.id, pi.subtotal,
           CASE WHEN pi.item_type = 'shipping' THEN 'delivery'
                ELSE COALESCE(it.kind, 'goods') END AS kind
    FROM purchase_order_items pi
    LEFT JOIN items it ON it.id = pi.offered_item_id
    WHERE pi.po_id = p_po_id
  )
  -- Delivery bills only on its own.
  SELECT l.id, CASE l.kind WHEN 'goods' THEN 'B' ELSE 'J' END
  FROM l
  WHERE l.kind <> 'delivery'
     OR NOT EXISTS (SELECT 1 FROM l o WHERE o.kind <> 'delivery' AND o.subtotal > 0);
$function$
;
-- +goose StatementEnd

ALTER TABLE purchase_order_items DROP COLUMN billed_kind;
