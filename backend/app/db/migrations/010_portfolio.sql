CREATE TABLE portfolio_cases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id bigint NOT NULL REFERENCES participant_accounts(telegram_id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','archived')),
    revision bigint NOT NULL DEFAULT 1,
    data jsonb NOT NULL DEFAULT '{}',
    card jsonb NOT NULL DEFAULT '{}',
    search_text text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    UNIQUE(owner_id,id),
    CHECK ((status='published') = (published_at IS NOT NULL))
);
CREATE INDEX portfolio_owner_recent ON portfolio_cases(owner_id,updated_at DESC,id);
CREATE INDEX portfolio_feed ON portfolio_cases(published_at DESC,id DESC) WHERE status='published';
CREATE INDEX portfolio_work_state ON portfolio_cases((data->>'work_state'),published_at DESC) WHERE status='published';
CREATE INDEX portfolio_terms ON portfolio_cases USING gin(discovery_vector(search_text)) WHERE status='published';
CREATE TABLE portfolio_assets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES portfolio_cases ON DELETE CASCADE,
    mime text NOT NULL CHECK(mime IN ('image/jpeg','video/mp4')),
    payload bytea NOT NULL,
    thumbnail bytea,
    size int NOT NULL CHECK(size>0),
    in_use boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX portfolio_assets_case ON portfolio_assets(case_id,id);
CREATE TABLE resume_cases (
    owner_id bigint NOT NULL,
    resume_id uuid NOT NULL,
    case_id uuid NOT NULL,
    position int NOT NULL CHECK(position>=0),
    PRIMARY KEY(resume_id,case_id),
    UNIQUE(resume_id,position),
    FOREIGN KEY(owner_id,resume_id) REFERENCES resumes(telegram_id,id) ON DELETE CASCADE,
    FOREIGN KEY(owner_id,case_id) REFERENCES portfolio_cases(owner_id,id) ON DELETE CASCADE
);
CREATE INDEX resume_cases_reverse ON resume_cases(case_id);
CREATE TABLE resume_portfolio_state (
    resume_id uuid PRIMARY KEY REFERENCES resumes(id) ON DELETE CASCADE,
    revision bigint NOT NULL
);
