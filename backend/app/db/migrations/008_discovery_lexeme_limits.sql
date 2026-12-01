-- Upgrade installations that already applied the original M6 migration. Migration 007
-- is also corrected so existing M5 publications cannot prevent a first-time upgrade.
CREATE OR REPLACE FUNCTION discovery_vector(value text) RETURNS tsvector
LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
 SELECT array_to_tsvector(ARRAY(SELECT DISTINCT left(token,512)
   FROM unnest(discovery_words(value)) AS token));
END;
CREATE OR REPLACE FUNCTION discovery_query(value text, separator text DEFAULT ' & ') RETURNS tsquery
LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
 SELECT coalesce(string_agg(quote_literal(left(token,512)) || ':*', separator), '')::tsquery
 FROM unnest(discovery_words(value)) AS token;
END;

-- Function replacement alone does not recalculate existing expression indexes.
REINDEX INDEX offers_public_terms;
REINDEX INDEX resumes_public_terms;
REINDEX INDEX teams_public_name_terms;
