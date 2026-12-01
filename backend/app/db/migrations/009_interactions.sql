CREATE UNIQUE INDEX resumes_account_identity ON resumes(telegram_id,id);
CREATE UNIQUE INDEX offers_team_identity ON offers(team_id,id);

CREATE TABLE interactions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    candidate_id bigint NOT NULL REFERENCES participant_accounts(telegram_id) ON DELETE RESTRICT,
    employer_id bigint NOT NULL REFERENCES participant_accounts(telegram_id) ON DELETE RESTRICT,
    resume_id uuid NOT NULL,
    offer_id uuid NOT NULL,
    team_id uuid NOT NULL,
    direction text NOT NULL CHECK (direction IN ('application','invitation')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN
        ('pending','reviewing','discussion','declined','withdrawn','completed','closed')),
    version integer NOT NULL DEFAULT 1,
    offer_snapshot jsonb NOT NULL,
    resume_snapshot jsonb,
    resume_title text NOT NULL,
    message text NOT NULL DEFAULT '' CHECK (length(message)<=1000),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    due_at timestamptz,
    first_response_at timestamptz,
    ended_at timestamptz,
    candidate_confirmed boolean NOT NULL DEFAULT false,
    employer_confirmed boolean NOT NULL DEFAULT false,
    FOREIGN KEY(candidate_id,resume_id) REFERENCES resumes(telegram_id,id) ON DELETE RESTRICT,
    FOREIGN KEY(team_id,offer_id) REFERENCES offers(team_id,id) ON DELETE RESTRICT,
    FOREIGN KEY(employer_id,team_id) REFERENCES teams(owner_id,id) ON DELETE RESTRICT,
    CHECK (candidate_id<>employer_id),
    CHECK (direction='invitation' OR resume_snapshot IS NOT NULL),
    CHECK ((status IN ('declined','withdrawn','completed','closed')) = (ended_at IS NOT NULL)),
    CHECK ((status='completed') = (candidate_confirmed AND employer_confirmed))
);
CREATE UNIQUE INDEX interactions_active_pair ON interactions(candidate_id,offer_id)
 WHERE status IN ('pending','reviewing','discussion');
CREATE INDEX interactions_candidate_recent ON interactions(candidate_id,updated_at DESC,id DESC);
CREATE INDEX interactions_offer_status ON interactions(offer_id,status,updated_at DESC,id DESC);
CREATE INDEX interactions_team_status ON interactions(team_id,status);
CREATE INDEX interactions_resume ON interactions(resume_id);

CREATE TABLE interaction_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    interaction_id uuid NOT NULL REFERENCES interactions(id) ON DELETE CASCADE,
    actor text NOT NULL CHECK (actor IN ('candidate','employer')),
    kind text NOT NULL,
    status text NOT NULL,
    note text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    seen_at timestamptz
);
CREATE INDEX interaction_events_timeline ON interaction_events(interaction_id,id DESC);
CREATE INDEX interaction_events_unread ON interaction_events(interaction_id,actor,id)
 WHERE seen_at IS NULL;

CREATE TABLE interaction_requests (
    actor_id bigint NOT NULL REFERENCES participant_accounts(telegram_id),
    request_id uuid NOT NULL,
    signature text NOT NULL,
    interaction_id uuid NOT NULL REFERENCES interactions(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (actor_id,request_id)
);
CREATE INDEX interaction_requests_rate ON interaction_requests(actor_id,created_at);

CREATE TABLE interaction_contacts (
    interaction_id uuid NOT NULL REFERENCES interactions(id) ON DELETE CASCADE,
    side text NOT NULL CHECK (side IN ('candidate','employer')),
    username text NOT NULL,
    shared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (interaction_id,side)
);

CREATE FUNCTION protect_interaction_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.candidate_id,NEW.employer_id,NEW.resume_id,NEW.offer_id,NEW.team_id,NEW.direction,NEW.offer_snapshot,
        NEW.message,NEW.created_at,NEW.due_at,NEW.resume_title)
    IS DISTINCT FROM ROW(OLD.candidate_id,OLD.employer_id,OLD.resume_id,OLD.offer_id,OLD.team_id,OLD.direction,
        OLD.offer_snapshot,OLD.message,OLD.created_at,OLD.due_at,OLD.resume_title)
 OR (NEW.resume_snapshot IS DISTINCT FROM OLD.resume_snapshot AND NOT
    (OLD.resume_snapshot IS NULL AND OLD.direction='invitation' AND OLD.status='pending'
     AND NEW.status='discussion' AND NEW.resume_snapshot IS NOT NULL))
 THEN RAISE EXCEPTION 'Immutable interaction terms'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER interactions_keep_terms BEFORE UPDATE ON interactions
 FOR EACH ROW EXECUTE FUNCTION protect_interaction_snapshot();
