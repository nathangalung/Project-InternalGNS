-- +goose Up
-- Product discount as ordered steps.
-- NULL steps keep percent mode.
ALTER TABLE quotations ADD COLUMN discount_steps JSONB,
  ADD CONSTRAINT chk_quotations_discount_steps
  CHECK (discount_steps IS NULL OR (jsonb_typeof(discount_steps) = 'array' AND discount_pct = 0));
ALTER TABLE purchase_orders ADD COLUMN discount_steps JSONB,
  ADD CONSTRAINT chk_purchase_orders_discount_steps
  CHECK (discount_steps IS NULL OR (jsonb_typeof(discount_steps) = 'array' AND discount_pct = 0));
-- Invoice keeps its billed steps.
ALTER TABLE invoices ADD COLUMN discount_steps JSONB;

-- Line share of stacked discount.
ALTER TABLE quotation_items ADD COLUMN discount_share NUMERIC(15,2);
ALTER TABLE quotation_items ALTER COLUMN discount_amount SET EXPRESSION AS (CASE
    WHEN item_type = 'product' AND discount_share IS NOT NULL THEN discount_share
    WHEN item_type = 'product' THEN qty * selling_price * (discount_pct / 100)
    ELSE 0
  END);
ALTER TABLE quotation_items ALTER COLUMN subtotal SET EXPRESSION AS (CASE
    WHEN item_type = 'product' AND discount_share IS NOT NULL THEN qty * selling_price - discount_share
    WHEN item_type = 'product' THEN qty * selling_price * (1 - discount_pct / 100)
    ELSE qty * selling_price
  END);
ALTER TABLE purchase_order_items ADD COLUMN discount_share NUMERIC(15,2);
ALTER TABLE purchase_order_items ALTER COLUMN discount_amount SET EXPRESSION AS (CASE
    WHEN item_type = 'product' AND discount_share IS NOT NULL THEN discount_share
    WHEN item_type = 'product' THEN qty * selling_price * (discount_pct / 100)
    ELSE 0
  END);
ALTER TABLE purchase_order_items ALTER COLUMN subtotal SET EXPRESSION AS (CASE
    WHEN item_type = 'product' AND discount_share IS NOT NULL THEN qty * selling_price - discount_share
    WHEN item_type = 'product' THEN qty * selling_price * (1 - discount_pct / 100)
    ELSE qty * selling_price
  END);

DROP FUNCTION fn_create_quotation(bigint,bigint,text,text,text,integer,numeric,text,integer,numeric,jsonb,bigint,text,text,boolean,boolean);
DROP FUNCTION fn_update_quotation_versioned(bigint,integer,text,text,text,integer,numeric,text,integer,numeric,jsonb,bigint,text,boolean,boolean);
DROP FUNCTION fn_update_quotation(bigint,text,text,text,integer,numeric,text,integer,numeric,jsonb,bigint,text,boolean,boolean);
DROP FUNCTION fn_quotation_update_header(bigint,text,text,text,integer,numeric,text,integer,numeric,text,bigint,boolean,boolean);
DROP FUNCTION fn_update_po_items_versioned(bigint,integer,bigint,numeric,text,text,integer,numeric,jsonb,boolean,boolean,text,text);
DROP FUNCTION fn_update_po_items(bigint,bigint,numeric,text,text,integer,numeric,jsonb,boolean,boolean,text,text);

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
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_discount_steps_norm(p_steps jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_step  JSONB;
  v_i     INTEGER := 0;
  v_kind  TEXT;
  v_text  TEXT;
  v_value NUMERIC;
  v_out   JSONB := '[]'::jsonb;
BEGIN
  IF p_steps IS NULL OR jsonb_typeof(p_steps) = 'null' THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(p_steps) <> 'array' OR jsonb_array_length(p_steps) NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'Diskon berisi 1 sampai 10 langkah.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  FOR v_step IN SELECT e FROM jsonb_array_elements(p_steps) AS e LOOP
    v_kind := v_step->>'kind';
    v_text := btrim(v_step->>'value');
    -- Two decimals, never negative.
    v_value := CASE WHEN v_text ~ '^[0-9]{1,13}(\.[0-9]{1,2})?$' THEN v_text::numeric END;
    IF v_kind = 'pct' AND NOT COALESCE(v_value > 0 AND v_value <= 100, FALSE) THEN
      RAISE EXCEPTION 'Diskon persen harus lebih dari 0 sampai 100 dengan paling banyak dua desimal.'
        USING ERRCODE = 'P0014', COLUMN = format('discountSteps[%s].value', v_i);
    ELSIF v_kind = 'nominal' AND NOT COALESCE(v_value > 0, FALSE) THEN
      RAISE EXCEPTION 'Diskon nominal harus lebih dari 0 dengan paling banyak dua desimal.'
        USING ERRCODE = 'P0014', COLUMN = format('discountSteps[%s].value', v_i);
    ELSIF v_kind IS DISTINCT FROM 'pct' AND v_kind IS DISTINCT FROM 'nominal' THEN
      RAISE EXCEPTION 'Jenis diskon harus persen atau nominal.'
        USING ERRCODE = 'P0014', COLUMN = format('discountSteps[%s].kind', v_i);
    END IF;
    v_out := v_out || jsonb_build_object('kind', v_kind, 'value', v_value);
    v_i := v_i + 1;
  END LOOP;
  RETURN v_out;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_discount_steps_apply(p_steps jsonb, p_gross numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_step  JSONB;
  v_base  NUMERIC := p_gross;
  v_value NUMERIC;
  v_amt   NUMERIC;
  v_out   JSONB := '[]'::jsonb;
BEGIN
  IF p_steps IS NULL OR jsonb_typeof(p_steps) = 'null' THEN
    RETURN NULL;
  END IF;
  -- Each step cuts the rest.
  FOR v_step IN SELECT e FROM jsonb_array_elements(fn_discount_steps_norm(p_steps)) AS e LOOP
    v_value := (v_step->>'value')::numeric;
    v_amt := CASE WHEN v_step->>'kind' = 'pct' THEN ROUND(v_base * v_value / 100, 2) ELSE v_value END;
    v_base := v_base - v_amt;
    v_out := v_out || jsonb_build_object('kind', v_step->>'kind',
      'value', v_value::numeric(15,2)::text, 'amount', v_amt::numeric(15,2)::text);
  END LOOP;
  IF v_base < 0 THEN
    RAISE EXCEPTION 'Total diskon melebihi total harga produk. Kurangi diskon atau ubah baris produk.'
      USING ERRCODE = 'P0014', COLUMN = 'discountSteps';
  END IF;
  RETURN v_out;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_discount_steps(p_quotation_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  -- Step amounts on offered gross.
  SELECT fn_discount_steps_apply(q.discount_steps, (
    SELECT COALESCE(SUM(CASE WHEN qi.is_available THEN ROUND(qi.qty * qi.selling_price, 2) ELSE 0 END), 0)
    FROM quotation_items qi
    WHERE qi.quotation_id = q.id AND qi.item_type = 'product'))
  FROM quotations q WHERE q.id = p_quotation_id;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_po_discount_steps(p_po_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  -- Step amounts on offered gross.
  SELECT fn_discount_steps_apply(po.discount_steps, (
    SELECT COALESCE(SUM(CASE WHEN pi.is_available THEN ROUND(pi.qty * pi.selling_price, 2) ELSE 0 END), 0)
    FROM purchase_order_items pi
    WHERE pi.po_id = po.id AND pi.item_type = 'product'))
  FROM purchase_orders po WHERE po.id = p_po_id;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_spread_discount(p_quotation_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_total NUMERIC(15,2);
  v_ids   BIGINT[];
  v_gross NUMERIC[];
BEGIN
  SELECT (SELECT SUM((s->>'amount')::numeric) FROM jsonb_array_elements(fn_quotation_discount_steps(p_quotation_id)) AS s)
  INTO v_total;
  IF v_total IS NULL THEN
    UPDATE quotation_items SET discount_share = NULL
    WHERE quotation_id = p_quotation_id AND discount_share IS NOT NULL;
    RETURN;
  END IF;
  -- Unoffered lines take none.
  SELECT COALESCE(array_agg(id ORDER BY line_number, id), '{}'),
         COALESCE(array_agg(CASE WHEN is_available THEN ROUND(qty * selling_price, 2) ELSE 0 END
                            ORDER BY line_number, id), '{}')
  INTO v_ids, v_gross
  FROM quotation_items
  WHERE quotation_id = p_quotation_id AND item_type = 'product';
  UPDATE quotation_items qi SET discount_share = s.share
  FROM unnest(v_ids, fn_discount_shares(v_total, v_gross)) AS s(id, share)
  WHERE qi.id = s.id AND qi.discount_share IS DISTINCT FROM s.share;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_po_spread_discount(p_po_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_total NUMERIC(15,2);
  v_ids   BIGINT[];
  v_gross NUMERIC[];
BEGIN
  SELECT (SELECT SUM((s->>'amount')::numeric) FROM jsonb_array_elements(fn_po_discount_steps(p_po_id)) AS s)
  INTO v_total;
  IF v_total IS NULL THEN
    UPDATE purchase_order_items SET discount_share = NULL
    WHERE po_id = p_po_id AND discount_share IS NOT NULL;
    RETURN;
  END IF;
  -- Unoffered lines take none.
  SELECT COALESCE(array_agg(id ORDER BY line_number, id), '{}'),
         COALESCE(array_agg(CASE WHEN is_available THEN ROUND(qty * selling_price, 2) ELSE 0 END
                            ORDER BY line_number, id), '{}')
  INTO v_ids, v_gross
  FROM purchase_order_items
  WHERE po_id = p_po_id AND item_type = 'product';
  UPDATE purchase_order_items qi SET discount_share = s.share
  FROM unnest(v_ids, fn_discount_shares(v_total, v_gross)) AS s(id, share)
  WHERE qi.id = s.id AND qi.discount_share IS DISTINCT FROM s.share;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_recompute_quotation_totals(p_quotation_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_pct          NUMERIC(5,2);
  v_line         RECORD;
  v_net          NUMERIC(15,2);
  v_total_produk NUMERIC(15,2) := 0;
  v_total        NUMERIC(15,2) := 0;
  v_total_disc   NUMERIC(15,2) := 0;
  v_dpp          NUMERIC(15,2) := 0;
  v_ppn          NUMERIC(15,2) := 0;
  v_ppn_on       BOOLEAN;
  v_ship_ppn     BOOLEAN;
BEGIN
  -- Spread stacked discount first.
  PERFORM fn_quotation_spread_discount(p_quotation_id);
  SELECT discount_pct, ppn_enabled, shipping_ppn INTO v_pct, v_ppn_on, v_ship_ppn
  FROM quotations WHERE id = p_quotation_id;
  -- Same accumulation as fn_create_quotation, so the header matches it.
  FOR v_line IN
    SELECT item_type, qty, selling_price, discount_share FROM quotation_items
    WHERE quotation_id = p_quotation_id ORDER BY line_number
  LOOP
    IF v_line.item_type = 'product' THEN
      v_net          := COALESCE(ROUND(v_line.qty * v_line.selling_price, 2) - v_line.discount_share,
                                 ROUND(v_line.qty * v_line.selling_price * (1 - v_pct / 100), 2));
      v_total        := v_total + (v_line.qty * v_line.selling_price);
      v_total_produk := v_total_produk + (v_line.qty * v_line.selling_price);
      v_total_disc   := v_total_disc
                        + ROUND(v_line.qty * v_line.selling_price, 2)
                        - v_net;
    ELSIF v_line.selling_price > 0 THEN
      v_net   := v_line.selling_price;
      v_total := v_total + v_net;
    ELSE
      v_net := 0;
    END IF;
    -- Untaxed shipping is charged without a tax base.
    IF v_line.item_type = 'product' OR v_ship_ppn THEN
      v_dpp := v_dpp + fn_line_dpp(v_net);
      v_ppn := v_ppn + fn_line_ppn(v_net);
    END IF;
  END LOOP;

  -- Without PPN there is no tax base either.
  IF NOT v_ppn_on THEN
    v_dpp := 0;
    v_ppn := 0;
  END IF;

  UPDATE quotations
  SET total_produk   = v_total_produk,
      total          = v_total,
      total_discount = v_total_disc,
      dpp_nilai_lain = v_dpp,
      ppn_amount     = v_ppn,
      grand_total    = v_total - v_total_disc + v_ppn
  WHERE id = p_quotation_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_create_quotation(p_company_client_id bigint, p_contact_id bigint, p_client_ref_no text, p_vessel_name text, p_payment_terms text, p_validity_days integer, p_discount_pct numeric, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_created_by bigint, p_notes text DEFAULT NULL::text, p_status text DEFAULT 'draft'::text, p_ppn_enabled boolean DEFAULT true, p_shipping_ppn boolean DEFAULT true, p_discount_steps jsonb DEFAULT NULL::jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_quotation_id        BIGINT;
  v_quotation_no        TEXT;
  v_company_name        VARCHAR;
  v_contact_name        VARCHAR;
  v_item                JSONB;
  v_line_no             SMALLINT := 0;
  v_total_produk        NUMERIC(15,2) := 0;
  v_total               NUMERIC(15,2) := 0;
  v_total_discount      NUMERIC(15,2) := 0;
  v_qty                 NUMERIC(12,2);
  v_selling_price       NUMERIC(15,2);
  v_pct                 NUMERIC(5,2);
  v_line                NUMERIC(15,2);
  v_dpp                 NUMERIC(15,2) := 0;
  v_ppn                 NUMERIC(15,2) := 0;
BEGIN
  -- 1. Validation
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Quotation harus memiliki minimal satu baris.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100. Nilai yang dikirim %.', p_discount_pct
      USING ERRCODE = 'P0014';
  END IF;

  -- Number first, before any lock.
  -- The counter row is then the first lock this transaction takes, so the
  -- line preparation (fn_link_vendor_item, trg_fn_sync_vendor_cost) never
  -- holds a row another creator needs while it waits for the counter. A
  -- refused quotation rolls the number back with it.
  v_quotation_no := fn_next_doc_no('Q');

  -- The pct the lines inherit, at column scale.
  p_discount_steps := fn_discount_steps_norm(p_discount_steps);
  v_pct := CASE WHEN p_discount_steps IS NULL THEN p_discount_pct ELSE 0 END;

  -- 2. Snapshot company_client_name + contact_name
  SELECT name INTO v_company_name
  FROM company_client WHERE id = p_company_client_id AND is_active = TRUE;

  IF v_company_name IS NULL THEN
    RAISE EXCEPTION 'Klien tidak ditemukan atau sudah nonaktif. Pilih klien lain.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_contact_id IS NOT NULL THEN
    SELECT name INTO v_contact_name
    FROM company_contacts
    WHERE id = p_contact_id AND company_id = p_company_client_id AND is_active = TRUE;

    IF v_contact_name IS NULL THEN
      RAISE EXCEPTION 'Narahubung tidak ditemukan, sudah nonaktif, atau bukan milik klien ini.'
        USING ERRCODE = 'P0014';
    END IF;
  END IF;

  -- Lines are prepared after the client checks, as fn_update_quotation
  -- prepares them after its row lock and status checks.
  p_items := fn_prepare_quotation_lines(p_items, p_created_by);

  -- 3. Pre-calculate totals. The discount is gross minus net per line, as
  -- quotation_items.subtotal and v_po_totals round them, so the header
  -- subtotal is the sum of the line subtotals. DPP and PPN are rounded per
  -- line and summed, as v_po_totals and fn_create_invoice do.
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_item->>'qty')::NUMERIC(12,2);
    v_selling_price := (v_item->>'selling_price')::NUMERIC(15,2);
    v_line := ROUND(v_qty * v_selling_price * (1 - v_pct / 100), 2);

    v_total          := v_total + (v_qty * v_selling_price);
    v_total_produk   := v_total_produk + (v_qty * v_selling_price);
    v_total_discount := v_total_discount
                        + ROUND(v_qty * v_selling_price, 2)
                        - v_line;
    v_dpp            := v_dpp + fn_line_dpp(v_line);
    v_ppn            := v_ppn + fn_line_ppn(v_line);
  END LOOP;

  IF p_shipping_cost IS NOT NULL AND p_shipping_cost > 0 THEN
    v_total := v_total + p_shipping_cost;
    v_dpp   := v_dpp + fn_line_dpp(p_shipping_cost);
    v_ppn   := v_ppn + fn_line_ppn(p_shipping_cost);
  END IF;

  -- 5. INSERT header
  INSERT INTO quotations (
    quotation_no, version, company_client_id, company_client_name,
    contact_id, contact_name,
    client_ref_no, vessel_name, status,
    payment_terms, validity_days, discount_pct, discount_steps,
    total_produk, total, total_discount,
    dpp_nilai_lain, ppn_amount, grand_total,
    notes, created_by, updated_by, ppn_enabled, shipping_ppn
  ) VALUES (
    v_quotation_no, 1, p_company_client_id, v_company_name,
    p_contact_id, v_contact_name,
    p_client_ref_no, p_vessel_name, p_status,
    p_payment_terms, p_validity_days, v_pct, p_discount_steps,
    v_total_produk, v_total, v_total_discount,
    v_dpp, v_ppn, v_total - v_total_discount + v_ppn,
    p_notes, p_created_by, p_created_by, p_ppn_enabled, p_shipping_ppn
  ) RETURNING id INTO v_quotation_id;

  -- 6. INSERT product items
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_line_no := v_line_no + 1;
    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_item_id, requested_impa, requested_name,
      offered_item_id, vendor_product_id,
      qty, unit_id, selling_price, cost_price,
      is_available, ship_destination, due_date,
      update_vendor_price, created_by, updated_by
    ) VALUES (
      v_quotation_id,
      v_line_no,
      'product',
      NULLIF((v_item->>'requested_item_id'),'')::BIGINT,
      v_item->>'requested_impa',
      v_item->>'requested_name',
      NULLIF((v_item->>'offered_item_id'),'')::BIGINT,
      NULLIF((v_item->>'vendor_product_id'),'')::BIGINT,
      (v_item->>'qty')::NUMERIC(12,2),
      (v_item->>'unit_id')::SMALLINT,
      (v_item->>'selling_price')::NUMERIC(15,2),
      NULLIF((v_item->>'cost_price'),'')::NUMERIC(15,2),
      COALESCE((v_item->>'is_available')::BOOLEAN, TRUE),
      v_item->>'ship_destination',
      NULLIF((v_item->>'due_date'),'')::DATE,
      COALESCE((v_item->>'update_vendor_price')::BOOLEAN, FALSE),
      p_created_by, p_created_by
    );
  END LOOP;

  -- 7. INSERT shipping line
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    v_line_no := v_line_no + 1;
    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_name,
      qty, unit_id, selling_price,
      ship_destination, shipping_days,
      created_by, updated_by
    ) VALUES (
      v_quotation_id,
      v_line_no,
      'shipping',
      'SHIPPING' || COALESCE(' - ' || p_shipping_address, ''),
      1,
      (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
      COALESCE(p_shipping_cost, 0),
      p_shipping_address,
      p_shipping_days,
      p_created_by, p_created_by
    );
  END IF;

  PERFORM fn_recompute_quotation_totals(v_quotation_id);

  -- Created past draft, it is filed.
  IF p_status <> 'draft' THEN
    PERFORM fn_freeze_quotation_offer(v_quotation_id);
  END IF;

  RETURN v_quotation_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_update_quotation(p_id bigint, p_client_ref_no text, p_vessel_name text, p_payment_terms text, p_validity_days integer, p_discount_pct numeric, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_user_id bigint, p_notes text DEFAULT NULL::text, p_ppn_enabled boolean DEFAULT NULL::boolean, p_shipping_ppn boolean DEFAULT NULL::boolean, p_discount_steps jsonb DEFAULT NULL::jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_status        VARCHAR(20);
  v_item          JSONB;
  v_line_no       SMALLINT := 0;
  v_total_produk  NUMERIC(15,2) := 0;
  v_total         NUMERIC(15,2) := 0;
  v_total_disc    NUMERIC(15,2) := 0;
  v_qty           NUMERIC(12,2);
  v_selling_price NUMERIC(15,2);
  v_learn         TEXT;
  v_known         JSONB;
  v_key           TEXT;
  v_left          INT;
  v_pct           NUMERIC(5,2);
  v_line          NUMERIC(15,2);
  v_dpp           NUMERIC(15,2) := 0;
  v_ppn           NUMERIC(15,2) := 0;
BEGIN
  -- 1. Lock + verify status='draft'
  SELECT status INTO v_status
  FROM quotations
  WHERE id = p_id
  FOR UPDATE;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_status != 'draft' THEN
    RAISE EXCEPTION 'Hanya quotation berstatus Draf yang dapat diubah. Status saat ini %.',
      fn_quotation_status_label(v_status)
      USING ERRCODE = 'P0013';
  END IF;

  -- A whole save rewrites every line, so nobody else may be mid-edit.
  PERFORM fn_quotation_no_other_editors(p_id, p_user_id);

  -- 2. Validation
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Quotation harus memiliki minimal satu baris.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100. Nilai yang dikirim %.', p_discount_pct
      USING ERRCODE = 'P0014';
  END IF;

  -- Lines are prepared under the row lock, after the status checks, as
  -- the live saves do: fn_link_vendor_item locks vendor_products, so the
  -- quotation row is always taken first.
  p_items := fn_prepare_quotation_lines(p_items, p_user_id);

  -- 3. Pre-calculate totals. The discount is gross minus net per line at
  -- the pct the lines inherit, as quotation_items.subtotal and v_po_totals
  -- round them, so the header subtotal is the sum of the line subtotals.
  -- DPP and PPN are rounded per line and summed, as v_po_totals and
  -- fn_create_invoice do.
  p_discount_steps := fn_discount_steps_norm(p_discount_steps);
  v_pct := CASE WHEN p_discount_steps IS NULL THEN p_discount_pct ELSE 0 END;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_item->>'qty')::NUMERIC(12,2);
    v_selling_price := (v_item->>'selling_price')::NUMERIC(15,2);
    v_line         := ROUND(v_qty * v_selling_price * (1 - v_pct / 100), 2);
    v_total        := v_total + (v_qty * v_selling_price);
    v_total_produk := v_total_produk + (v_qty * v_selling_price);
    v_total_disc   := v_total_disc
                      + ROUND(v_qty * v_selling_price, 2)
                      - v_line;
    v_dpp          := v_dpp + fn_line_dpp(v_line);
    v_ppn          := v_ppn + fn_line_ppn(v_line);
  END LOOP;

  IF p_shipping_cost IS NOT NULL AND p_shipping_cost > 0 THEN
    v_total := v_total + p_shipping_cost;
    v_dpp   := v_dpp + fn_line_dpp(p_shipping_cost);
    v_ppn   := v_ppn + fn_line_ppn(p_shipping_cost);
  END IF;

  -- 4. Count the matches already learned, keyed like trg_learn_match
  -- (item id, then LOWER(TRIM(request text))), so a re-saved line is not
  -- counted again.
  SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_known
  FROM (
    SELECT requested_item_id::TEXT || ':' || LOWER(TRIM(requested_name)) AS k,
           COUNT(*) AS n
    FROM quotation_items
    WHERE quotation_id = p_id
      AND requested_item_id IS NOT NULL
      AND requested_name IS NOT NULL
      AND TRIM(requested_name) != ''
    GROUP BY 1
  ) s;

  -- 5. DELETE existing items.
  -- PO/invoice referencing items will be set NULL via FK ON DELETE SET NULL.
  -- Since status='draft', there are usually no PO/invoice yet — safe.
  DELETE FROM quotation_items WHERE quotation_id = p_id;

  -- 6. UPDATE header.
  -- discount_pct UPDATE bypasses trg_protect_quotation_discount because
  -- status='draft' (trigger only blocks when status != 'draft').
  -- trg_cascade_quotation_discount will fire but affect 0 rows
  -- (items already deleted).
  UPDATE quotations
  SET client_ref_no  = p_client_ref_no,
      vessel_name    = p_vessel_name,
      payment_terms  = p_payment_terms,
      validity_days  = p_validity_days,
      discount_pct   = v_pct,
      discount_steps = p_discount_steps,
      total_produk   = v_total_produk,
      total          = v_total,
      total_discount = v_total_disc,
      dpp_nilai_lain = v_dpp,
      ppn_amount     = v_ppn,
      grand_total    = v_total - v_total_disc + v_ppn,
      notes          = p_notes,
      ppn_enabled    = COALESCE(p_ppn_enabled, ppn_enabled),
      shipping_ppn   = COALESCE(p_shipping_ppn, shipping_ppn),
      updated_by     = p_user_id
  WHERE id = p_id;

  -- 7. INSERT product items (trigger inherit discount_pct fires BEFORE INSERT).
  -- Each line whose match was already on the draft uses up one known
  -- occurrence and skips trg_learn_match; the rest learn as on create.
  v_learn := current_setting('gns.learn_match', true);
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_line_no := v_line_no + 1;
    v_key := (NULLIF((v_item->>'requested_item_id'),'')::BIGINT)::TEXT
             || ':' || LOWER(TRIM(v_item->>'requested_name'));
    v_left := COALESCE((v_known->>v_key)::INT, 0);
    IF v_left > 0 THEN
      v_known := jsonb_set(v_known, ARRAY[v_key], to_jsonb(v_left - 1));
      PERFORM set_config('gns.learn_match', 'off', true);
    ELSE
      PERFORM set_config('gns.learn_match', COALESCE(v_learn, ''), true);
    END IF;

    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_item_id, requested_impa, requested_name,
      offered_item_id, vendor_product_id,
      qty, unit_id, selling_price, cost_price,
      is_available, ship_destination, due_date,
      update_vendor_price, created_by, updated_by
    ) VALUES (
      p_id,
      v_line_no,
      'product',
      NULLIF((v_item->>'requested_item_id'),'')::BIGINT,
      v_item->>'requested_impa',
      v_item->>'requested_name',
      NULLIF((v_item->>'offered_item_id'),'')::BIGINT,
      NULLIF((v_item->>'vendor_product_id'),'')::BIGINT,
      (v_item->>'qty')::NUMERIC(12,2),
      (v_item->>'unit_id')::SMALLINT,
      (v_item->>'selling_price')::NUMERIC(15,2),
      NULLIF((v_item->>'cost_price'),'')::NUMERIC(15,2),
      COALESCE((v_item->>'is_available')::BOOLEAN, TRUE),
      v_item->>'ship_destination',
      NULLIF((v_item->>'due_date'),'')::DATE,
      COALESCE((v_item->>'update_vendor_price')::BOOLEAN, FALSE),
      p_user_id, p_user_id
    );
  END LOOP;
  PERFORM set_config('gns.learn_match', COALESCE(v_learn, ''), true);

  -- 8. INSERT shipping line (if present)
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    v_line_no := v_line_no + 1;
    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_name,
      qty, unit_id, selling_price,
      ship_destination, shipping_days,
      created_by, updated_by
    ) VALUES (
      p_id,
      v_line_no,
      'shipping',
      'SHIPPING' || COALESCE(' - ' || p_shipping_address, ''),
      1,
      (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
      COALESCE(p_shipping_cost, 0),
      p_shipping_address,
      p_shipping_days,
      p_user_id, p_user_id
    );
  END IF;

  -- Line ids changed: line locks point at lines that are gone.
  DELETE FROM quotation_edit_locks WHERE quotation_id = p_id AND part <> 'header';
  PERFORM fn_quotation_notify(p_id, 'lines', NULL, p_user_id);

  PERFORM fn_recompute_quotation_totals(p_id);

  RETURN p_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_update_quotation_versioned(p_id bigint, p_if_match integer, p_client_ref_no text, p_vessel_name text, p_payment_terms text, p_validity_days integer, p_discount_pct numeric, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_user_id bigint, p_notes text DEFAULT NULL::text, p_ppn_enabled boolean DEFAULT NULL::boolean, p_shipping_ppn boolean DEFAULT NULL::boolean, p_discount_steps jsonb DEFAULT NULL::jsonb)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_current INT;
  v_new     INT;
BEGIN
  SELECT row_version INTO v_current
  FROM quotations
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.' USING ERRCODE = 'P0011';
  END IF;

  IF v_current <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;

  PERFORM fn_update_quotation(
    p_id, p_client_ref_no, p_vessel_name, p_payment_terms,
    p_validity_days, p_discount_pct, p_shipping_address,
    p_shipping_days, p_shipping_cost, p_items, p_user_id, p_notes, p_ppn_enabled, p_shipping_ppn,
    p_discount_steps
  );

  SELECT row_version INTO v_new FROM quotations WHERE id = p_id;
  RETURN v_new;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_update_header(p_quotation_id bigint, p_client_ref_no text, p_vessel_name text, p_payment_terms text, p_validity_days integer, p_discount_pct numeric, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_notes text, p_user_id bigint, p_ppn_enabled boolean DEFAULT NULL::boolean, p_shipping_ppn boolean DEFAULT NULL::boolean, p_discount_steps jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_ship_id BIGINT;
  v_next    SMALLINT;
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  PERFORM fn_quotation_part_held(p_quotation_id, 'header', p_user_id);
  IF p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100. Nilai yang dikirim %.', p_discount_pct
      USING ERRCODE = 'P0014';
  END IF;

  -- The discount cascade trigger re-prices every line.
  UPDATE quotations
  SET client_ref_no = p_client_ref_no,
      vessel_name   = p_vessel_name,
      payment_terms = p_payment_terms,
      validity_days = p_validity_days,
      discount_pct  = CASE WHEN fn_discount_steps_norm(p_discount_steps) IS NULL THEN p_discount_pct ELSE 0 END,
      discount_steps = p_discount_steps,
      notes         = p_notes,
      ppn_enabled   = COALESCE(p_ppn_enabled, ppn_enabled),
      shipping_ppn  = COALESCE(p_shipping_ppn, shipping_ppn),
      updated_by    = p_user_id
  WHERE id = p_quotation_id;

  SELECT id INTO v_ship_id FROM quotation_items
  WHERE quotation_id = p_quotation_id AND item_type = 'shipping';
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    IF v_ship_id IS NULL THEN
      SELECT COALESCE(MAX(line_number), 0) + 1 INTO v_next
      FROM quotation_items WHERE quotation_id = p_quotation_id;
      INSERT INTO quotation_items (
        quotation_id, line_number, item_type, requested_name, qty, unit_id, selling_price,
        ship_destination, shipping_days, created_by, updated_by
      ) VALUES (
        p_quotation_id, v_next, 'shipping',
        'SHIPPING' || COALESCE(' - ' || p_shipping_address, ''), 1,
        (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
        COALESCE(p_shipping_cost, 0), p_shipping_address, p_shipping_days,
        p_user_id, p_user_id
      );
    ELSE
      UPDATE quotation_items
      SET requested_name   = 'SHIPPING' || COALESCE(' - ' || p_shipping_address, ''),
          selling_price    = COALESCE(p_shipping_cost, 0),
          ship_destination = p_shipping_address,
          shipping_days    = p_shipping_days,
          updated_by       = p_user_id
      WHERE id = v_ship_id;
    END IF;
  ELSIF v_ship_id IS NOT NULL THEN
    DELETE FROM quotation_items WHERE id = v_ship_id;
  END IF;

  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'header', 'header', p_user_id);
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_revise_quotation(p_quotation_id bigint, p_user_id bigint, p_note text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_orig   quotations%ROWTYPE;
  v_new_id BIGINT;
  v_new_no TEXT;
  v_base   TEXT;
  v_rev    INTEGER;
  v_learn  TEXT;
BEGIN
  SELECT * INTO v_orig
  FROM quotations
  WHERE id = p_quotation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_orig.status <> 'sent' THEN
    RAISE EXCEPTION 'Hanya quotation berstatus Dikirim yang dapat direvisi. Status saat ini %.',
      fn_quotation_status_label(v_orig.status)
      USING ERRCODE = 'P0012';
  END IF;

  -- Version n+1 prints as Rev.n on the base number.
  -- Count every revision, cancelled included, never reuse.
  v_base := regexp_replace(v_orig.quotation_no, ' Rev\.[0-9]+$', '');
  SELECT GREATEST(v_orig.version,
                  COALESCE(MAX(substring(quotation_no FROM ' Rev\.([0-9]+)$')::int), 0) + 1)
  INTO v_rev
  FROM quotations
  WHERE starts_with(quotation_no, v_base || ' Rev.');
  v_new_no := v_base || ' Rev.' || v_rev;

  INSERT INTO quotations (
    quotation_no, version, parent_id,
    company_client_id, company_client_name, contact_id, contact_name,
    client_ref_no, vessel_name, status, notes,
    payment_terms, validity_days, discount_pct, discount_steps,
    total_produk, total, total_discount,
    dpp_nilai_lain, ppn_amount, grand_total,
    created_by, updated_by, ppn_enabled, shipping_ppn
  ) VALUES (
    v_new_no, v_rev + 1, v_orig.id,
    v_orig.company_client_id, v_orig.company_client_name, v_orig.contact_id, v_orig.contact_name,
    v_orig.client_ref_no, v_orig.vessel_name, 'draft', v_orig.notes,
    v_orig.payment_terms, v_orig.validity_days, v_orig.discount_pct, v_orig.discount_steps,
    v_orig.total_produk, v_orig.total, v_orig.total_discount,
    -- The lines are copied as they are, so their tax is too.
    v_orig.dpp_nilai_lain, v_orig.ppn_amount, v_orig.grand_total,
    p_user_id, p_user_id, v_orig.ppn_enabled, v_orig.shipping_ppn
  ) RETURNING id INTO v_new_id;

  UPDATE quotation_status_history
  SET note = 'Revisi dari ' || v_orig.quotation_no
  WHERE quotation_id = v_new_id;

  INSERT INTO quotation_item_requests (
    quotation_id, line_no, request_text, request_impa,
    requested_qty, requested_uom, matched_item_id, match_status,
    source_type, source_ref, notes, reviewed_by, reviewed_at,
    created_by, updated_by
  )
  SELECT v_new_id, r.line_no, r.request_text, r.request_impa,
         r.requested_qty, r.requested_uom, r.matched_item_id, r.match_status,
         r.source_type, r.source_ref, r.notes, r.reviewed_by, r.reviewed_at,
         p_user_id, p_user_id
  FROM quotation_item_requests r
  WHERE r.quotation_id = v_orig.id;

  -- The copy teaches trg_learn_match nothing.
  v_learn := current_setting('gns.learn_match', true);
  PERFORM set_config('gns.learn_match', 'off', true);

  -- Vendor cost sync stays off: the copy quotes no new price.
  -- A retired unit is left out, so the revision asks for a current one.
  INSERT INTO quotation_items (
    quotation_id, line_number, item_type,
    requested_item_id, requested_impa, requested_name,
    offered_item_id, vendor_product_id,
    qty, unit_id, selling_price, cost_price, discount_pct, discount_share,
    is_available, ship_destination, due_date, shipping_days,
    update_vendor_price, request_id, created_by, updated_by
  )
  SELECT v_new_id, qi.line_number, qi.item_type,
         qi.requested_item_id, qi.requested_impa, qi.requested_name,
         qi.offered_item_id, qi.vendor_product_id,
         qi.qty, u.id, qi.selling_price, qi.cost_price, qi.discount_pct, qi.discount_share,
         qi.is_available, qi.ship_destination, qi.due_date, qi.shipping_days,
         FALSE, nr.id, p_user_id, p_user_id
  FROM quotation_items qi
  LEFT JOIN units u ON u.id = qi.unit_id AND u.is_active
  LEFT JOIN quotation_item_requests orr ON orr.id = qi.request_id
  LEFT JOIN quotation_item_requests nr
         ON nr.quotation_id = v_new_id AND nr.line_no = orr.line_no
  WHERE qi.quotation_id = v_orig.id
  ORDER BY qi.line_number;

  PERFORM set_config('gns.learn_match', COALESCE(v_learn, ''), true);

  UPDATE quotations
  SET status     = 'revision',
      updated_by = p_user_id
  WHERE id = v_orig.id;

  INSERT INTO quotation_status_history
    (quotation_id, from_status, to_status, note, changed_by)
  VALUES
    (v_orig.id, 'sent', 'revision',
     COALESCE(NULLIF(BTRIM(p_note), ''), 'Direvisi menjadi ' || v_new_no),
     p_user_id);

  RETURN v_new_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_create_purchase_order(p_quotation_id bigint, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_po_id        BIGINT;
  v_company_id   BIGINT;
  v_contact_id   BIGINT;
  v_ppn_on       BOOLEAN;
  v_ship_ppn     BOOLEAN;
  v_terms        TEXT;
  v_ref          TEXT;
  v_steps        JSONB;
BEGIN
  SELECT id INTO v_po_id FROM purchase_orders WHERE quotation_id = p_quotation_id;
  IF v_po_id IS NOT NULL THEN
    RETURN v_po_id;
  END IF;

  SELECT company_client_id, contact_id, ppn_enabled, shipping_ppn,
         NULLIF(btrim(payment_terms), ''), NULLIF(btrim(client_ref_no), ''), discount_steps
  INTO v_company_id, v_contact_id, v_ppn_on, v_ship_ppn, v_terms, v_ref, v_steps
  FROM quotations WHERE id = p_quotation_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  -- po_number is the client's own, entered later.
  INSERT INTO purchase_orders (
    quotation_id, company_client_id, contact_id,
    po_date, status, created_by, updated_by, ppn_enabled, shipping_ppn,
    payment_terms, client_ref_no, discount_steps
  ) VALUES (
    p_quotation_id, v_company_id, v_contact_id,
    CURRENT_DATE, 'PENDING', p_user_id, p_user_id, v_ppn_on, v_ship_ppn,
    v_terms, v_ref, v_steps
  ) RETURNING id INTO v_po_id;

  INSERT INTO purchase_order_items (
    po_id, quotation_item_id, line_number, item_type,
    offered_item_id, vendor_product_id, qty, unit_id, selling_price, cost_price,
    item_name, item_code, ship_destination, shipping_days,
    is_available, created_by, updated_by
  )
  SELECT
    v_po_id, qi.id, qi.line_number, qi.item_type,
    qi.offered_item_id, vp.id, qi.qty, qi.unit_id, qi.selling_price, qi.cost_price,
    -- What the client accepted, frozen at send.
    COALESCE(NULLIF(qi.offered_name, ''), NULLIF(oi.name, ''), qi.requested_name, ''),
    CASE WHEN qi.offered_name IS NOT NULL THEN NULLIF(qi.offered_impa, '')
         WHEN oi.id IS NOT NULL THEN NULLIF(oi.impa_code, '')
         ELSE qi.requested_impa END,
    qi.ship_destination, qi.shipping_days,
    qi.is_available, p_user_id, p_user_id
  FROM quotation_items qi
  LEFT JOIN items oi ON oi.id = qi.offered_item_id
  -- Only a link for the offered product is the line's supplier.
  LEFT JOIN vendor_products vp
    ON vp.id = qi.vendor_product_id AND vp.item_id = qi.offered_item_id
  WHERE qi.quotation_id = p_quotation_id
    -- A Tidak Ditawarkan request is never ordered.
    AND (qi.item_type <> 'product' OR qi.is_available)
  ORDER BY qi.line_number;

  -- Spread like quotation, offered only.
  PERFORM fn_po_spread_discount(v_po_id);

  RETURN v_po_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_update_po_items(p_po_id bigint, p_user_id bigint, p_discount_pct numeric, p_notes text, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_shipping_ppn boolean DEFAULT NULL::boolean, p_ppn_enabled boolean DEFAULT NULL::boolean, p_payment_terms text DEFAULT NULL::text, p_client_ref_no text DEFAULT NULL::text, p_discount_steps jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_status      VARCHAR(20);
  v_quotation   BIGINT;
  v_line        INT := 0;
  v_offered     BIGINT;
  v_vendor      BIGINT;
  v_link        BIGINT;
  v_link_vendor BIGINT;
  v_stored      BIGINT[];
  v_old_costs   JSONB;
  v_old_notes   JSONB;
  v_old_units   JSONB;
  v_cost        NUMERIC;
  it            JSONB;
  v_pct         NUMERIC(5,2);
BEGIN
  SELECT status, quotation_id INTO v_status, v_quotation
  FROM purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_status = 'CANCELLED' THEN
    RAISE EXCEPTION 'PO yang dibatalkan tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;

  -- The PO lock above orders this with fn_replace_invoice.
  IF fn_po_lines_locked(p_po_id, v_status) THEN
    RAISE EXCEPTION 'PO yang sudah dikirim hanya bisa diubah jika invoicenya dibatalkan dan invoice pengganti belum diterbitkan.'
      USING ERRCODE = 'P0013';
  END IF;

  IF p_discount_pct IS NULL OR p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Daftar baris PO tidak valid.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Every element becomes a product line.
  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'PO harus memiliki minimal satu baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE COALESCE(NULLIF(e->>'sellingPrice', '')::NUMERIC, 0) <= 0
  ) THEN
    RAISE EXCEPTION 'Semua baris produk harus memiliki harga jual.'
      USING ERRCODE = 'P0014';
  END IF;

  -- A PO line prints only its own name.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE NULLIF(BTRIM(e->>'itemName'), '') IS NULL
  ) THEN
    RAISE EXCEPTION 'Isi nama produk di setiap baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  -- A line links only this quotation.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE NULLIF(e->>'quotationItemId', '') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM quotation_items qi
        WHERE qi.id = (e->>'quotationItemId')::BIGINT
          AND qi.quotation_id = v_quotation
      )
  ) THEN
    RAISE EXCEPTION 'Baris quotation tidak termasuk dalam quotation PO ini.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Steps mode zeroes percent.
  p_discount_steps := fn_discount_steps_norm(p_discount_steps);
  v_pct := CASE WHEN p_discount_steps IS NULL THEN p_discount_pct ELSE 0 END;

  UPDATE purchase_orders
  SET discount_pct = v_pct,
      discount_steps = p_discount_steps,
      notes        = p_notes,
      shipping_ppn = COALESCE(p_shipping_ppn, shipping_ppn),
      ppn_enabled  = COALESCE(p_ppn_enabled, ppn_enabled),
      -- NULL keeps, blank clears.
      payment_terms = CASE WHEN p_payment_terms IS NULL THEN payment_terms
                           ELSE NULLIF(btrim(p_payment_terms), '') END,
      client_ref_no = CASE WHEN p_client_ref_no IS NULL THEN client_ref_no
                           ELSE NULLIF(btrim(p_client_ref_no), '') END,
      updated_by   = p_user_id
  WHERE id = p_po_id;

  -- Links the PO already stores stay valid.
  SELECT COALESCE(array_agg(vendor_product_id), '{}') INTO v_stored
  FROM purchase_order_items
  WHERE po_id = p_po_id AND vendor_product_id IS NOT NULL;

  -- What each link cost on this PO before the edit.
  SELECT COALESCE(jsonb_object_agg(vendor_product_id::TEXT, cost_price), '{}') INTO v_old_costs
  FROM purchase_order_items
  WHERE po_id = p_po_id AND vendor_product_id IS NOT NULL AND cost_price IS NOT NULL;

  -- Delivery note notes, kept by line id.
  SELECT COALESCE(jsonb_object_agg(id::TEXT, dn_note), '{}') INTO v_old_notes
  FROM purchase_order_items
  WHERE po_id = p_po_id AND dn_note IS NOT NULL;

  -- Units, kept by line id: a line may keep a retired one.
  SELECT COALESCE(jsonb_object_agg(id::TEXT, unit_id), '{}') INTO v_old_units
  FROM purchase_order_items
  WHERE po_id = p_po_id AND unit_id IS NOT NULL;

  DELETE FROM purchase_order_items WHERE po_id = p_po_id;

  FOR it IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_line    := v_line + 1;
    v_offered := NULLIF(it->>'offeredItemId','')::BIGINT;
    v_link    := NULLIF(it->>'vendorProductId','')::BIGINT;
    v_vendor  := NULLIF(it->>'vendorId','')::BIGINT;

    -- The supplier offers this product.
    IF (v_link IS NOT NULL OR v_vendor IS NOT NULL) AND v_offered IS NULL THEN
      RAISE EXCEPTION 'Pilih produk yang ditawarkan sebelum memilih vendor.'
        USING ERRCODE = 'P0014';
    END IF;
    IF v_link IS NOT NULL THEN
      SELECT vendor_id INTO v_link_vendor
      FROM vendor_products WHERE id = v_link AND item_id = v_offered;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Vendor ini tidak menyediakan produk tersebut. Pilih vendor lain.'
          USING ERRCODE = 'P0014';
      END IF;
      -- A new pick is linked like a vendor id.
      IF NOT v_link = ANY (v_stored) THEN
        v_link := fn_link_vendor_item(
          v_link_vendor, v_offered, NULLIF(it->>'costPrice','')::NUMERIC, p_user_id);
      END IF;
    ELSIF v_vendor IS NOT NULL THEN
      v_link := fn_link_vendor_item(
        v_vendor, v_offered, NULLIF(it->>'costPrice','')::NUMERIC, p_user_id);
    END IF;

    -- A typed Link Produk goes on the line's vendor link; none keeps it.
    IF it ? 'productUrl' AND v_link IS NOT NULL THEN
      UPDATE vendor_products
         SET product_url = NULLIF(BTRIM(it->>'productUrl'), ''), updated_by = p_user_id
       WHERE id = v_link
         AND product_url IS DISTINCT FROM NULLIF(BTRIM(it->>'productUrl'), '');
    END IF;

    -- A line keeps its stored unit, retired or not, but picks no retired one.
    PERFORM fn_refuse_retired_unit(
      NULLIF(it->>'unitId','')::SMALLINT, (v_old_units->>(it->>'id'))::SMALLINT, NULL);

    INSERT INTO purchase_order_items (
      po_id, quotation_item_id, line_number, item_type,
      offered_item_id, vendor_product_id, item_name, item_code,
      qty, unit_id, selling_price, cost_price,
      discount_pct, is_available, ship_destination, dn_note,
      created_by, updated_by
    ) VALUES (
      p_po_id,
      NULLIF(it->>'quotationItemId','')::BIGINT,
      v_line,
      'product',
      v_offered,
      v_link,
      COALESCE(it->>'itemName',''),
      NULLIF(it->>'itemCode',''),
      COALESCE(NULLIF(it->>'qty','')::NUMERIC, 0),
      NULLIF(it->>'unitId','')::SMALLINT,
      COALESCE(NULLIF(it->>'sellingPrice','')::NUMERIC, 0),
      NULLIF(it->>'costPrice','')::NUMERIC,
      v_pct,
      COALESCE((it->>'isAvailable')::BOOLEAN, TRUE),
      NULLIF(it->>'shipDestination',''),
      v_old_notes->>(it->>'id'),
      p_user_id,
      p_user_id
    );

    -- A changed harga beli is the catalog's current price for that vendor.
    v_cost := NULLIF(it->>'costPrice','')::NUMERIC;
    IF v_link IS NOT NULL AND v_cost > 0
       AND (v_old_costs->>(v_link::TEXT))::NUMERIC IS DISTINCT FROM v_cost THEN
      UPDATE vendor_products
         SET cost_price = v_cost, last_quoted_at = NOW(), updated_by = p_user_id
       WHERE id = v_link AND cost_price IS DISTINCT FROM v_cost;
    END IF;
  END LOOP;

  -- Address, a charge or days keep the line, as on the quotation.
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    v_line := v_line + 1;
    INSERT INTO purchase_order_items (
      po_id, line_number, item_type,
      item_name, qty, unit_id, selling_price,
      discount_pct, is_available, ship_destination, shipping_days,
      created_by, updated_by
    ) VALUES (
      p_po_id,
      v_line,
      'shipping',
      'SHIPPING' || COALESCE(' - ' || NULLIF(TRIM(p_shipping_address), ''), ''),
      1,
      (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
      COALESCE(p_shipping_cost, 0),
      0,
      TRUE,
      NULLIF(TRIM(p_shipping_address), ''),
      p_shipping_days,
      p_user_id,
      p_user_id
    );
  END IF;

  -- Refuses discount above gross.
  PERFORM fn_po_spread_discount(p_po_id);

  -- A delivered PO keeps what DELIVERED required.
  IF v_status = 'DELIVERED' AND NOT EXISTS (
    SELECT 1 FROM purchase_order_items
    WHERE po_id = p_po_id AND item_type = 'product' AND total_selling > 0
  ) THEN
    RAISE EXCEPTION 'Jumlah semua baris produk masih 0. Isi jumlah minimal satu baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Work started keeps what the gate required.
  IF v_status IN ('ON_PROGRESS', 'DELIVERED') THEN
    IF EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
        AND (vendor_product_id IS NULL OR cost_price IS NULL OR cost_price <= 0)
    ) THEN
      RAISE EXCEPTION 'Setiap baris produk wajib memiliki vendor dan harga beli.'
        USING ERRCODE = 'P0014';
    END IF;
    IF NULLIF(TRIM(p_shipping_address), '') IS NULL AND EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
        AND NULLIF(TRIM(ship_destination), '') IS NULL
    ) THEN
      RAISE EXCEPTION 'Alamat pengiriman wajib diisi selama ada baris produk tanpa alamat tujuan.'
        USING ERRCODE = 'P0014';
    END IF;
  END IF;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_update_po_items_versioned(p_po_id bigint, p_if_match integer, p_user_id bigint, p_discount_pct numeric, p_notes text, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_shipping_ppn boolean DEFAULT NULL::boolean, p_ppn_enabled boolean DEFAULT NULL::boolean, p_payment_terms text DEFAULT NULL::text, p_client_ref_no text DEFAULT NULL::text, p_discount_steps jsonb DEFAULT NULL::jsonb)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_current INT;
  v_new     INT;
BEGIN
  SELECT row_version INTO v_current
  FROM purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.' USING ERRCODE = 'P0011';
  END IF;

  IF v_current <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;

  PERFORM fn_update_po_items(
    p_po_id, p_user_id, p_discount_pct, p_notes,
    p_shipping_address, p_shipping_days, p_shipping_cost, p_items, p_shipping_ppn,
    p_ppn_enabled, p_payment_terms, p_client_ref_no, p_discount_steps
  );

  SELECT row_version INTO v_new FROM purchase_orders WHERE id = p_po_id;
  RETURN v_new;
END;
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

  SELECT COALESCE(SUM(subtotal), 0) INTO v_dpp
  FROM purchase_order_items WHERE po_id = p_po_id;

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
    invoice_date, due_date, subtotal, dpp,
    status, faktur_type, replaces_invoice_id, created_by, updated_by, ppn_enabled, shipping_ppn,
    discount_steps
  )
  SELECT
    v_inv_no, v_quotation_id, p_po_id, v_company_id,
    cc.name, cc.npwp, cc.address, v_terms, v_ref,
    CURRENT_DATE, CURRENT_DATE + COALESCE(fn_terms_days(v_terms), 30),
    v_dpp, v_dpp,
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
    CASE pi.item_type WHEN 'shipping' THEN 'J' ELSE 'B' END,
    pi.subtotal,
    -- Without PPN the line carries no tax base, rate or PPN.
    CASE WHEN tx.taxed THEN ROUND(pi.subtotal * 11.0 / 12.0, 2) ELSE 0.00 END,
    CASE WHEN tx.taxed THEN 12.00 ELSE 0.00 END,
    CASE WHEN tx.taxed THEN ROUND(ROUND(pi.subtotal * 11.0 / 12.0, 2) * 0.12, 2) ELSE 0.00 END,
    p_user_id, p_user_id
  FROM purchase_order_items pi
  LEFT JOIN units u ON u.id = pi.unit_id
  -- Shipping may be billed without PPN.
  CROSS JOIN LATERAL (
    SELECT v_ppn_on AND (pi.item_type = 'product' OR v_ship_ppn) AS taxed
  ) tx
  WHERE pi.po_id = p_po_id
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

  -- Realised discount = gross line amounts minus the net subtotals that make
  -- up dpp. Read from purchase_order_items: invoice_items.unit_price is
  -- already net, so the same difference there would be zero. Gross is rounded
  -- per line, matching both the generated subtotal column and the per-line
  -- Amount printed on the PDF, so shipping lines contribute exactly 0.
  UPDATE invoices SET total_discount = (
    SELECT COALESCE(SUM(ROUND(pi.qty * pi.selling_price, 2)) - SUM(pi.subtotal), 0)
    FROM purchase_order_items pi
    WHERE pi.po_id = p_po_id
  )
  WHERE id = v_inv_id;

  RETURN v_inv_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.trg_fn_protect_quotation_discount()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF (NEW.discount_pct IS DISTINCT FROM OLD.discount_pct
      OR NEW.discount_steps IS DISTINCT FROM OLD.discount_steps)
     AND OLD.status != 'draft' THEN
    RAISE EXCEPTION
      'Diskon quotation % hanya dapat diubah saat berstatus Draf. Status saat ini %. Buat revisi untuk mengubahnya.',
      OLD.quotation_no, fn_quotation_status_label(OLD.status)
      USING ERRCODE = 'P0013';
  END IF;
  RETURN NEW;
END;
$function$
;
-- +goose StatementEnd

DROP TRIGGER trg_protect_quotation_discount ON quotations;
CREATE TRIGGER trg_protect_quotation_discount
  BEFORE UPDATE OF discount_pct, discount_steps ON quotations
  FOR EACH ROW EXECUTE FUNCTION trg_fn_protect_quotation_discount();

-- +goose Down
DROP TRIGGER trg_protect_quotation_discount ON quotations;
CREATE TRIGGER trg_protect_quotation_discount
  BEFORE UPDATE OF discount_pct ON quotations
  FOR EACH ROW EXECUTE FUNCTION trg_fn_protect_quotation_discount();

DROP FUNCTION fn_create_quotation(bigint,bigint,text,text,text,integer,numeric,text,integer,numeric,jsonb,bigint,text,text,boolean,boolean,jsonb);
DROP FUNCTION fn_update_quotation_versioned(bigint,integer,text,text,text,integer,numeric,text,integer,numeric,jsonb,bigint,text,boolean,boolean,jsonb);
DROP FUNCTION fn_update_quotation(bigint,text,text,text,integer,numeric,text,integer,numeric,jsonb,bigint,text,boolean,boolean,jsonb);
DROP FUNCTION fn_quotation_update_header(bigint,text,text,text,integer,numeric,text,integer,numeric,text,bigint,boolean,boolean,jsonb);
DROP FUNCTION fn_update_po_items_versioned(bigint,integer,bigint,numeric,text,text,integer,numeric,jsonb,boolean,boolean,text,text,jsonb);
DROP FUNCTION fn_update_po_items(bigint,bigint,numeric,text,text,integer,numeric,jsonb,boolean,boolean,text,text,jsonb);
DROP FUNCTION fn_quotation_spread_discount(bigint);
DROP FUNCTION fn_po_spread_discount(bigint);
DROP FUNCTION fn_discount_shares(numeric, numeric[]);
DROP FUNCTION fn_quotation_discount_steps(bigint);
DROP FUNCTION fn_po_discount_steps(bigint);
DROP FUNCTION fn_discount_steps_apply(jsonb, numeric);
DROP FUNCTION fn_discount_steps_norm(jsonb);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_recompute_quotation_totals(p_quotation_id bigint)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_pct          NUMERIC(5,2);
  v_line         RECORD;
  v_net          NUMERIC(15,2);
  v_total_produk NUMERIC(15,2) := 0;
  v_total        NUMERIC(15,2) := 0;
  v_total_disc   NUMERIC(15,2) := 0;
  v_dpp          NUMERIC(15,2) := 0;
  v_ppn          NUMERIC(15,2) := 0;
  v_ppn_on       BOOLEAN;
  v_ship_ppn     BOOLEAN;
BEGIN
  SELECT discount_pct, ppn_enabled, shipping_ppn INTO v_pct, v_ppn_on, v_ship_ppn
  FROM quotations WHERE id = p_quotation_id;
  -- Same accumulation as fn_create_quotation, so the header matches it.
  FOR v_line IN
    SELECT item_type, qty, selling_price FROM quotation_items
    WHERE quotation_id = p_quotation_id ORDER BY line_number
  LOOP
    IF v_line.item_type = 'product' THEN
      v_net          := ROUND(v_line.qty * v_line.selling_price * (1 - v_pct / 100), 2);
      v_total        := v_total + (v_line.qty * v_line.selling_price);
      v_total_produk := v_total_produk + (v_line.qty * v_line.selling_price);
      v_total_disc   := v_total_disc
                        + ROUND(v_line.qty * v_line.selling_price, 2)
                        - v_net;
    ELSIF v_line.selling_price > 0 THEN
      v_net   := v_line.selling_price;
      v_total := v_total + v_net;
    ELSE
      v_net := 0;
    END IF;
    -- Untaxed shipping is charged without a tax base.
    IF v_line.item_type = 'product' OR v_ship_ppn THEN
      v_dpp := v_dpp + fn_line_dpp(v_net);
      v_ppn := v_ppn + fn_line_ppn(v_net);
    END IF;
  END LOOP;

  -- Without PPN there is no tax base either.
  IF NOT v_ppn_on THEN
    v_dpp := 0;
    v_ppn := 0;
  END IF;

  UPDATE quotations
  SET total_produk   = v_total_produk,
      total          = v_total,
      total_discount = v_total_disc,
      dpp_nilai_lain = v_dpp,
      ppn_amount     = v_ppn,
      grand_total    = v_total - v_total_disc + v_ppn
  WHERE id = p_quotation_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_create_quotation(p_company_client_id bigint, p_contact_id bigint, p_client_ref_no text, p_vessel_name text, p_payment_terms text, p_validity_days integer, p_discount_pct numeric, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_created_by bigint, p_notes text DEFAULT NULL::text, p_status text DEFAULT 'draft'::text, p_ppn_enabled boolean DEFAULT true, p_shipping_ppn boolean DEFAULT true)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_quotation_id        BIGINT;
  v_quotation_no        TEXT;
  v_company_name        VARCHAR;
  v_contact_name        VARCHAR;
  v_item                JSONB;
  v_line_no             SMALLINT := 0;
  v_total_produk        NUMERIC(15,2) := 0;
  v_total               NUMERIC(15,2) := 0;
  v_total_discount      NUMERIC(15,2) := 0;
  v_qty                 NUMERIC(12,2);
  v_selling_price       NUMERIC(15,2);
  v_pct                 NUMERIC(5,2);
  v_line                NUMERIC(15,2);
  v_dpp                 NUMERIC(15,2) := 0;
  v_ppn                 NUMERIC(15,2) := 0;
BEGIN
  -- 1. Validation
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Quotation harus memiliki minimal satu baris.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100. Nilai yang dikirim %.', p_discount_pct
      USING ERRCODE = 'P0014';
  END IF;

  -- Number first, before any lock.
  -- The counter row is then the first lock this transaction takes, so the
  -- line preparation (fn_link_vendor_item, trg_fn_sync_vendor_cost) never
  -- holds a row another creator needs while it waits for the counter. A
  -- refused quotation rolls the number back with it.
  v_quotation_no := fn_next_doc_no('Q');

  -- The pct the lines inherit, at column scale.
  v_pct := p_discount_pct;

  -- 2. Snapshot company_client_name + contact_name
  SELECT name INTO v_company_name
  FROM company_client WHERE id = p_company_client_id AND is_active = TRUE;

  IF v_company_name IS NULL THEN
    RAISE EXCEPTION 'Klien tidak ditemukan atau sudah nonaktif. Pilih klien lain.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_contact_id IS NOT NULL THEN
    SELECT name INTO v_contact_name
    FROM company_contacts
    WHERE id = p_contact_id AND company_id = p_company_client_id AND is_active = TRUE;

    IF v_contact_name IS NULL THEN
      RAISE EXCEPTION 'Narahubung tidak ditemukan, sudah nonaktif, atau bukan milik klien ini.'
        USING ERRCODE = 'P0014';
    END IF;
  END IF;

  -- Lines are prepared after the client checks, as fn_update_quotation
  -- prepares them after its row lock and status checks.
  p_items := fn_prepare_quotation_lines(p_items, p_created_by);

  -- 3. Pre-calculate totals. The discount is gross minus net per line, as
  -- quotation_items.subtotal and v_po_totals round them, so the header
  -- subtotal is the sum of the line subtotals. DPP and PPN are rounded per
  -- line and summed, as v_po_totals and fn_create_invoice do.
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_item->>'qty')::NUMERIC(12,2);
    v_selling_price := (v_item->>'selling_price')::NUMERIC(15,2);
    v_line := ROUND(v_qty * v_selling_price * (1 - v_pct / 100), 2);

    v_total          := v_total + (v_qty * v_selling_price);
    v_total_produk   := v_total_produk + (v_qty * v_selling_price);
    v_total_discount := v_total_discount
                        + ROUND(v_qty * v_selling_price, 2)
                        - v_line;
    v_dpp            := v_dpp + fn_line_dpp(v_line);
    v_ppn            := v_ppn + fn_line_ppn(v_line);
  END LOOP;

  IF p_shipping_cost IS NOT NULL AND p_shipping_cost > 0 THEN
    v_total := v_total + p_shipping_cost;
    v_dpp   := v_dpp + fn_line_dpp(p_shipping_cost);
    v_ppn   := v_ppn + fn_line_ppn(p_shipping_cost);
  END IF;

  -- 5. INSERT header
  INSERT INTO quotations (
    quotation_no, version, company_client_id, company_client_name,
    contact_id, contact_name,
    client_ref_no, vessel_name, status,
    payment_terms, validity_days, discount_pct,
    total_produk, total, total_discount,
    dpp_nilai_lain, ppn_amount, grand_total,
    notes, created_by, updated_by, ppn_enabled, shipping_ppn
  ) VALUES (
    v_quotation_no, 1, p_company_client_id, v_company_name,
    p_contact_id, v_contact_name,
    p_client_ref_no, p_vessel_name, p_status,
    p_payment_terms, p_validity_days, p_discount_pct,
    v_total_produk, v_total, v_total_discount,
    v_dpp, v_ppn, v_total - v_total_discount + v_ppn,
    p_notes, p_created_by, p_created_by, p_ppn_enabled, p_shipping_ppn
  ) RETURNING id INTO v_quotation_id;

  -- 6. INSERT product items
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_line_no := v_line_no + 1;
    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_item_id, requested_impa, requested_name,
      offered_item_id, vendor_product_id,
      qty, unit_id, selling_price, cost_price,
      is_available, ship_destination, due_date,
      update_vendor_price, created_by, updated_by
    ) VALUES (
      v_quotation_id,
      v_line_no,
      'product',
      NULLIF((v_item->>'requested_item_id'),'')::BIGINT,
      v_item->>'requested_impa',
      v_item->>'requested_name',
      NULLIF((v_item->>'offered_item_id'),'')::BIGINT,
      NULLIF((v_item->>'vendor_product_id'),'')::BIGINT,
      (v_item->>'qty')::NUMERIC(12,2),
      (v_item->>'unit_id')::SMALLINT,
      (v_item->>'selling_price')::NUMERIC(15,2),
      NULLIF((v_item->>'cost_price'),'')::NUMERIC(15,2),
      COALESCE((v_item->>'is_available')::BOOLEAN, TRUE),
      v_item->>'ship_destination',
      NULLIF((v_item->>'due_date'),'')::DATE,
      COALESCE((v_item->>'update_vendor_price')::BOOLEAN, FALSE),
      p_created_by, p_created_by
    );
  END LOOP;

  -- 7. INSERT shipping line
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    v_line_no := v_line_no + 1;
    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_name,
      qty, unit_id, selling_price,
      ship_destination, shipping_days,
      created_by, updated_by
    ) VALUES (
      v_quotation_id,
      v_line_no,
      'shipping',
      'SHIPPING' || COALESCE(' - ' || p_shipping_address, ''),
      1,
      (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
      COALESCE(p_shipping_cost, 0),
      p_shipping_address,
      p_shipping_days,
      p_created_by, p_created_by
    );
  END IF;

  PERFORM fn_recompute_quotation_totals(v_quotation_id);

  -- Created past draft, it is filed.
  IF p_status <> 'draft' THEN
    PERFORM fn_freeze_quotation_offer(v_quotation_id);
  END IF;

  RETURN v_quotation_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_update_quotation(p_id bigint, p_client_ref_no text, p_vessel_name text, p_payment_terms text, p_validity_days integer, p_discount_pct numeric, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_user_id bigint, p_notes text DEFAULT NULL::text, p_ppn_enabled boolean DEFAULT NULL::boolean, p_shipping_ppn boolean DEFAULT NULL::boolean)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_status        VARCHAR(20);
  v_item          JSONB;
  v_line_no       SMALLINT := 0;
  v_total_produk  NUMERIC(15,2) := 0;
  v_total         NUMERIC(15,2) := 0;
  v_total_disc    NUMERIC(15,2) := 0;
  v_qty           NUMERIC(12,2);
  v_selling_price NUMERIC(15,2);
  v_learn         TEXT;
  v_known         JSONB;
  v_key           TEXT;
  v_left          INT;
  v_pct           NUMERIC(5,2);
  v_line          NUMERIC(15,2);
  v_dpp           NUMERIC(15,2) := 0;
  v_ppn           NUMERIC(15,2) := 0;
BEGIN
  -- 1. Lock + verify status='draft'
  SELECT status INTO v_status
  FROM quotations
  WHERE id = p_id
  FOR UPDATE;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_status != 'draft' THEN
    RAISE EXCEPTION 'Hanya quotation berstatus Draf yang dapat diubah. Status saat ini %.',
      fn_quotation_status_label(v_status)
      USING ERRCODE = 'P0013';
  END IF;

  -- A whole save rewrites every line, so nobody else may be mid-edit.
  PERFORM fn_quotation_no_other_editors(p_id, p_user_id);

  -- 2. Validation
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Quotation harus memiliki minimal satu baris.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100. Nilai yang dikirim %.', p_discount_pct
      USING ERRCODE = 'P0014';
  END IF;

  -- Lines are prepared under the row lock, after the status checks, as
  -- the live saves do: fn_link_vendor_item locks vendor_products, so the
  -- quotation row is always taken first.
  p_items := fn_prepare_quotation_lines(p_items, p_user_id);

  -- 3. Pre-calculate totals. The discount is gross minus net per line at
  -- the pct the lines inherit, as quotation_items.subtotal and v_po_totals
  -- round them, so the header subtotal is the sum of the line subtotals.
  -- DPP and PPN are rounded per line and summed, as v_po_totals and
  -- fn_create_invoice do.
  v_pct := p_discount_pct;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_item->>'qty')::NUMERIC(12,2);
    v_selling_price := (v_item->>'selling_price')::NUMERIC(15,2);
    v_line         := ROUND(v_qty * v_selling_price * (1 - v_pct / 100), 2);
    v_total        := v_total + (v_qty * v_selling_price);
    v_total_produk := v_total_produk + (v_qty * v_selling_price);
    v_total_disc   := v_total_disc
                      + ROUND(v_qty * v_selling_price, 2)
                      - v_line;
    v_dpp          := v_dpp + fn_line_dpp(v_line);
    v_ppn          := v_ppn + fn_line_ppn(v_line);
  END LOOP;

  IF p_shipping_cost IS NOT NULL AND p_shipping_cost > 0 THEN
    v_total := v_total + p_shipping_cost;
    v_dpp   := v_dpp + fn_line_dpp(p_shipping_cost);
    v_ppn   := v_ppn + fn_line_ppn(p_shipping_cost);
  END IF;

  -- 4. Count the matches already learned, keyed like trg_learn_match
  -- (item id, then LOWER(TRIM(request text))), so a re-saved line is not
  -- counted again.
  SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_known
  FROM (
    SELECT requested_item_id::TEXT || ':' || LOWER(TRIM(requested_name)) AS k,
           COUNT(*) AS n
    FROM quotation_items
    WHERE quotation_id = p_id
      AND requested_item_id IS NOT NULL
      AND requested_name IS NOT NULL
      AND TRIM(requested_name) != ''
    GROUP BY 1
  ) s;

  -- 5. DELETE existing items.
  -- PO/invoice referencing items will be set NULL via FK ON DELETE SET NULL.
  -- Since status='draft', there are usually no PO/invoice yet — safe.
  DELETE FROM quotation_items WHERE quotation_id = p_id;

  -- 6. UPDATE header.
  -- discount_pct UPDATE bypasses trg_protect_quotation_discount because
  -- status='draft' (trigger only blocks when status != 'draft').
  -- trg_cascade_quotation_discount will fire but affect 0 rows
  -- (items already deleted).
  UPDATE quotations
  SET client_ref_no  = p_client_ref_no,
      vessel_name    = p_vessel_name,
      payment_terms  = p_payment_terms,
      validity_days  = p_validity_days,
      discount_pct   = p_discount_pct,
      total_produk   = v_total_produk,
      total          = v_total,
      total_discount = v_total_disc,
      dpp_nilai_lain = v_dpp,
      ppn_amount     = v_ppn,
      grand_total    = v_total - v_total_disc + v_ppn,
      notes          = p_notes,
      ppn_enabled    = COALESCE(p_ppn_enabled, ppn_enabled),
      shipping_ppn   = COALESCE(p_shipping_ppn, shipping_ppn),
      updated_by     = p_user_id
  WHERE id = p_id;

  -- 7. INSERT product items (trigger inherit discount_pct fires BEFORE INSERT).
  -- Each line whose match was already on the draft uses up one known
  -- occurrence and skips trg_learn_match; the rest learn as on create.
  v_learn := current_setting('gns.learn_match', true);
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_line_no := v_line_no + 1;
    v_key := (NULLIF((v_item->>'requested_item_id'),'')::BIGINT)::TEXT
             || ':' || LOWER(TRIM(v_item->>'requested_name'));
    v_left := COALESCE((v_known->>v_key)::INT, 0);
    IF v_left > 0 THEN
      v_known := jsonb_set(v_known, ARRAY[v_key], to_jsonb(v_left - 1));
      PERFORM set_config('gns.learn_match', 'off', true);
    ELSE
      PERFORM set_config('gns.learn_match', COALESCE(v_learn, ''), true);
    END IF;

    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_item_id, requested_impa, requested_name,
      offered_item_id, vendor_product_id,
      qty, unit_id, selling_price, cost_price,
      is_available, ship_destination, due_date,
      update_vendor_price, created_by, updated_by
    ) VALUES (
      p_id,
      v_line_no,
      'product',
      NULLIF((v_item->>'requested_item_id'),'')::BIGINT,
      v_item->>'requested_impa',
      v_item->>'requested_name',
      NULLIF((v_item->>'offered_item_id'),'')::BIGINT,
      NULLIF((v_item->>'vendor_product_id'),'')::BIGINT,
      (v_item->>'qty')::NUMERIC(12,2),
      (v_item->>'unit_id')::SMALLINT,
      (v_item->>'selling_price')::NUMERIC(15,2),
      NULLIF((v_item->>'cost_price'),'')::NUMERIC(15,2),
      COALESCE((v_item->>'is_available')::BOOLEAN, TRUE),
      v_item->>'ship_destination',
      NULLIF((v_item->>'due_date'),'')::DATE,
      COALESCE((v_item->>'update_vendor_price')::BOOLEAN, FALSE),
      p_user_id, p_user_id
    );
  END LOOP;
  PERFORM set_config('gns.learn_match', COALESCE(v_learn, ''), true);

  -- 8. INSERT shipping line (if present)
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    v_line_no := v_line_no + 1;
    INSERT INTO quotation_items (
      quotation_id, line_number, item_type,
      requested_name,
      qty, unit_id, selling_price,
      ship_destination, shipping_days,
      created_by, updated_by
    ) VALUES (
      p_id,
      v_line_no,
      'shipping',
      'SHIPPING' || COALESCE(' - ' || p_shipping_address, ''),
      1,
      (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
      COALESCE(p_shipping_cost, 0),
      p_shipping_address,
      p_shipping_days,
      p_user_id, p_user_id
    );
  END IF;

  -- Line ids changed: line locks point at lines that are gone.
  DELETE FROM quotation_edit_locks WHERE quotation_id = p_id AND part <> 'header';
  PERFORM fn_quotation_notify(p_id, 'lines', NULL, p_user_id);

  PERFORM fn_recompute_quotation_totals(p_id);

  RETURN p_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_update_quotation_versioned(p_id bigint, p_if_match integer, p_client_ref_no text, p_vessel_name text, p_payment_terms text, p_validity_days integer, p_discount_pct numeric, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_user_id bigint, p_notes text DEFAULT NULL::text, p_ppn_enabled boolean DEFAULT NULL::boolean, p_shipping_ppn boolean DEFAULT NULL::boolean)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_current INT;
  v_new     INT;
BEGIN
  SELECT row_version INTO v_current
  FROM quotations
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.' USING ERRCODE = 'P0011';
  END IF;

  IF v_current <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;

  PERFORM fn_update_quotation(
    p_id, p_client_ref_no, p_vessel_name, p_payment_terms,
    p_validity_days, p_discount_pct, p_shipping_address,
    p_shipping_days, p_shipping_cost, p_items, p_user_id, p_notes, p_ppn_enabled, p_shipping_ppn
  );

  SELECT row_version INTO v_new FROM quotations WHERE id = p_id;
  RETURN v_new;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_quotation_update_header(p_quotation_id bigint, p_client_ref_no text, p_vessel_name text, p_payment_terms text, p_validity_days integer, p_discount_pct numeric, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_notes text, p_user_id bigint, p_ppn_enabled boolean DEFAULT NULL::boolean, p_shipping_ppn boolean DEFAULT NULL::boolean)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_ship_id BIGINT;
  v_next    SMALLINT;
BEGIN
  PERFORM fn_quotation_lock_draft(p_quotation_id);
  PERFORM fn_quotation_part_held(p_quotation_id, 'header', p_user_id);
  IF p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100. Nilai yang dikirim %.', p_discount_pct
      USING ERRCODE = 'P0014';
  END IF;

  -- The discount cascade trigger re-prices every line.
  UPDATE quotations
  SET client_ref_no = p_client_ref_no,
      vessel_name   = p_vessel_name,
      payment_terms = p_payment_terms,
      validity_days = p_validity_days,
      discount_pct  = p_discount_pct,
      notes         = p_notes,
      ppn_enabled   = COALESCE(p_ppn_enabled, ppn_enabled),
      shipping_ppn  = COALESCE(p_shipping_ppn, shipping_ppn),
      updated_by    = p_user_id
  WHERE id = p_quotation_id;

  SELECT id INTO v_ship_id FROM quotation_items
  WHERE quotation_id = p_quotation_id AND item_type = 'shipping';
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    IF v_ship_id IS NULL THEN
      SELECT COALESCE(MAX(line_number), 0) + 1 INTO v_next
      FROM quotation_items WHERE quotation_id = p_quotation_id;
      INSERT INTO quotation_items (
        quotation_id, line_number, item_type, requested_name, qty, unit_id, selling_price,
        ship_destination, shipping_days, created_by, updated_by
      ) VALUES (
        p_quotation_id, v_next, 'shipping',
        'SHIPPING' || COALESCE(' - ' || p_shipping_address, ''), 1,
        (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
        COALESCE(p_shipping_cost, 0), p_shipping_address, p_shipping_days,
        p_user_id, p_user_id
      );
    ELSE
      UPDATE quotation_items
      SET requested_name   = 'SHIPPING' || COALESCE(' - ' || p_shipping_address, ''),
          selling_price    = COALESCE(p_shipping_cost, 0),
          ship_destination = p_shipping_address,
          shipping_days    = p_shipping_days,
          updated_by       = p_user_id
      WHERE id = v_ship_id;
    END IF;
  ELSIF v_ship_id IS NOT NULL THEN
    DELETE FROM quotation_items WHERE id = v_ship_id;
  END IF;

  PERFORM fn_recompute_quotation_totals(p_quotation_id);
  PERFORM fn_quotation_notify(p_quotation_id, 'header', 'header', p_user_id);
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_revise_quotation(p_quotation_id bigint, p_user_id bigint, p_note text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_orig   quotations%ROWTYPE;
  v_new_id BIGINT;
  v_new_no TEXT;
  v_base   TEXT;
  v_rev    INTEGER;
  v_learn  TEXT;
BEGIN
  SELECT * INTO v_orig
  FROM quotations
  WHERE id = p_quotation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_orig.status <> 'sent' THEN
    RAISE EXCEPTION 'Hanya quotation berstatus Dikirim yang dapat direvisi. Status saat ini %.',
      fn_quotation_status_label(v_orig.status)
      USING ERRCODE = 'P0012';
  END IF;

  -- Version n+1 prints as Rev.n on the base number.
  -- Count every revision, cancelled included, never reuse.
  v_base := regexp_replace(v_orig.quotation_no, ' Rev\.[0-9]+$', '');
  SELECT GREATEST(v_orig.version,
                  COALESCE(MAX(substring(quotation_no FROM ' Rev\.([0-9]+)$')::int), 0) + 1)
  INTO v_rev
  FROM quotations
  WHERE starts_with(quotation_no, v_base || ' Rev.');
  v_new_no := v_base || ' Rev.' || v_rev;

  INSERT INTO quotations (
    quotation_no, version, parent_id,
    company_client_id, company_client_name, contact_id, contact_name,
    client_ref_no, vessel_name, status, notes,
    payment_terms, validity_days, discount_pct,
    total_produk, total, total_discount,
    dpp_nilai_lain, ppn_amount, grand_total,
    created_by, updated_by, ppn_enabled, shipping_ppn
  ) VALUES (
    v_new_no, v_rev + 1, v_orig.id,
    v_orig.company_client_id, v_orig.company_client_name, v_orig.contact_id, v_orig.contact_name,
    v_orig.client_ref_no, v_orig.vessel_name, 'draft', v_orig.notes,
    v_orig.payment_terms, v_orig.validity_days, v_orig.discount_pct,
    v_orig.total_produk, v_orig.total, v_orig.total_discount,
    -- The lines are copied as they are, so their tax is too.
    v_orig.dpp_nilai_lain, v_orig.ppn_amount, v_orig.grand_total,
    p_user_id, p_user_id, v_orig.ppn_enabled, v_orig.shipping_ppn
  ) RETURNING id INTO v_new_id;

  UPDATE quotation_status_history
  SET note = 'Revisi dari ' || v_orig.quotation_no
  WHERE quotation_id = v_new_id;

  INSERT INTO quotation_item_requests (
    quotation_id, line_no, request_text, request_impa,
    requested_qty, requested_uom, matched_item_id, match_status,
    source_type, source_ref, notes, reviewed_by, reviewed_at,
    created_by, updated_by
  )
  SELECT v_new_id, r.line_no, r.request_text, r.request_impa,
         r.requested_qty, r.requested_uom, r.matched_item_id, r.match_status,
         r.source_type, r.source_ref, r.notes, r.reviewed_by, r.reviewed_at,
         p_user_id, p_user_id
  FROM quotation_item_requests r
  WHERE r.quotation_id = v_orig.id;

  -- The copy teaches trg_learn_match nothing.
  v_learn := current_setting('gns.learn_match', true);
  PERFORM set_config('gns.learn_match', 'off', true);

  -- Vendor cost sync stays off: the copy quotes no new price.
  -- A retired unit is left out, so the revision asks for a current one.
  INSERT INTO quotation_items (
    quotation_id, line_number, item_type,
    requested_item_id, requested_impa, requested_name,
    offered_item_id, vendor_product_id,
    qty, unit_id, selling_price, cost_price, discount_pct,
    is_available, ship_destination, due_date, shipping_days,
    update_vendor_price, request_id, created_by, updated_by
  )
  SELECT v_new_id, qi.line_number, qi.item_type,
         qi.requested_item_id, qi.requested_impa, qi.requested_name,
         qi.offered_item_id, qi.vendor_product_id,
         qi.qty, u.id, qi.selling_price, qi.cost_price, qi.discount_pct,
         qi.is_available, qi.ship_destination, qi.due_date, qi.shipping_days,
         FALSE, nr.id, p_user_id, p_user_id
  FROM quotation_items qi
  LEFT JOIN units u ON u.id = qi.unit_id AND u.is_active
  LEFT JOIN quotation_item_requests orr ON orr.id = qi.request_id
  LEFT JOIN quotation_item_requests nr
         ON nr.quotation_id = v_new_id AND nr.line_no = orr.line_no
  WHERE qi.quotation_id = v_orig.id
  ORDER BY qi.line_number;

  PERFORM set_config('gns.learn_match', COALESCE(v_learn, ''), true);

  UPDATE quotations
  SET status     = 'revision',
      updated_by = p_user_id
  WHERE id = v_orig.id;

  INSERT INTO quotation_status_history
    (quotation_id, from_status, to_status, note, changed_by)
  VALUES
    (v_orig.id, 'sent', 'revision',
     COALESCE(NULLIF(BTRIM(p_note), ''), 'Direvisi menjadi ' || v_new_no),
     p_user_id);

  RETURN v_new_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_create_purchase_order(p_quotation_id bigint, p_user_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_po_id        BIGINT;
  v_company_id   BIGINT;
  v_contact_id   BIGINT;
  v_ppn_on       BOOLEAN;
  v_ship_ppn     BOOLEAN;
  v_terms        TEXT;
  v_ref          TEXT;
BEGIN
  SELECT id INTO v_po_id FROM purchase_orders WHERE quotation_id = p_quotation_id;
  IF v_po_id IS NOT NULL THEN
    RETURN v_po_id;
  END IF;

  SELECT company_client_id, contact_id, ppn_enabled, shipping_ppn,
         NULLIF(btrim(payment_terms), ''), NULLIF(btrim(client_ref_no), '')
  INTO v_company_id, v_contact_id, v_ppn_on, v_ship_ppn, v_terms, v_ref
  FROM quotations WHERE id = p_quotation_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'Quotation tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  -- po_number is the client's own, entered later.
  INSERT INTO purchase_orders (
    quotation_id, company_client_id, contact_id,
    po_date, status, created_by, updated_by, ppn_enabled, shipping_ppn,
    payment_terms, client_ref_no
  ) VALUES (
    p_quotation_id, v_company_id, v_contact_id,
    CURRENT_DATE, 'PENDING', p_user_id, p_user_id, v_ppn_on, v_ship_ppn,
    v_terms, v_ref
  ) RETURNING id INTO v_po_id;

  INSERT INTO purchase_order_items (
    po_id, quotation_item_id, line_number, item_type,
    offered_item_id, vendor_product_id, qty, unit_id, selling_price, cost_price,
    item_name, item_code, ship_destination, shipping_days,
    is_available, created_by, updated_by
  )
  SELECT
    v_po_id, qi.id, qi.line_number, qi.item_type,
    qi.offered_item_id, vp.id, qi.qty, qi.unit_id, qi.selling_price, qi.cost_price,
    -- What the client accepted, frozen at send.
    COALESCE(NULLIF(qi.offered_name, ''), NULLIF(oi.name, ''), qi.requested_name, ''),
    CASE WHEN qi.offered_name IS NOT NULL THEN NULLIF(qi.offered_impa, '')
         WHEN oi.id IS NOT NULL THEN NULLIF(oi.impa_code, '')
         ELSE qi.requested_impa END,
    qi.ship_destination, qi.shipping_days,
    qi.is_available, p_user_id, p_user_id
  FROM quotation_items qi
  LEFT JOIN items oi ON oi.id = qi.offered_item_id
  -- Only a link for the offered product is the line's supplier.
  LEFT JOIN vendor_products vp
    ON vp.id = qi.vendor_product_id AND vp.item_id = qi.offered_item_id
  WHERE qi.quotation_id = p_quotation_id
    -- A Tidak Ditawarkan request is never ordered.
    AND (qi.item_type <> 'product' OR qi.is_available)
  ORDER BY qi.line_number;

  RETURN v_po_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_update_po_items(p_po_id bigint, p_user_id bigint, p_discount_pct numeric, p_notes text, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_shipping_ppn boolean DEFAULT NULL::boolean, p_ppn_enabled boolean DEFAULT NULL::boolean, p_payment_terms text DEFAULT NULL::text, p_client_ref_no text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_status      VARCHAR(20);
  v_quotation   BIGINT;
  v_line        INT := 0;
  v_offered     BIGINT;
  v_vendor      BIGINT;
  v_link        BIGINT;
  v_link_vendor BIGINT;
  v_stored      BIGINT[];
  v_old_costs   JSONB;
  v_old_notes   JSONB;
  v_old_units   JSONB;
  v_cost        NUMERIC;
  it            JSONB;
BEGIN
  SELECT status, quotation_id INTO v_status, v_quotation
  FROM purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.'
      USING ERRCODE = 'P0011';
  END IF;

  IF v_status = 'CANCELLED' THEN
    RAISE EXCEPTION 'PO yang dibatalkan tidak dapat diubah.'
      USING ERRCODE = 'P0013';
  END IF;

  -- The PO lock above orders this with fn_replace_invoice.
  IF fn_po_lines_locked(p_po_id, v_status) THEN
    RAISE EXCEPTION 'PO yang sudah dikirim hanya bisa diubah jika invoicenya dibatalkan dan invoice pengganti belum diterbitkan.'
      USING ERRCODE = 'P0013';
  END IF;

  IF p_discount_pct IS NULL OR p_discount_pct < 0 OR p_discount_pct > 100 THEN
    RAISE EXCEPTION 'Diskon harus antara 0 dan 100.'
      USING ERRCODE = 'P0014';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Daftar baris PO tidak valid.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Every element becomes a product line.
  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'PO harus memiliki minimal satu baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE COALESCE(NULLIF(e->>'sellingPrice', '')::NUMERIC, 0) <= 0
  ) THEN
    RAISE EXCEPTION 'Semua baris produk harus memiliki harga jual.'
      USING ERRCODE = 'P0014';
  END IF;

  -- A PO line prints only its own name.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE NULLIF(BTRIM(e->>'itemName'), '') IS NULL
  ) THEN
    RAISE EXCEPTION 'Isi nama produk di setiap baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  -- A line links only this quotation.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e
    WHERE NULLIF(e->>'quotationItemId', '') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM quotation_items qi
        WHERE qi.id = (e->>'quotationItemId')::BIGINT
          AND qi.quotation_id = v_quotation
      )
  ) THEN
    RAISE EXCEPTION 'Baris quotation tidak termasuk dalam quotation PO ini.'
      USING ERRCODE = 'P0014';
  END IF;

  UPDATE purchase_orders
  SET discount_pct = p_discount_pct,
      notes        = p_notes,
      shipping_ppn = COALESCE(p_shipping_ppn, shipping_ppn),
      ppn_enabled  = COALESCE(p_ppn_enabled, ppn_enabled),
      -- NULL keeps, blank clears.
      payment_terms = CASE WHEN p_payment_terms IS NULL THEN payment_terms
                           ELSE NULLIF(btrim(p_payment_terms), '') END,
      client_ref_no = CASE WHEN p_client_ref_no IS NULL THEN client_ref_no
                           ELSE NULLIF(btrim(p_client_ref_no), '') END,
      updated_by   = p_user_id
  WHERE id = p_po_id;

  -- Links the PO already stores stay valid.
  SELECT COALESCE(array_agg(vendor_product_id), '{}') INTO v_stored
  FROM purchase_order_items
  WHERE po_id = p_po_id AND vendor_product_id IS NOT NULL;

  -- What each link cost on this PO before the edit.
  SELECT COALESCE(jsonb_object_agg(vendor_product_id::TEXT, cost_price), '{}') INTO v_old_costs
  FROM purchase_order_items
  WHERE po_id = p_po_id AND vendor_product_id IS NOT NULL AND cost_price IS NOT NULL;

  -- Delivery note notes, kept by line id.
  SELECT COALESCE(jsonb_object_agg(id::TEXT, dn_note), '{}') INTO v_old_notes
  FROM purchase_order_items
  WHERE po_id = p_po_id AND dn_note IS NOT NULL;

  -- Units, kept by line id: a line may keep a retired one.
  SELECT COALESCE(jsonb_object_agg(id::TEXT, unit_id), '{}') INTO v_old_units
  FROM purchase_order_items
  WHERE po_id = p_po_id AND unit_id IS NOT NULL;

  DELETE FROM purchase_order_items WHERE po_id = p_po_id;

  FOR it IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_line    := v_line + 1;
    v_offered := NULLIF(it->>'offeredItemId','')::BIGINT;
    v_link    := NULLIF(it->>'vendorProductId','')::BIGINT;
    v_vendor  := NULLIF(it->>'vendorId','')::BIGINT;

    -- The supplier offers this product.
    IF (v_link IS NOT NULL OR v_vendor IS NOT NULL) AND v_offered IS NULL THEN
      RAISE EXCEPTION 'Pilih produk yang ditawarkan sebelum memilih vendor.'
        USING ERRCODE = 'P0014';
    END IF;
    IF v_link IS NOT NULL THEN
      SELECT vendor_id INTO v_link_vendor
      FROM vendor_products WHERE id = v_link AND item_id = v_offered;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Vendor ini tidak menyediakan produk tersebut. Pilih vendor lain.'
          USING ERRCODE = 'P0014';
      END IF;
      -- A new pick is linked like a vendor id.
      IF NOT v_link = ANY (v_stored) THEN
        v_link := fn_link_vendor_item(
          v_link_vendor, v_offered, NULLIF(it->>'costPrice','')::NUMERIC, p_user_id);
      END IF;
    ELSIF v_vendor IS NOT NULL THEN
      v_link := fn_link_vendor_item(
        v_vendor, v_offered, NULLIF(it->>'costPrice','')::NUMERIC, p_user_id);
    END IF;

    -- A typed Link Produk goes on the line's vendor link; none keeps it.
    IF it ? 'productUrl' AND v_link IS NOT NULL THEN
      UPDATE vendor_products
         SET product_url = NULLIF(BTRIM(it->>'productUrl'), ''), updated_by = p_user_id
       WHERE id = v_link
         AND product_url IS DISTINCT FROM NULLIF(BTRIM(it->>'productUrl'), '');
    END IF;

    -- A line keeps its stored unit, retired or not, but picks no retired one.
    PERFORM fn_refuse_retired_unit(
      NULLIF(it->>'unitId','')::SMALLINT, (v_old_units->>(it->>'id'))::SMALLINT, NULL);

    INSERT INTO purchase_order_items (
      po_id, quotation_item_id, line_number, item_type,
      offered_item_id, vendor_product_id, item_name, item_code,
      qty, unit_id, selling_price, cost_price,
      discount_pct, is_available, ship_destination, dn_note,
      created_by, updated_by
    ) VALUES (
      p_po_id,
      NULLIF(it->>'quotationItemId','')::BIGINT,
      v_line,
      'product',
      v_offered,
      v_link,
      COALESCE(it->>'itemName',''),
      NULLIF(it->>'itemCode',''),
      COALESCE(NULLIF(it->>'qty','')::NUMERIC, 0),
      NULLIF(it->>'unitId','')::SMALLINT,
      COALESCE(NULLIF(it->>'sellingPrice','')::NUMERIC, 0),
      NULLIF(it->>'costPrice','')::NUMERIC,
      p_discount_pct,
      COALESCE((it->>'isAvailable')::BOOLEAN, TRUE),
      NULLIF(it->>'shipDestination',''),
      v_old_notes->>(it->>'id'),
      p_user_id,
      p_user_id
    );

    -- A changed harga beli is the catalog's current price for that vendor.
    v_cost := NULLIF(it->>'costPrice','')::NUMERIC;
    IF v_link IS NOT NULL AND v_cost > 0
       AND (v_old_costs->>(v_link::TEXT))::NUMERIC IS DISTINCT FROM v_cost THEN
      UPDATE vendor_products
         SET cost_price = v_cost, last_quoted_at = NOW(), updated_by = p_user_id
       WHERE id = v_link AND cost_price IS DISTINCT FROM v_cost;
    END IF;
  END LOOP;

  -- Address, a charge or days keep the line, as on the quotation.
  IF NULLIF(TRIM(p_shipping_address), '') IS NOT NULL OR COALESCE(p_shipping_cost, 0) > 0
     OR p_shipping_days IS NOT NULL THEN
    v_line := v_line + 1;
    INSERT INTO purchase_order_items (
      po_id, line_number, item_type,
      item_name, qty, unit_id, selling_price,
      discount_pct, is_available, ship_destination, shipping_days,
      created_by, updated_by
    ) VALUES (
      p_po_id,
      v_line,
      'shipping',
      'SHIPPING' || COALESCE(' - ' || NULLIF(TRIM(p_shipping_address), ''), ''),
      1,
      (SELECT id FROM units WHERE code = 'UNIT' LIMIT 1),
      COALESCE(p_shipping_cost, 0),
      0,
      TRUE,
      NULLIF(TRIM(p_shipping_address), ''),
      p_shipping_days,
      p_user_id,
      p_user_id
    );
  END IF;

  -- A delivered PO keeps what DELIVERED required.
  IF v_status = 'DELIVERED' AND NOT EXISTS (
    SELECT 1 FROM purchase_order_items
    WHERE po_id = p_po_id AND item_type = 'product' AND total_selling > 0
  ) THEN
    RAISE EXCEPTION 'Jumlah semua baris produk masih 0. Isi jumlah minimal satu baris produk.'
      USING ERRCODE = 'P0014';
  END IF;

  -- Work started keeps what the gate required.
  IF v_status IN ('ON_PROGRESS', 'DELIVERED') THEN
    IF EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
        AND (vendor_product_id IS NULL OR cost_price IS NULL OR cost_price <= 0)
    ) THEN
      RAISE EXCEPTION 'Setiap baris produk wajib memiliki vendor dan harga beli.'
        USING ERRCODE = 'P0014';
    END IF;
    IF NULLIF(TRIM(p_shipping_address), '') IS NULL AND EXISTS (
      SELECT 1 FROM purchase_order_items
      WHERE po_id = p_po_id AND item_type = 'product'
        AND NULLIF(TRIM(ship_destination), '') IS NULL
    ) THEN
      RAISE EXCEPTION 'Alamat pengiriman wajib diisi selama ada baris produk tanpa alamat tujuan.'
        USING ERRCODE = 'P0014';
    END IF;
  END IF;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.fn_update_po_items_versioned(p_po_id bigint, p_if_match integer, p_user_id bigint, p_discount_pct numeric, p_notes text, p_shipping_address text, p_shipping_days integer, p_shipping_cost numeric, p_items jsonb, p_shipping_ppn boolean DEFAULT NULL::boolean, p_ppn_enabled boolean DEFAULT NULL::boolean, p_payment_terms text DEFAULT NULL::text, p_client_ref_no text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_current INT;
  v_new     INT;
BEGIN
  SELECT row_version INTO v_current
  FROM purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PO tidak ditemukan. Muat ulang halaman.' USING ERRCODE = 'P0011';
  END IF;

  IF v_current <> p_if_match THEN
    RAISE EXCEPTION 'Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.'
      USING ERRCODE = 'P0010';
  END IF;

  PERFORM fn_update_po_items(
    p_po_id, p_user_id, p_discount_pct, p_notes,
    p_shipping_address, p_shipping_days, p_shipping_cost, p_items, p_shipping_ppn,
    p_ppn_enabled, p_payment_terms, p_client_ref_no
  );

  SELECT row_version INTO v_new FROM purchase_orders WHERE id = p_po_id;
  RETURN v_new;
END;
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
  v_replaces_id   BIGINT;
  v_ppn_on        BOOLEAN;
  v_ship_ppn      BOOLEAN;
  v_terms         TEXT;
  v_ref           TEXT;
  v_dn            TEXT;
  v_base          TEXT;
  v_prior         INTEGER;
BEGIN
  -- A cancelled invoice is void, so only a live one makes this a no-op.
  SELECT id INTO v_inv_id FROM invoices
  WHERE po_id = p_po_id AND status <> 'cancelled';
  IF v_inv_id IS NOT NULL THEN
    RETURN v_inv_id;
  END IF;

  SELECT quotation_id, company_client_id, ppn_enabled, shipping_ppn,
         NULLIF(btrim(payment_terms), ''), NULLIF(btrim(client_ref_no), '')
  INTO v_quotation_id, v_company_id, v_ppn_on, v_ship_ppn, v_terms, v_ref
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

  SELECT COALESCE(SUM(subtotal), 0) INTO v_dpp
  FROM purchase_order_items WHERE po_id = p_po_id;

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
    invoice_date, due_date, subtotal, dpp,
    status, faktur_type, replaces_invoice_id, created_by, updated_by, ppn_enabled, shipping_ppn
  )
  SELECT
    v_inv_no, v_quotation_id, p_po_id, v_company_id,
    cc.name, cc.npwp, cc.address, v_terms, v_ref,
    CURRENT_DATE, CURRENT_DATE + COALESCE(fn_terms_days(v_terms), 30),
    v_dpp, v_dpp,
    'draft',
    CASE WHEN v_replaces_id IS NULL THEN 'Normal' ELSE 'Pengganti' END,
    v_replaces_id,
    p_user_id, p_user_id, v_ppn_on, v_ship_ppn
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
      WHEN pi.item_type = 'product' THEN pi.selling_price * (1 - pi.discount_pct / 100)
      ELSE pi.selling_price
    END,
    pi.selling_price,
    pi.cost_price,
    pi.ship_destination,
    CASE pi.item_type WHEN 'shipping' THEN 'J' ELSE 'B' END,
    pi.subtotal,
    -- Without PPN the line carries no tax base, rate or PPN.
    CASE WHEN tx.taxed THEN ROUND(pi.subtotal * 11.0 / 12.0, 2) ELSE 0.00 END,
    CASE WHEN tx.taxed THEN 12.00 ELSE 0.00 END,
    CASE WHEN tx.taxed THEN ROUND(ROUND(pi.subtotal * 11.0 / 12.0, 2) * 0.12, 2) ELSE 0.00 END,
    p_user_id, p_user_id
  FROM purchase_order_items pi
  LEFT JOIN units u ON u.id = pi.unit_id
  -- Shipping may be billed without PPN.
  CROSS JOIN LATERAL (
    SELECT v_ppn_on AND (pi.item_type = 'product' OR v_ship_ppn) AS taxed
  ) tx
  WHERE pi.po_id = p_po_id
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

  -- Realised discount = gross line amounts minus the net subtotals that make
  -- up dpp. Read from purchase_order_items: invoice_items.unit_price is
  -- already net, so the same difference there would be zero. Gross is rounded
  -- per line, matching both the generated subtotal column and the per-line
  -- Amount printed on the PDF, so shipping lines contribute exactly 0.
  UPDATE invoices SET total_discount = (
    SELECT COALESCE(SUM(ROUND(pi.qty * pi.selling_price, 2)) - SUM(pi.subtotal), 0)
    FROM purchase_order_items pi
    WHERE pi.po_id = p_po_id
  )
  WHERE id = v_inv_id;

  RETURN v_inv_id;
END;
$function$
;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION public.trg_fn_protect_quotation_discount()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.discount_pct IS DISTINCT FROM OLD.discount_pct
     AND OLD.status != 'draft' THEN
    RAISE EXCEPTION
      'Diskon quotation % hanya dapat diubah saat berstatus Draf. Status saat ini %. Buat revisi untuk mengubahnya.',
      OLD.quotation_no, fn_quotation_status_label(OLD.status)
      USING ERRCODE = 'P0013';
  END IF;
  RETURN NEW;
END;
$function$
;
-- +goose StatementEnd

ALTER TABLE quotation_items ALTER COLUMN discount_amount SET EXPRESSION AS (CASE
    WHEN item_type = 'product' THEN qty * selling_price * (discount_pct / 100)
    ELSE 0
  END);
ALTER TABLE quotation_items ALTER COLUMN subtotal SET EXPRESSION AS (CASE
    WHEN item_type = 'product' THEN qty * selling_price * (1 - discount_pct / 100)
    ELSE qty * selling_price
  END);
ALTER TABLE quotation_items DROP COLUMN discount_share;
ALTER TABLE purchase_order_items ALTER COLUMN discount_amount SET EXPRESSION AS (CASE
    WHEN item_type = 'product' THEN qty * selling_price * (discount_pct / 100)
    ELSE 0
  END);
ALTER TABLE purchase_order_items ALTER COLUMN subtotal SET EXPRESSION AS (CASE
    WHEN item_type = 'product' THEN qty * selling_price * (1 - discount_pct / 100)
    ELSE qty * selling_price
  END);
ALTER TABLE purchase_order_items DROP COLUMN discount_share;
ALTER TABLE invoices DROP COLUMN discount_steps;
ALTER TABLE quotations DROP COLUMN discount_steps;
ALTER TABLE purchase_orders DROP COLUMN discount_steps;
