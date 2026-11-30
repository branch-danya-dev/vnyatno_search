-- Convert the original M1 rows in place, retaining their foreign key to participant_accounts.
ALTER TABLE personal_profiles RENAME TO resumes;
ALTER TABLE resumes DROP CONSTRAINT personal_profiles_pkey;
ALTER TABLE resumes
    ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ADD COLUMN data jsonb NOT NULL DEFAULT '{}',
    ADD COLUMN legacy boolean NOT NULL DEFAULT true,
    ADD COLUMN listed boolean NOT NULL DEFAULT true,
    ADD COLUMN status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
    ADD COLUMN revision bigint NOT NULL DEFAULT 1,
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN published_at timestamptz,
    ADD COLUMN photo bytea,
    ADD CHECK ((status = 'published') = (published_at IS NOT NULL));

-- M1 name was free text. Keep it verbatim without guessing which part is a surname.
UPDATE resumes SET data = jsonb_build_object('first_name', name, 'position', headline,
    'about', about, 'skills', skills, 'city', city),
    listed = headline <> '' OR about <> '' OR cardinality(skills) > 0 OR city <> '';
ALTER TABLE resumes ALTER COLUMN legacy SET DEFAULT false,
    DROP COLUMN name, DROP COLUMN headline, DROP COLUMN about, DROP COLUMN skills, DROP COLUMN city;
CREATE UNIQUE INDEX resumes_legacy_owner ON resumes (telegram_id) WHERE legacy;
CREATE INDEX resumes_owner_updated ON resumes (telegram_id, updated_at DESC) WHERE listed;
CREATE INDEX resumes_published_date ON resumes (published_at DESC, id) WHERE status = 'published';
CREATE VIEW published_resumes AS SELECT id, data, published_at FROM resumes WHERE status = 'published';
