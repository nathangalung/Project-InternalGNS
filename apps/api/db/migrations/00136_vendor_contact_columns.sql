-- +goose Up
-- Vendor contact as plain columns.
ALTER TABLE vendors
  ADD COLUMN contact_name VARCHAR(255),
  ADD COLUMN phone VARCHAR(32),
  ADD COLUMN email VARCHAR(255);

-- Backfill keeps updated_at as it was.
ALTER TABLE vendors DISABLE TRIGGER trg_vendors_updated_at;
UPDATE vendors
   SET contact_name = NULLIF(BTRIM(contact_info->>'name'), ''),
       phone        = NULLIF(BTRIM(contact_info->>'phone'), ''),
       email        = NULLIF(BTRIM(contact_info->>'email'), '')
 WHERE contact_info IS NOT NULL;
ALTER TABLE vendors ENABLE TRIGGER trg_vendors_updated_at;
ALTER TABLE vendors DROP COLUMN contact_info;

ALTER TABLE vendors ADD CONSTRAINT vendors_phone_check
  CHECK (phone IS NULL OR LENGTH(REGEXP_REPLACE(phone, '\D', '', 'g')) BETWEEN 9 AND 15) NOT VALID;
COMMENT ON CONSTRAINT vendors_phone_check ON vendors IS
  'Phone must be 9..15 digits (digit count only, formatting ignored), trunk 0 included. NULL allowed.';

-- +goose StatementBegin
DO $$
DECLARE
  bad INT;
BEGIN
  SELECT COUNT(*) INTO bad FROM vendors
   WHERE phone IS NOT NULL AND LENGTH(REGEXP_REPLACE(phone, '\D', '', 'g')) NOT BETWEEN 9 AND 15;
  IF bad = 0 THEN
    ALTER TABLE vendors VALIDATE CONSTRAINT vendors_phone_check;
  ELSE
    RAISE NOTICE 'vendors_phone_check left NOT VALID, % rows break it', bad;
  END IF;
END
$$;
-- +goose StatementEnd

-- Vendor reach gates only new POs.
ALTER TABLE purchase_orders ADD COLUMN vendor_reach_gated BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE purchase_orders ALTER COLUMN vendor_reach_gated SET DEFAULT TRUE;
COMMENT ON COLUMN purchase_orders.vendor_reach_gated IS
  'TRUE when the PO gate asks each line vendor for Link Toko, phone or email. POs before 00136 are FALSE.';

-- +goose Down
ALTER TABLE purchase_orders DROP COLUMN vendor_reach_gated;
ALTER TABLE vendors ADD COLUMN contact_info JSONB;
ALTER TABLE vendors DISABLE TRIGGER trg_vendors_updated_at;
UPDATE vendors
   SET contact_info = NULLIF(JSONB_STRIP_NULLS(JSONB_BUILD_OBJECT(
         'name', contact_name, 'phone', phone, 'email', email)), '{}'::JSONB);
ALTER TABLE vendors ENABLE TRIGGER trg_vendors_updated_at;
ALTER TABLE vendors DROP CONSTRAINT vendors_phone_check;
ALTER TABLE vendors DROP COLUMN contact_name, DROP COLUMN phone, DROP COLUMN email;
