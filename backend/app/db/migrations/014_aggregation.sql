CREATE TABLE vacancy_sources (
    code text PRIMARY KEY, name text NOT NULL, kind text NOT NULL, official_url text NOT NULL,
    adapter text NOT NULL, domains text[] NOT NULL, terms_url text NOT NULL, material_scope text NOT NULL,
    permission text NOT NULL DEFAULT 'pending' CHECK(permission IN ('confirmed','pending','denied')),
    status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','paused','error','disabled')),
    interval_hours integer NOT NULL DEFAULT 6 CHECK(interval_hours BETWEEN 1 AND 168),
    gap_seconds integer NOT NULL DEFAULT 2 CHECK(gap_seconds BETWEEN 0 AND 120),
    ttl_hours integer NOT NULL DEFAULT 72 CHECK(ttl_hours BETWEEN 1 AND 720),
    last_success timestamptz, last_attempt timestamptz, last_fetch timestamptz, retry_at timestamptz, next_due timestamptz NOT NULL DEFAULT now(),
    failure text, checkpoint text, CHECK(status NOT IN ('active','error') OR permission='confirmed')
);
INSERT INTO vacancy_sources(code,name,kind,official_url,adapter,domains,terms_url,material_scope,permission)
VALUES ('trudvsem','Работа России','api','https://trudvsem.ru/opendata/api','trudvsem',
 ARRAY['opendata.trudvsem.ru','trudvsem.ru'],'https://data.gov.ru/information-usage',
 'Структурированные сведения о вакансии с указанием источника. Без контактов и исходных документов.','confirmed');

INSERT INTO vacancy_sources(code,name,kind,official_url,adapter,domains,terms_url,material_scope,permission)
VALUES ('jobicy','Jobicy','api','https://jobicy.com/api/jobs','jobicy',ARRAY['jobicy.com'],
 'https://jobicy.com/jobs-rss-feed','Условия, краткое описание и ссылка на вакансию с явным указанием Jobicy.','confirmed');

CREATE TABLE vacancy_runs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, source text NOT NULL REFERENCES vacancy_sources,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','ok','failed','cancelled')),
 mode text NOT NULL DEFAULT 'full' CHECK(mode IN ('full','delta','sample')),
 cursor integer NOT NULL DEFAULT 0, watermark text, page_cursor text, started_at timestamptz DEFAULT now(), ended_at timestamptz,
 inserted integer DEFAULT 0, updated integer DEFAULT 0, duplicates integer DEFAULT 0, closed integer DEFAULT 0,
 seen integer DEFAULT 0, invalid integer NOT NULL DEFAULT 0, error text
);
CREATE UNIQUE INDEX vacancy_run_inflight ON vacancy_runs(source) WHERE state IN ('queued','running');
CREATE INDEX vacancy_runs_history ON vacancy_runs(source,id DESC);
CREATE FUNCTION vacancy_key(text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
 RETURN encode(sha256(convert_to($1,'UTF8')),'hex');
CREATE TABLE external_vacancies (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source text NOT NULL REFERENCES vacancy_sources,
 external_id text NOT NULL, external_key text GENERATED ALWAYS AS (vacancy_key(external_id)) STORED, employer text NOT NULL, fields jsonb NOT NULL, url text NOT NULL, apply_url text,
 search_doc tsvector GENERATED ALWAYS AS (offer_document(fields) || discovery_vector(employer)) STORED,
 group_key text NOT NULL, has_peers boolean NOT NULL DEFAULT false, original boolean NOT NULL DEFAULT false, published_at timestamptz,
 first_seen timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 checked_at timestamptz NOT NULL DEFAULT now(), valid_until timestamptz NOT NULL, deadline timestamptz,
 state text NOT NULL CHECK(state IN ('active','stale','expired','removed')),
 seen_run bigint REFERENCES vacancy_runs ON DELETE SET NULL, UNIQUE(source,external_id)
);
CREATE INDEX external_all_groups ON external_vacancies(group_key);
CREATE INDEX external_group ON external_vacancies(group_key,original DESC,first_seen,id) WHERE state='active';
CREATE INDEX external_sync_run ON external_vacancies(seen_run);
CREATE INDEX external_recent ON external_vacancies(coalesce(published_at,first_seen) DESC,id DESC) WHERE state='active';
CREATE INDEX external_source_state ON external_vacancies(source,state,valid_until);
CREATE INDEX external_document ON external_vacancies USING gin (search_doc) WHERE state='active';
CREATE TABLE vacancy_takedowns (
 source text REFERENCES vacancy_sources, external_key text NOT NULL, PRIMARY KEY(source,external_key)
);
ALTER TABLE trust_requests ALTER COLUMN subject DROP NOT NULL,
 DROP CONSTRAINT trust_requests_target_kind_check,
 ADD COLUMN external_id uuid REFERENCES external_vacancies ON DELETE SET NULL,
 ADD CHECK(target_kind IN ('offer','team','resume','portfolio_case','interaction','participant','restriction','external')),
 ADD CHECK(subject IS NOT NULL OR (kind='report' AND target_kind='external'));
ALTER TABLE trust_limits ALTER COLUMN owner_id DROP NOT NULL,
 ADD CHECK(owner_id IS NOT NULL OR (kind='hide' AND target_kind='external'));
CREATE TABLE external_limit_groups (
 limit_id uuid REFERENCES trust_limits, group_key text NOT NULL, PRIMARY KEY(limit_id,group_key)
);
CREATE INDEX external_limit_key ON external_limit_groups(group_key);
CREATE TABLE external_limit_listings (
 limit_id uuid REFERENCES trust_limits,source text REFERENCES vacancy_sources,external_key text NOT NULL,
 PRIMARY KEY(source,external_key,limit_id)
);
CREATE VIEW available_external AS SELECT v.* FROM external_vacancies v
 WHERE v.source=ANY(ARRAY(SELECT s.code FROM vacancy_sources s WHERE s.permission='confirmed' AND s.status IN ('active','error')))
 AND v.state='active' AND v.valid_until>statement_timestamp() AND (v.deadline IS NULL OR v.deadline>statement_timestamp())
 AND v.id NOT IN (SELECT h.target FROM trust_hidden h WHERE h.target_kind='external' AND h.target IS NOT NULL)
 AND (v.source,v.external_key) NOT IN (SELECT b.source,b.external_key FROM external_limit_listings b
                                      JOIN trust_active_limits l ON l.id=b.limit_id)
 AND v.group_key NOT IN (SELECT g.group_key FROM external_limit_groups g JOIN trust_active_limits l ON l.id=g.limit_id);
CREATE VIEW external_catalog AS SELECT e.* FROM available_external e WHERE NOT e.has_peers OR NOT EXISTS(
 SELECT 1 FROM available_external d WHERE d.group_key=e.group_key AND d.id<>e.id
 AND ((NOT d.original),d.first_seen,d.id)<((NOT e.original),e.first_seen,e.id));
CREATE VIEW catalog_internal AS
 SELECT a.id,a.team_id,a.team_name,a.kind,a.published_at,a.published_at AS sort_date,a.fields,a.search_doc,a.team_doc,
 NULL::text AS external_source,NULL::text AS source_name,NULL::text AS group_key FROM active_offers a;
CREATE VIEW catalog_external AS SELECT e.id,NULL::uuid AS team_id,e.employer AS team_name,'job'::text AS kind,
 e.published_at,coalesce(e.published_at,e.first_seen) AS sort_date,e.fields,e.search_doc,
 discovery_vector(e.employer) AS team_doc,e.source AS external_source,(SELECT s.name FROM vacancy_sources s WHERE s.code=e.source) AS source_name,e.group_key
 FROM external_catalog e;
CREATE VIEW catalog_offers AS SELECT * FROM catalog_internal UNION ALL SELECT * FROM catalog_external;
CREATE INDEX external_format ON external_vacancies((fields->>'work_format')) WHERE state='active';
ALTER TABLE favorites ADD COLUMN external_id uuid REFERENCES external_vacancies ON DELETE CASCADE,
 DROP CONSTRAINT favorites_check, DROP COLUMN entity_type, DROP COLUMN target_id;
ALTER TABLE favorites ADD COLUMN entity_type text GENERATED ALWAYS AS
 (CASE WHEN offer_id IS NOT NULL THEN 'offer' WHEN resume_id IS NOT NULL THEN 'resume'
 WHEN external_id IS NOT NULL THEN 'external' ELSE 'portfolio_case' END) STORED,
 ADD COLUMN target_id uuid GENERATED ALWAYS AS (coalesce(offer_id,resume_id,case_id,external_id)) STORED,
 ADD CHECK(num_nonnulls(offer_id,resume_id,case_id,external_id)=1),
 ADD CHECK(external_id IS NULL OR mode='work'), ADD UNIQUE(owner_id,mode,entity_type,target_id);
CREATE INDEX favorites_type_recent ON favorites(owner_id,mode,entity_type,saved_at DESC,id DESC);
CREATE INDEX favorites_external_fk ON favorites(external_id) WHERE external_id IS NOT NULL;
