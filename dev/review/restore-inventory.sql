-- Emit counts and ordered content digests from the disposable review database.
-- Hash rows before aggregation so image/video payloads are never printed.
SELECT format(
    'SELECT %L, count(*), md5(coalesce(string_agg(d, '''' ORDER BY d), ''''))
     FROM (SELECT md5(to_jsonb(t)::text) AS d FROM %I.%I AS t) rows',
    schemaname || '.' || tablename, schemaname, tablename)
FROM pg_tables WHERE schemaname IN ('public', 'review_control')
ORDER BY schemaname, tablename
\gexec

SELECT format('SELECT %L, last_value, is_called FROM %I.%I',
              schemaname || '.' || sequencename, schemaname, sequencename)
FROM pg_sequences WHERE schemaname IN ('public', 'review_control')
ORDER BY schemaname, sequencename
\gexec
