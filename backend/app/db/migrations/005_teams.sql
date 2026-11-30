CREATE TABLE teams (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id bigint NOT NULL REFERENCES participant_accounts(telegram_id) ON DELETE RESTRICT,
    kind text NOT NULL CHECK (kind IN ('organization', 'startup', 'project')),
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
    data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(data) = 'object'),
    logo bytea,
    revision bigint NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    CHECK ((status = 'published') = (published_at IS NOT NULL)),
    UNIQUE (owner_id, id)
);
CREATE INDEX teams_kind_status ON teams (kind, status);
CREATE INDEX teams_published ON teams (status, published_at DESC) WHERE status='published';

CREATE TABLE account_team_selection (
    owner_id bigint PRIMARY KEY,
    team_id uuid NOT NULL,
    FOREIGN KEY (owner_id, team_id) REFERENCES teams (owner_id, id) ON DELETE CASCADE
);
