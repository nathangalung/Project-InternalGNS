-- +goose Up
-- Messages write digits, never first.
-- +goose StatementBegin
DO $$
DECLARE
  v_from TEXT[] := ARRAY[
    'Minimal satu rekening',
    'minimal satu baris',
    'paling banyak dua desimal',
    'Satu pembelian paling banyak',
    'terkirim dua kali',
    '% baris produk belum lengkap.',
    '% produk belum dicek.',
    '%s %s %s diretur ke vendor, uang kembali %s',
    '%s %s %s dikembalikan ke stok',
    'Every return names one received line.',
    'None named, the oldest active one.',
    'One qty 0 line is allowed; an all-zero PO would bill Rp 0.',
    'so what is sent needs one.',
    'so only a live one makes this a no-op.',
    'replaces yet is the one corrected.',
    'Shares left out: one nominal step.',
    'Two decimals, never negative.',
    'of a delivered PO without a live one.',
    'One maker at a time.',
    'One full cycle visits every number once.',
    'Pad to five digits; lpad alone would cut a sixth.',
    'may carry two old numbers.',
    'A vendor link names one product.',
    '-- One row per item.',
    'No unit, or the one the row already has, is always fine.',
    'so the revision asks for a current one.',
    'One line, one cost owner.',
    'a line may keep a retired one.',
    'but picks no retired one.',
    'so a trigger never moves one',
    '''dipindahkan ke stok''',
    '''dialihkan ke stok, masuk saat barang diterima''',
    'format(''%s %s %s dari %s %s'', fn_qty_text(p_qty), l.unit_code, l.item_name, v_p.purchase_no, v_note)',
    'format(''%s %s %s %s'', fn_qty_text(p_qty), l.unit_code, l.item_name, v_note)'];
  v_to TEXT[] := ARRAY[
    'Minimal 1 rekening',
    'minimal 1 baris',
    'paling banyak 2 desimal',
    'Setiap pembelian paling banyak',
    'terkirim 2 kali',
    'Ada % baris produk belum lengkap.',
    'Ada % produk belum dicek.',
    'Diretur ke vendor: %s %s %s, uang kembali %s',
    'Dikembalikan ke stok: %s %s %s',
    'Every return names a received line.',
    'None named, the oldest active.',
    'A qty 0 line is allowed, an all-zero PO would bill Rp 0.',
    'so a sent quotation needs it.',
    'so only a live invoice makes this a no-op.',
    'replaces yet is corrected.',
    'Shares left out: a single nominal step.',
    'At most 2 decimals, never negative.',
    'of a delivered PO without a live invoice.',
    'A single maker at a time.',
    'A full cycle visits every number once.',
    'Pad to 5 digits, lpad alone would cut more.',
    'may carry 2 old numbers.',
    'A vendor link names a single product.',
    '-- A single row per item.',
    'No unit, or the unit the row already has, is always fine.',
    'so the revision asks for a current unit.',
    'Each line has a single cost owner.',
    'a line may keep a retired unit.',
    'but picks no retired unit.',
    'so a trigger never moves it',
    '''Dipindahkan ke stok''',
    '''Dialihkan ke stok, masuk saat barang diterima''',
    'format(''%s: %s %s %s dari %s'', v_note, fn_qty_text(p_qty), l.unit_code, l.item_name, v_p.purchase_no)',
    'format(''%s: %s %s %s'', v_note, fn_qty_text(p_qty), l.unit_code, l.item_name)'];
  r     RECORD;
  v_new TEXT;
BEGIN
  FOR r IN
    SELECT pg_get_functiondef(p.oid) AS def
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
  LOOP
    v_new := r.def;
    FOR i IN 1 .. cardinality(v_from) LOOP
      v_new := replace(v_new, v_from[i], v_to[i]);
    END LOOP;
    CONTINUE WHEN v_new = r.def;
    EXECUTE v_new;
  END LOOP;
END;
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $$
DECLARE
  v_from TEXT[] := ARRAY[
    'Minimal 1 rekening',
    'minimal 1 baris',
    'paling banyak 2 desimal',
    'Setiap pembelian paling banyak',
    'terkirim 2 kali',
    'Ada % baris produk belum lengkap.',
    'Ada % produk belum dicek.',
    'Diretur ke vendor: %s %s %s, uang kembali %s',
    'Dikembalikan ke stok: %s %s %s',
    'Every return names a received line.',
    'None named, the oldest active.',
    'A qty 0 line is allowed, an all-zero PO would bill Rp 0.',
    'so a sent quotation needs it.',
    'so only a live invoice makes this a no-op.',
    'replaces yet is corrected.',
    'Shares left out: a single nominal step.',
    'At most 2 decimals, never negative.',
    'of a delivered PO without a live invoice.',
    'A single maker at a time.',
    'A full cycle visits every number once.',
    'Pad to 5 digits, lpad alone would cut more.',
    'may carry 2 old numbers.',
    'A vendor link names a single product.',
    '-- A single row per item.',
    'No unit, or the unit the row already has, is always fine.',
    'so the revision asks for a current unit.',
    'Each line has a single cost owner.',
    'a line may keep a retired unit.',
    'but picks no retired unit.',
    'so a trigger never moves it',
    '''Dipindahkan ke stok''',
    '''Dialihkan ke stok, masuk saat barang diterima''',
    'format(''%s: %s %s %s dari %s'', v_note, fn_qty_text(p_qty), l.unit_code, l.item_name, v_p.purchase_no)',
    'format(''%s: %s %s %s'', v_note, fn_qty_text(p_qty), l.unit_code, l.item_name)'];
  v_to TEXT[] := ARRAY[
    'Minimal satu rekening',
    'minimal satu baris',
    'paling banyak dua desimal',
    'Satu pembelian paling banyak',
    'terkirim dua kali',
    '% baris produk belum lengkap.',
    '% produk belum dicek.',
    '%s %s %s diretur ke vendor, uang kembali %s',
    '%s %s %s dikembalikan ke stok',
    'Every return names one received line.',
    'None named, the oldest active one.',
    'One qty 0 line is allowed; an all-zero PO would bill Rp 0.',
    'so what is sent needs one.',
    'so only a live one makes this a no-op.',
    'replaces yet is the one corrected.',
    'Shares left out: one nominal step.',
    'Two decimals, never negative.',
    'of a delivered PO without a live one.',
    'One maker at a time.',
    'One full cycle visits every number once.',
    'Pad to five digits; lpad alone would cut a sixth.',
    'may carry two old numbers.',
    'A vendor link names one product.',
    '-- One row per item.',
    'No unit, or the one the row already has, is always fine.',
    'so the revision asks for a current one.',
    'One line, one cost owner.',
    'a line may keep a retired one.',
    'but picks no retired one.',
    'so a trigger never moves one',
    '''dipindahkan ke stok''',
    '''dialihkan ke stok, masuk saat barang diterima''',
    'format(''%s %s %s dari %s %s'', fn_qty_text(p_qty), l.unit_code, l.item_name, v_p.purchase_no, v_note)',
    'format(''%s %s %s %s'', fn_qty_text(p_qty), l.unit_code, l.item_name, v_note)'];
  r     RECORD;
  v_new TEXT;
BEGIN
  FOR r IN
    SELECT pg_get_functiondef(p.oid) AS def
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
  LOOP
    v_new := r.def;
    FOR i IN 1 .. cardinality(v_from) LOOP
      v_new := replace(v_new, v_from[i], v_to[i]);
    END LOOP;
    CONTINUE WHEN v_new = r.def;
    EXECUTE v_new;
  END LOOP;
END;
$$;
-- +goose StatementEnd
