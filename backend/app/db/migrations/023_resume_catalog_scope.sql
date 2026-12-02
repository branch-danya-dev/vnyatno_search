-- Keep the publication and moderation predicates shared. Only the internal view needs ownership.
CREATE VIEW discovery_resume_source AS
    SELECT r.id,r.data,r.published_at,r.photo IS NOT NULL AS has_photo,
           resume_document(r.data) AS search_doc,r.telegram_id
    FROM resumes r WHERE r.status='published' AND r.listed
      AND NOT EXISTS (SELECT 1 FROM trust_hidden h WHERE h.target_kind='resume' AND h.target=r.id);

CREATE OR REPLACE VIEW published_resumes AS
    SELECT id,data,published_at,has_photo,search_doc FROM discovery_resume_source;

CREATE VIEW catalog_resumes AS
    SELECT id,data,published_at,has_photo,search_doc FROM discovery_resume_source
    WHERE ('p:' || telegram_id) NOT IN (SELECT scope FROM communication_unavailable);
