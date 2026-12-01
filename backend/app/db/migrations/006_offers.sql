CREATE TABLE offers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    team_id uuid NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
    kind text NOT NULL CHECK (kind IN ('job', 'project')),
    status text NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft','published','paused','closed','archived')),
    data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(data) = 'object'),
    revision bigint NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    expires_at timestamptz,
    closed_at timestamptz,
    CHECK (status <> 'published' OR (published_at IS NOT NULL AND expires_at IS NOT NULL)),
    CHECK (status <> 'closed' OR closed_at IS NOT NULL)
);
CREATE INDEX offers_team_status ON offers(team_id, status, updated_at DESC);
CREATE INDEX offers_active_expiry ON offers(kind, expires_at) WHERE status = 'published';

CREATE VIEW active_offers AS
SELECT o.id, o.team_id, t.data->>'name' AS team_name, o.published_at, o.expires_at,
       o.data || jsonb_build_object('kind', o.kind) AS data
FROM offers o JOIN teams t ON t.id = o.team_id
WHERE o.status = 'published' AND t.status = 'published' AND o.expires_at > now();

CREATE FUNCTION pause_team_offers() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE offers SET status = 'paused', revision = revision + 1, updated_at = clock_timestamp()
    WHERE team_id = NEW.id AND status = 'published';
    RETURN NEW;
END;
$$;
CREATE TRIGGER pause_offers_with_team AFTER UPDATE OF status ON teams
FOR EACH ROW WHEN (OLD.status = 'published' AND NEW.status <> 'published')
EXECUTE FUNCTION pause_team_offers();
