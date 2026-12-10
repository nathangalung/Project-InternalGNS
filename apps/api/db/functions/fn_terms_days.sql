-- Canonical current body of fn_terms_days (deployed by migration 00128).
-- The first day count payment terms name anywhere in the text, after Net
-- or before day, days or hari, any case or spacing. Working days (hari
-- kerja, working days, business days) count as ceil(n * 7 / 5) calendar
-- days. 1 to 365, NULL otherwise, so fn_create_invoice keeps 30 days.
CREATE OR REPLACE FUNCTION public.fn_terms_days(p_terms text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  -- First count after Net or before a day word.
  SELECT CASE WHEN d.n BETWEEN 1 AND 365 THEN d.n END
  FROM (
    SELECT CASE
             WHEN COALESCE(m[2], m[3], m[5], m[6]) IS NOT NULL
             THEN ceil(COALESCE(m[1], m[4])::numeric * 7 / 5)::int
             ELSE COALESCE(m[1], m[4])::int
           END AS n
    FROM (
      SELECT regexp_match(lower(p_terms),
        '\mnet\s*(\d{1,4})(?![0-9])(?:\s*(working|business)?\s*(?:days?|hari)\M(\s+kerja\M)?)?'
        || '|(?<![0-9])(\d{1,4})\s*(working\s+|business\s+)?(?:days?|hari)\M(\s+kerja\M)?') AS m
    ) r
  ) d
$function$
