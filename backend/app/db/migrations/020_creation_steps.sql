-- Zero denotes a completed creation flow. Existing full records stay section-editable.
ALTER TABLE resumes ADD COLUMN creation_step smallint NOT NULL DEFAULT 0 CHECK (creation_step BETWEEN 0 AND 5);
ALTER TABLE portfolio_cases ADD COLUMN creation_step smallint NOT NULL DEFAULT 0 CHECK (creation_step BETWEEN 0 AND 5);
UPDATE resumes SET creation_step=1 WHERE status='draft' AND coalesce(data->>'position','')='';
UPDATE portfolio_cases SET creation_step=1 WHERE status='draft' AND coalesce(data->>'title','')='';
