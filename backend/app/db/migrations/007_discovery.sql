-- Keep punctuation-sensitive professional terms intact before splitting on separators.
CREATE FUNCTION discovery_words(value text) RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
 SELECT array_remove(string_to_array(trim(regexp_replace(
   replace(replace(replace(replace(replace(replace(
     translate(lower(coalesce(value,'')), 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯё',
             'абвгдеежзийклмнопрстуфхцчшщъыьэюяе'),
     'с++','cplusplus'),'c++','cplusplus'),'с#','csharp'),'c#','csharp'),'.net','dotnet'),'1с','1c'),
   '[^a-zа-я0-9]+',' ','g')), ' '), '');
END;
CREATE FUNCTION discovery_vector(value text) RETURNS tsvector LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
 -- A normalized token contains only ASCII or two-byte Cyrillic characters. Keep its
 -- prefix below PostgreSQL's 2047-byte lexeme limit without changing stored user text.
 -- 512 characters also cover every expansion of the public query limit (160 chars).
 SELECT array_to_tsvector(ARRAY(SELECT DISTINCT left(token,512)
   FROM unnest(discovery_words(value)) AS token));
END;
CREATE FUNCTION discovery_query(value text, separator text DEFAULT ' & ') RETURNS tsquery
LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
 SELECT coalesce(string_agg(quote_literal(left(token,512)) || ':*', separator), '')::tsquery
 FROM unnest(discovery_words(value)) AS token;
END;

CREATE FUNCTION offer_document(d jsonb) RETURNS tsvector LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
 SELECT discovery_vector(concat_ws(' ', d->>'title', d->>'direction', d->>'brief', d->>'description',
   d->>'tasks', d->>'duties', d->>'required_skills', d->>'preferred_skills', d->>'deliverable'));
END;
CREATE FUNCTION resume_document(d jsonb) RETURNS tsvector LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
 SELECT discovery_vector(concat_ws(' ',d->>'position',d->>'specialization',d->>'skills',d->>'about',
   (SELECT string_agg(concat_ws(' ',x->>'company',x->>'role',x->>'duties',x->>'results'),' ')
    FROM jsonb_array_elements(d->'experience') x)));
END;

CREATE INDEX offers_public_terms ON offers USING gin(offer_document(data)) WHERE status='published';
CREATE INDEX resumes_public_terms ON resumes USING gin(resume_document(data)) WHERE status='published' AND listed;
CREATE INDEX teams_public_name_terms ON teams USING gin(discovery_vector(data->>'name')) WHERE status='published';
CREATE INDEX offers_public_date ON offers(published_at DESC,id DESC) WHERE status='published';

CREATE OR REPLACE VIEW active_offers AS
 SELECT o.id,o.team_id,t.data->>'name' AS team_name,o.published_at,o.expires_at,
        o.data || jsonb_build_object('kind',o.kind) AS data, o.data AS fields, o.kind,
        offer_document(o.data) AS search_doc, discovery_vector(t.data->>'name') AS team_doc
 FROM offers o JOIN teams t ON t.id=o.team_id
 WHERE o.status='published' AND t.status='published' AND o.expires_at>now();

CREATE OR REPLACE VIEW published_resumes AS
 SELECT id,data,published_at,photo IS NOT NULL AS has_photo,resume_document(data) AS search_doc
 FROM resumes WHERE status='published' AND listed;

CREATE FUNCTION discovery_month(value text) RETURNS int LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE BEGIN ATOMIC
 SELECT left(value,4)::int * 12 + right(value,2)::int;
END;
-- Inclusive calendar months, identical to M3, including overlaps and current jobs.
CREATE FUNCTION discovery_experience(d jsonb, today date) RETURNS int
LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
 WITH periods AS (
  SELECT discovery_month(x->>'start') AS first,
         CASE WHEN (x->>'current')::boolean THEN discovery_month(to_char(today,'YYYY-MM'))
              ELSE least(discovery_month(x->>'end'),discovery_month(to_char(today,'YYYY-MM'))) END AS last
  FROM jsonb_array_elements(d->'experience') x
  WHERE x->>'start' IS NOT NULL AND ((x->>'current')::boolean OR x->>'end' IS NOT NULL)
 ), combined AS (
  SELECT range_agg(int4range(first,last,'[]')) AS spans FROM periods WHERE first<=last
 )
 SELECT coalesce(sum(upper(p)-lower(p)),0)::int FROM combined, unnest(spans) AS p;
END;
