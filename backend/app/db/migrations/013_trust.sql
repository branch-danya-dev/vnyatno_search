CREATE TABLE trust_rules (
    version integer PRIMARY KEY CHECK(version>0),
    published_at timestamptz NOT NULL DEFAULT now(),
    acknowledgement integer NOT NULL CHECK(acknowledgement BETWEEN 1 AND version),
    body text NOT NULL
);
INSERT INTO trust_rules(version,acknowledgement,body) VALUES(1,1,$rules$Публикуйте достоверные профессиональные сведения и только реальные вакансии и проекты.
Указывайте оплату, этапы отбора и условия тестового задания заранее. Согласуйте изменения с другой стороной.
Запрещены мошенничество, спам, угрозы, оскорбления и преследование.
Сохраняйте конфиденциальность участников. Публикуйте чужие материалы только при наличии необходимых прав.
Подавайте жалобы добросовестно. Отказ от предложения или кандидатуры сам по себе допустим. Давление с помощью жалоб нарушает правила.
Модератор рассматривает факты и объясняет решение. Участник может его обжаловать. Правила регулируют использование площадки. Законодательство и условия заключённых договоров действуют самостоятельно.$rules$);
CREATE TABLE trust_acknowledgements (
    owner_id bigint NOT NULL REFERENCES participant_accounts(telegram_id) ON DELETE CASCADE,
    version integer NOT NULL REFERENCES trust_rules,
    acknowledged_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(owner_id,version)
);
CREATE TABLE trust_roles (
    owner_id bigint PRIMARY KEY REFERENCES participant_accounts(telegram_id) ON DELETE CASCADE,
    role text NOT NULL CHECK(role IN ('moderator','admin'))
);
CREATE TABLE trust_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK(kind IN ('report','verification','appeal')),
    applicant bigint NOT NULL REFERENCES participant_accounts(telegram_id),
    subject bigint NOT NULL REFERENCES participant_accounts(telegram_id),
    target_kind text NOT NULL CHECK(target_kind IN ('offer','team','resume','portfolio_case','interaction','participant','restriction')),
    target uuid NOT NULL,
    offer_id uuid REFERENCES offers ON DELETE SET NULL,
    team_id uuid REFERENCES teams ON DELETE SET NULL,
    resume_id uuid REFERENCES resumes ON DELETE SET NULL,
    case_id uuid REFERENCES portfolio_cases ON DELETE SET NULL,
    interaction_id uuid REFERENCES interactions ON DELETE SET NULL,
    restriction_id uuid,
    category text NOT NULL,
    status text NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','reviewing','awaiting_information',
        'confirmed','rejected','closed','verified','revoked','upheld','overturned')),
    revision integer NOT NULL DEFAULT 1,
    scope text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX trust_active_request ON trust_requests(applicant,kind,target_kind,target,category)
 WHERE status IN ('submitted','reviewing','awaiting_information');
CREATE UNIQUE INDEX trust_verification_per_team ON trust_requests(target) WHERE kind='verification'
 AND status IN ('submitted','reviewing','awaiting_information','verified');
CREATE INDEX trust_queue ON trust_requests(kind,status,updated_at DESC,id);
CREATE INDEX trust_applicant ON trust_requests(applicant,created_at DESC);
CREATE INDEX trust_target ON trust_requests(target_kind,target,created_at DESC);
CREATE TABLE trust_messages (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id uuid NOT NULL REFERENCES trust_requests,
    body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trust_message_request ON trust_messages(request_id,id);
CREATE TABLE trust_limits (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL REFERENCES trust_requests,
    owner_id bigint NOT NULL REFERENCES participant_accounts(telegram_id), moderator bigint NOT NULL REFERENCES participant_accounts(telegram_id),
    kind text NOT NULL CHECK(kind IN ('warning','hide','publication','applications','invitations','suspend_team','account')),
    target_kind text NOT NULL, target uuid, reason text NOT NULL,
    starts_at timestamptz NOT NULL DEFAULT now(), ends_at timestamptz,
    cancelled_at timestamptz, CHECK(ends_at IS NULL OR ends_at>starts_at)
);
ALTER TABLE trust_requests ADD FOREIGN KEY (restriction_id) REFERENCES trust_limits;
CREATE INDEX trust_limit_subject ON trust_limits(owner_id,kind) WHERE cancelled_at IS NULL;
CREATE INDEX trust_limit_object ON trust_limits(target_kind,target) WHERE cancelled_at IS NULL;
CREATE UNIQUE INDEX trust_limit_once ON trust_limits(request_id,kind) WHERE cancelled_at IS NULL;
CREATE TABLE trust_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id uuid REFERENCES trust_requests, limit_id uuid REFERENCES trust_limits,
    actor bigint NOT NULL REFERENCES participant_accounts(telegram_id), action text NOT NULL,
    status text, reason text NOT NULL DEFAULT '', role_subject bigint REFERENCES participant_accounts(telegram_id),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX trust_events_request ON trust_events(request_id,id);
CREATE FUNCTION trust_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Immutable trust history'; END $$;
CREATE TRIGGER trust_events_immutable BEFORE UPDATE OR DELETE ON trust_events
 FOR EACH ROW EXECUTE FUNCTION trust_immutable();
CREATE TRIGGER trust_rules_immutable BEFORE UPDATE OR DELETE ON trust_rules
 FOR EACH ROW EXECUTE FUNCTION trust_immutable();
CREATE VIEW trust_active_limits AS SELECT * FROM trust_limits
 WHERE cancelled_at IS NULL AND starts_at<=statement_timestamp() AND (ends_at IS NULL OR ends_at>statement_timestamp());
CREATE VIEW trust_hidden AS SELECT target_kind,target FROM trust_active_limits WHERE kind IN ('hide','suspend_team');
CREATE VIEW trust_public_teams AS SELECT t.* FROM teams t WHERE t.status='published'
 AND NOT EXISTS(SELECT 1 FROM trust_hidden h WHERE h.target_kind='team' AND h.target=t.id);
CREATE VIEW trust_public_cases AS SELECT c.* FROM portfolio_cases c WHERE c.status='published'
 AND NOT EXISTS(SELECT 1 FROM trust_hidden h WHERE h.target_kind='portfolio_case' AND h.target=c.id);
CREATE OR REPLACE VIEW active_offers AS
 SELECT o.id,o.team_id,t.data->>'name' AS team_name,o.published_at,o.expires_at,
        o.data || jsonb_build_object('kind',o.kind) AS data, o.data AS fields, o.kind,
        offer_document(o.data) AS search_doc, discovery_vector(t.data->>'name') AS team_doc
 FROM offers o JOIN trust_public_teams t ON t.id=o.team_id
 WHERE o.status='published' AND o.expires_at>now()
 AND NOT EXISTS(SELECT 1 FROM trust_hidden h WHERE h.target_kind='offer' AND h.target=o.id);
CREATE OR REPLACE VIEW published_resumes AS
 SELECT id,data,published_at,photo IS NOT NULL AS has_photo,resume_document(data) AS search_doc
 FROM resumes r WHERE status='published' AND listed
 AND NOT EXISTS(SELECT 1 FROM trust_hidden h WHERE h.target_kind='resume' AND h.target=r.id);
CREATE INDEX trust_team_period ON interactions(team_id,created_at);
CREATE INDEX trust_first_decision ON interaction_events(interaction_id,created_at)
 WHERE actor='employer' AND kind IN ('accept','decline','close');

CREATE VIEW trust_expired_private AS
SELECT id FROM trust_requests
WHERE status IN ('closed','rejected','revoked','upheld','overturned','confirmed')
  AND updated_at < statement_timestamp() - interval '180 days';

-- Appeals inherit the original report's parties to keep their case material private.
CREATE VIEW trust_request_parties AS
 SELECT id AS request_id, applicant AS party FROM trust_requests
 UNION ALL SELECT id, subject FROM trust_requests
 UNION ALL SELECT a.id, r.applicant FROM trust_requests a
 JOIN trust_limits l ON l.id=a.restriction_id
 JOIN trust_requests r ON r.id=l.request_id;
