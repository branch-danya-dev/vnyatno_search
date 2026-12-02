CREATE TABLE resume_creation (
  record_id uuid PRIMARY KEY REFERENCES resumes(id) ON DELETE CASCADE,
  step smallint NOT NULL CHECK (step BETWEEN 1 AND 5)
);
CREATE TABLE case_creation (
  record_id uuid PRIMARY KEY REFERENCES portfolio_cases(id) ON DELETE CASCADE,
  step smallint NOT NULL CHECK (step BETWEEN 1 AND 5)
);
-- Recover unfinished legacy records at their first missing required group.
INSERT INTO resume_creation(record_id,step)
SELECT id,step FROM (SELECT id, CASE
  WHEN coalesce(btrim(data->>'position'),'')='' OR coalesce(btrim(data->>'first_name'),'')=''
    OR coalesce(btrim(data->>'last_name'),'')='' THEN 1
  WHEN coalesce(btrim(data->>'about'),'')='' AND coalesce(data->'skills','[]')='[]'
    AND coalesce(data->'experience','[]')='[]' THEN 2
  WHEN coalesce(data->'employment','[]')='[]' OR coalesce(data->'formats','[]')='[]' THEN 3
  ELSE 0 END AS step FROM resumes WHERE status='draft') initial WHERE step>0;
INSERT INTO case_creation(record_id,step)
SELECT id,step FROM (SELECT id, CASE
  WHEN coalesce(btrim(data->>'title'),'')='' OR coalesce(btrim(data->>'author'),'')=''
    OR coalesce(btrim(data->>'summary'),'')='' OR coalesce(btrim(data->>'direction'),'')='' THEN 1
  WHEN coalesce(btrim(data->>'role'),'')='' OR coalesce(data->'blocks','[]')='[]' THEN 2
  ELSE 0 END AS step FROM portfolio_cases WHERE status='draft') initial WHERE step>0;
