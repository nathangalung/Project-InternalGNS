-- +goose Up
-- DJP and ISO say QAT.
INSERT INTO countries (code, name, dial_code)
SELECT 'QAT', name, dial_code FROM countries WHERE code = 'OAT'
ON CONFLICT (code) DO NOTHING;
UPDATE company_client SET country_code = 'QAT' WHERE country_code = 'OAT';
UPDATE company_contacts SET country_code = 'QAT' WHERE country_code = 'OAT';
DELETE FROM countries WHERE code = 'OAT';

-- +goose Down
INSERT INTO countries (code, name, dial_code)
SELECT 'OAT', name, dial_code FROM countries WHERE code = 'QAT'
ON CONFLICT (code) DO NOTHING;
UPDATE company_client SET country_code = 'OAT' WHERE country_code = 'QAT';
UPDATE company_contacts SET country_code = 'OAT' WHERE country_code = 'QAT';
DELETE FROM countries WHERE code = 'QAT';
