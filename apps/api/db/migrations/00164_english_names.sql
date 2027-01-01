-- +goose Up
-- Names say what they hold.
ALTER TABLE quotations RENAME COLUMN total_produk TO product_total;
ALTER TABLE quotations RENAME COLUMN dpp_nilai_lain TO other_tax_base;
ALTER TABLE invoices RENAME COLUMN dpp_nilai_lain TO other_tax_base;
ALTER TABLE invoice_items RENAME COLUMN dpp_nilai_lain TO other_tax_base;
ALTER TABLE invoices RENAME COLUMN faktur_type TO tax_invoice_type;
ALTER TABLE purchases RENAME COLUMN faktur_no TO tax_invoice_no;
ALTER TABLE purchases RENAME COLUMN faktur_date TO tax_invoice_date;
ALTER TABLE purchase_orders RENAME COLUMN file_url TO file_object_key;
ALTER VIEW v_payables RENAME COLUMN faktur_no TO tax_invoice_no;
ALTER VIEW v_payables RENAME COLUMN faktur_date TO tax_invoice_date;
ALTER VIEW v_po_totals RENAME COLUMN po_total_produk TO po_product_total;
ALTER VIEW v_po_totals RENAME COLUMN po_dpp_nilai_lain TO po_other_tax_base;
ALTER TABLE invoices RENAME CONSTRAINT invoices_faktur_type_check TO invoices_tax_invoice_type_check;
ALTER TABLE purchases RENAME CONSTRAINT purchases_faktur_no_check TO purchases_tax_invoice_no_check;
ALTER TABLE purchases RENAME CONSTRAINT purchases_faktur_shape TO purchases_tax_invoice_shape;
ALTER TABLE quotation_item_requests RENAME CONSTRAINT uq_qir_quotation_line TO uq_item_request_quotation_line;
ALTER TABLE quotation_item_requests RENAME CONSTRAINT ck_qir_qty_positive TO ck_item_request_qty_positive;
ALTER TABLE quotation_item_requests RENAME CONSTRAINT ck_qir_request_impa TO ck_item_request_impa;
ALTER INDEX idx_qir_matched_item RENAME TO idx_item_request_matched_item;
ALTER INDEX idx_qir_text_trgm RENAME TO idx_item_request_text_trgm;
ALTER INDEX idx_qir_status RENAME TO idx_item_request_status;
ALTER INDEX idx_qir_source RENAME TO idx_item_request_source;
ALTER TRIGGER trg_qir_lock_parent ON quotation_item_requests RENAME TO trg_item_request_lock_parent;
ALTER TRIGGER trg_qir_updated_at ON quotation_item_requests RENAME TO trg_item_request_updated_at;
ALTER TRIGGER trg_qir_impa ON quotation_item_requests RENAME TO trg_item_request_impa;
ALTER FUNCTION trg_fn_qir_lock_parent() RENAME TO trg_fn_item_request_lock_parent;
ALTER FUNCTION trg_fn_qir_impa() RENAME TO trg_fn_item_request_impa;
ALTER FUNCTION fn_payment_slip RENAME TO fn_set_withholding_slip;
ALTER FUNCTION fn_invoice_settled RENAME TO fn_invoice_settled_amount;
ALTER FUNCTION fn_invoice_held RENAME TO fn_invoice_held_amount;
ALTER FUNCTION fn_price_in_unit RENAME TO fn_item_sold_in_unit;
ALTER FUNCTION fn_quotation_line_of RENAME TO fn_quotation_require_line;
ALTER FUNCTION fn_quotation_part_held RENAME TO fn_quotation_require_part_held;
ALTER FUNCTION fn_quotation_part_free RENAME TO fn_quotation_require_part_free;

-- Bodies follow the new names.
-- +goose StatementBegin
DO $$
DECLARE
  v_from TEXT[] := ARRAY[
    'total_produk', 'dpp_nilai_lain', 'faktur_type', 'faktur_date', 'faktur_no', 'fakturDate',
    'fakturNo', 'file_url', 'fn_payment_slip', 'fn_invoice_settled', 'fn_invoice_held',
    'fn_price_in_unit', 'fn_quotation_line_of', 'fn_quotation_part_held',
    'fn_quotation_part_free'];
  v_to TEXT[] := ARRAY[
    'product_total', 'other_tax_base', 'tax_invoice_type', 'tax_invoice_date',
    'tax_invoice_no', 'taxInvoiceDate', 'taxInvoiceNo', 'file_object_key',
    'fn_set_withholding_slip', 'fn_invoice_settled_amount', 'fn_invoice_held_amount',
    'fn_item_sold_in_unit', 'fn_quotation_require_line', 'fn_quotation_require_part_held',
    'fn_quotation_require_part_free'];
  r     RECORD;
  v_new TEXT;
BEGIN
  FOR r IN
    SELECT p.oid, pg_get_functiondef(p.oid) AS def
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
  LOOP
    v_new := r.def;
    FOR i IN 1 .. cardinality(v_from) LOOP
      v_new := regexp_replace(v_new, v_from[i] || '(?![a-z_])', v_to[i], 'g');
    END LOOP;
    CONTINUE WHEN v_new = r.def;
    -- A replace cannot rename parameters.
    IF split_part(v_new, 'AS $function$', 1) <> split_part(r.def, 'AS $function$', 1) THEN
      EXECUTE format('DROP FUNCTION %s', r.oid::regprocedure);
    END IF;
    EXECUTE v_new;
  END LOOP;
END;
$$;
-- +goose StatementEnd

-- +goose Down
ALTER TABLE quotations RENAME COLUMN product_total TO total_produk;
ALTER TABLE quotations RENAME COLUMN other_tax_base TO dpp_nilai_lain;
ALTER TABLE invoices RENAME COLUMN other_tax_base TO dpp_nilai_lain;
ALTER TABLE invoice_items RENAME COLUMN other_tax_base TO dpp_nilai_lain;
ALTER TABLE invoices RENAME COLUMN tax_invoice_type TO faktur_type;
ALTER TABLE purchases RENAME COLUMN tax_invoice_no TO faktur_no;
ALTER TABLE purchases RENAME COLUMN tax_invoice_date TO faktur_date;
ALTER TABLE purchase_orders RENAME COLUMN file_object_key TO file_url;
ALTER VIEW v_payables RENAME COLUMN tax_invoice_no TO faktur_no;
ALTER VIEW v_payables RENAME COLUMN tax_invoice_date TO faktur_date;
ALTER VIEW v_po_totals RENAME COLUMN po_product_total TO po_total_produk;
ALTER VIEW v_po_totals RENAME COLUMN po_other_tax_base TO po_dpp_nilai_lain;
ALTER TABLE invoices RENAME CONSTRAINT invoices_tax_invoice_type_check TO invoices_faktur_type_check;
ALTER TABLE purchases RENAME CONSTRAINT purchases_tax_invoice_no_check TO purchases_faktur_no_check;
ALTER TABLE purchases RENAME CONSTRAINT purchases_tax_invoice_shape TO purchases_faktur_shape;
ALTER TABLE quotation_item_requests RENAME CONSTRAINT uq_item_request_quotation_line TO uq_qir_quotation_line;
ALTER TABLE quotation_item_requests RENAME CONSTRAINT ck_item_request_qty_positive TO ck_qir_qty_positive;
ALTER TABLE quotation_item_requests RENAME CONSTRAINT ck_item_request_impa TO ck_qir_request_impa;
ALTER INDEX idx_item_request_matched_item RENAME TO idx_qir_matched_item;
ALTER INDEX idx_item_request_text_trgm RENAME TO idx_qir_text_trgm;
ALTER INDEX idx_item_request_status RENAME TO idx_qir_status;
ALTER INDEX idx_item_request_source RENAME TO idx_qir_source;
ALTER TRIGGER trg_item_request_lock_parent ON quotation_item_requests RENAME TO trg_qir_lock_parent;
ALTER TRIGGER trg_item_request_updated_at ON quotation_item_requests RENAME TO trg_qir_updated_at;
ALTER TRIGGER trg_item_request_impa ON quotation_item_requests RENAME TO trg_qir_impa;
ALTER FUNCTION trg_fn_item_request_lock_parent() RENAME TO trg_fn_qir_lock_parent;
ALTER FUNCTION trg_fn_item_request_impa() RENAME TO trg_fn_qir_impa;
ALTER FUNCTION fn_set_withholding_slip RENAME TO fn_payment_slip;
ALTER FUNCTION fn_invoice_settled_amount RENAME TO fn_invoice_settled;
ALTER FUNCTION fn_invoice_held_amount RENAME TO fn_invoice_held;
ALTER FUNCTION fn_item_sold_in_unit RENAME TO fn_price_in_unit;
ALTER FUNCTION fn_quotation_require_line RENAME TO fn_quotation_line_of;
ALTER FUNCTION fn_quotation_require_part_held RENAME TO fn_quotation_part_held;
ALTER FUNCTION fn_quotation_require_part_free RENAME TO fn_quotation_part_free;

-- Bodies follow the new names.
-- +goose StatementBegin
DO $$
DECLARE
  v_from TEXT[] := ARRAY[
    'product_total', 'other_tax_base', 'tax_invoice_type', 'tax_invoice_date',
    'tax_invoice_no', 'taxInvoiceDate', 'taxInvoiceNo', 'file_object_key',
    'fn_set_withholding_slip', 'fn_invoice_settled_amount', 'fn_invoice_held_amount',
    'fn_item_sold_in_unit', 'fn_quotation_require_line', 'fn_quotation_require_part_held',
    'fn_quotation_require_part_free'];
  v_to TEXT[] := ARRAY[
    'total_produk', 'dpp_nilai_lain', 'faktur_type', 'faktur_date', 'faktur_no', 'fakturDate',
    'fakturNo', 'file_url', 'fn_payment_slip', 'fn_invoice_settled', 'fn_invoice_held',
    'fn_price_in_unit', 'fn_quotation_line_of', 'fn_quotation_part_held',
    'fn_quotation_part_free'];
  r     RECORD;
  v_new TEXT;
BEGIN
  FOR r IN
    SELECT p.oid, pg_get_functiondef(p.oid) AS def
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
  LOOP
    v_new := r.def;
    FOR i IN 1 .. cardinality(v_from) LOOP
      v_new := regexp_replace(v_new, v_from[i] || '(?![a-z_])', v_to[i], 'g');
    END LOOP;
    CONTINUE WHEN v_new = r.def;
    -- A replace cannot rename parameters.
    IF split_part(v_new, 'AS $function$', 1) <> split_part(r.def, 'AS $function$', 1) THEN
      EXECUTE format('DROP FUNCTION %s', r.oid::regprocedure);
    END IF;
    EXECUTE v_new;
  END LOOP;
END;
$$;
-- +goose StatementEnd
