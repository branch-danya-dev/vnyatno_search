-- Zero denotes a completed creation flow. Existing full records stay section-editable.
ALTER TABLE resumes ADD COLUMN creation_step smallint NOT NULL DEFAULT 0 CHECK (creation_step BETWEEN 0 AND 5);
ALTER TABLE portfolio_cases ADD COLUMN creation_step smallint NOT NULL DEFAULT 0 CHECK (creation_step BETWEEN 0 AND 5);
-- Recover unfinished legacy records at their first missing required group.
UPDATE resumes SET creation_step=CASE
  WHEN coalesce(btrim(data->>'position'),'')='' OR coalesce(btrim(data->>'first_name'),'')=''
    OR coalesce(btrim(data->>'last_name'),'')='' THEN 1
  WHEN coalesce(btrim(data->>'about'),'')='' AND coalesce(data->'skills','[]')='[]'
    AND coalesce(data->'experience','[]')='[]' THEN 2
  WHEN coalesce(data->'employment','[]')='[]' OR coalesce(data->'formats','[]')='[]' THEN 3
  ELSE 0 END WHERE status='draft';
UPDATE portfolio_cases SET creation_step=CASE
  WHEN coalesce(btrim(data->>'title'),'')='' OR coalesce(btrim(data->>'author'),'')=''
    OR coalesce(btrim(data->>'summary'),'')='' OR coalesce(btrim(data->>'direction'),'')='' THEN 1
  WHEN coalesce(btrim(data->>'role'),'')='' OR coalesce(data->'blocks','[]')='[]' THEN 2
  ELSE 0 END WHERE status='draft';
