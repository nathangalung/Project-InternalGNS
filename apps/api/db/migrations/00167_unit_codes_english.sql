-- +goose Up
-- Every document reads the code live.
DELETE FROM unit_aliases WHERE alias = 'SHT';

UPDATE units u
   SET code = v.new_code
  FROM (VALUES ('LBR', 'SHT'), ('KRT', 'CARAT'), ('KEG', 'ACT'),
               ('LAP', 'RPT'), ('BHN', 'MTL')) v(old_code, new_code)
 WHERE u.code = v.old_code;

-- Invoice lines store their code.
UPDATE invoice_items ii
   SET unit_code = u.code
  FROM units u
 WHERE ii.unit_id = u.id
   AND (ii.unit_code, u.code) IN (('LBR', 'SHT'), ('KRT', 'CARAT'), ('KEG', 'ACT'),
                                  ('LAP', 'RPT'), ('BHN', 'MTL'));

-- The old code still resolves.
INSERT INTO unit_aliases (alias, unit_id)
SELECT 'LBR', u.id FROM units u WHERE u.code = 'SHT'
ON CONFLICT (alias) DO NOTHING;

-- +goose Down
DELETE FROM unit_aliases WHERE alias = 'LBR';

UPDATE units u
   SET code = v.old_code
  FROM (VALUES ('LBR', 'SHT'), ('KRT', 'CARAT'), ('KEG', 'ACT'),
               ('LAP', 'RPT'), ('BHN', 'MTL')) v(old_code, new_code)
 WHERE u.code = v.new_code;

UPDATE invoice_items ii
   SET unit_code = u.code
  FROM units u
 WHERE ii.unit_id = u.id
   AND (u.code, ii.unit_code) IN (('LBR', 'SHT'), ('KRT', 'CARAT'), ('KEG', 'ACT'),
                                  ('LAP', 'RPT'), ('BHN', 'MTL'));

INSERT INTO unit_aliases (alias, unit_id)
SELECT 'SHT', u.id FROM units u WHERE u.code = 'LBR'
ON CONFLICT (alias) DO NOTHING;
