-- Keep every observed identity when a canonical publication changes its terms or representative.
CREATE TABLE recommendation_aliases (
 owner_id bigint NOT NULL REFERENCES participant_accounts(telegram_id) ON DELETE CASCADE,
 mode text NOT NULL, identity_key text NOT NULL,
 item_id bigint NOT NULL REFERENCES recommendation_items(id) ON DELETE CASCADE,
 PRIMARY KEY(owner_id,mode,identity_key)
);
CREATE INDEX recommendation_alias_item ON recommendation_aliases(item_id);
INSERT INTO recommendation_aliases(owner_id,mode,identity_key,item_id)
SELECT DISTINCT ON(i.owner_id,i.mode,a.key) i.owner_id,i.mode,a.key,i.id
FROM recommendation_items i LEFT JOIN external_vacancies v ON i.kind='external' AND v.id=i.target
CROSS JOIN LATERAL (VALUES(i.identity_key),(i.kind||':'||i.target::text),
                         ('external:'||v.group_key)) a(key)
WHERE a.key IS NOT NULL ORDER BY i.owner_id,i.mode,a.key,i.announced DESC,i.id
ON CONFLICT DO NOTHING;
