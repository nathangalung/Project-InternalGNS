-- +goose Up
-- Phones keep their trunk 0.
ALTER TABLE company_contacts DROP CONSTRAINT company_contacts_phone_check;
ALTER TABLE company_contacts ADD CONSTRAINT company_contacts_phone_check
  CHECK (phone IS NULL OR LENGTH(REGEXP_REPLACE(phone, '\D', '', 'g')) BETWEEN 9 AND 15);
COMMENT ON CONSTRAINT company_contacts_phone_check ON company_contacts IS
  'Phone must be 9..15 digits (digit count only, formatting ignored), trunk 0 included. NULL allowed.';

-- +goose Down
ALTER TABLE company_contacts DROP CONSTRAINT company_contacts_phone_check;
ALTER TABLE company_contacts ADD CONSTRAINT company_contacts_phone_check
  CHECK (phone IS NULL OR LENGTH(REGEXP_REPLACE(phone, '\D', '', 'g')) BETWEEN 9 AND 12);
